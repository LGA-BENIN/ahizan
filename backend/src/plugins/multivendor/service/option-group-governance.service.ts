import { Injectable } from '@nestjs/common';
import {
    TransactionalConnection,
    RequestContext,
    ProductOptionGroup,
    ProductOption,
    ProductOptionGroupService,
    ProductOptionService,
    Collection,
    CollectionService,
    ChannelService,
} from '@vendure/core';

export type OptionScope = 'GLOBAL' | 'VENDOR' | 'PRODUCT';
export type OptionModerationStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';

const SINGULAR_KEEP_S = new Set(['xs', 'gris', 'bois', 'bas', 'dos', 'cas', 'pas', 'tous', 'plus', 'sans', 'sous', 'hors', 'deux', 'trois', 'six', 'dix', 'mois', 'fois', 'poids', 'corps', 'temps', 'cours', 'vernis', 'tapis', 'chassis', 'colis', 'lotus', 'asus', 'nexus']);

@Injectable()
export class OptionGroupGovernanceService {
    constructor(
        private connection: TransactionalConnection,
        private productOptionGroupService: ProductOptionGroupService,
        private productOptionService: ProductOptionService,
        private collectionService: CollectionService,
        private channelService: ChannelService,
    ) {}

    /**
     * Normalizes a label for duplicate/alias matching:
     * lowercase, strip accents, collapse whitespace, and singularize simple French/English plurals.
     */
    normalizeKey(raw: string): string {
        if (!raw) return '';
        const cleaned = raw
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();

        return cleaned
            .split(' ')
            .filter(Boolean)
            .map((word) => {
                if (word.length >= 5 && !SINGULAR_KEEP_S.has(word)) {
                    if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && !word.endsWith('is') && !word.endsWith('os') && !word.endsWith('as')) {
                        return word.slice(0, -1);
                    }
                    if (word.endsWith('aux') && word.length >= 6) {
                        return word.slice(0, -1); // e.g. journaux -> journal? keep simple: strip trailing x on eaux
                    }
                    if (word.endsWith('eaux') || word.endsWith('oux')) {
                        return word.slice(0, -1);
                    }
                }
                return word;
            })
            .join(' ');
    }

    toSlugCode(raw: string): string {
        return (raw || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '') || 'option';
    }

    levenshteinDistance(a: string, b: string): number {
        const m = a.length;
        const n = b.length;
        if (m === 0) return n;
        if (n === 0) return m;
        const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
        for (let i = 0; i <= m; i++) dp[i][0] = i;
        for (let j = 0; j <= n; j++) dp[0][j] = j;
        for (let i = 1; i <= m; i++) {
            for (let j = 1; j <= n; j++) {
                const cost = a[i - 1] === b[j - 1] ? 0 : 1;
                dp[i][j] = Math.min(
                    dp[i - 1][j] + 1,
                    dp[i][j - 1] + 1,
                    dp[i - 1][j - 1] + cost,
                );
            }
        }
        return dp[m][n];
    }

    private resolveEntityName(entity: any, lang = 'fr'): string {
        const translations = entity?.translations || [];
        const preferred = translations.find((t: any) => t.languageCode === lang);
        if (preferred?.name) return preferred.name;
        const en = translations.find((t: any) => t.languageCode === 'en');
        if (en?.name) return en.name;
        return translations[0]?.name || entity?.code || '';
    }

    private matchesEntity(entity: any, rawName: string, rawCode?: string): boolean {
        const normInput = this.normalizeKey(rawName);
        const slugInput = this.toSlugCode(rawCode || rawName);
        const entityCode = (entity.code || '').toLowerCase().trim();
        if (entityCode === slugInput) return true;

        const translations = entity.translations || [];
        for (const t of translations) {
            if (t.name && this.normalizeKey(t.name) === normInput) {
                return true;
            }
        }

        const aliases: string[] = (entity as any).customFields?.aliases || [];
        for (const alias of aliases) {
            if (this.normalizeKey(alias) === normInput || this.toSlugCode(alias) === slugInput) {
                return true;
            }
        }
        return false;
    }

    /**
     * Suggests existing GLOBAL APPROVED groups or options matching a user query
     * so the seller UI can prevent duplicates before creation.
     */
    async suggestMatches(
        ctx: RequestContext,
        query: string,
        groupId?: string,
    ): Promise<Array<{ id: string; code: string; name: string; score: number; matchType: string }>> {
        const normQuery = this.normalizeKey(query);
        if (!normQuery) return [];
        const lang = ctx.languageCode || 'fr';

        if (groupId) {
            const options = await this.connection.getRepository(ctx, ProductOption).find({
                where: { group: { id: groupId } },
                relations: ['translations'],
            });
            const results: Array<{ id: string; code: string; name: string; score: number; matchType: string }> = [];
            for (const opt of options) {
                if ((opt as any).deletedAt) continue;
                const cf = (opt as any).customFields || {};
                const scope = cf.scope || 'GLOBAL';
                const status = cf.moderationStatus || 'APPROVED';
                if (scope !== 'GLOBAL' || status !== 'APPROVED') continue;

                const name = this.resolveEntityName(opt, lang);
                const normName = this.normalizeKey(name);
                const aliases: string[] = cf.aliases || [];

                if (normName === normQuery || aliases.some((a) => this.normalizeKey(a) === normQuery)) {
                    results.push({ id: String(opt.id), code: opt.code, name, score: 100, matchType: 'exact' });
                } else if (normName.includes(normQuery) || normQuery.includes(normName)) {
                    results.push({ id: String(opt.id), code: opt.code, name, score: 80, matchType: 'partial' });
                } else if (normQuery.length >= 3) {
                    const dist = this.levenshteinDistance(normQuery, normName);
                    if (dist <= 2) {
                        results.push({ id: String(opt.id), code: opt.code, name, score: 70 - dist * 10, matchType: 'fuzzy' });
                    }
                }
            }
            return results.sort((a, b) => b.score - a.score).slice(0, 5);
        }

        const groups = await this.connection.getRepository(ctx, ProductOptionGroup).find({
            relations: ['translations'],
        });
        const results: Array<{ id: string; code: string; name: string; score: number; matchType: string }> = [];
        for (const grp of groups) {
            if ((grp as any).deletedAt) continue;
            const cf = (grp as any).customFields || {};
            const scope = cf.scope || 'GLOBAL';
            const status = cf.moderationStatus || 'APPROVED';
            if (scope !== 'GLOBAL' || status !== 'APPROVED') continue;

            const name = this.resolveEntityName(grp, lang);
            const normName = this.normalizeKey(name);
            const aliases: string[] = cf.aliases || [];

            if (normName === normQuery || aliases.some((a) => this.normalizeKey(a) === normQuery)) {
                results.push({ id: String(grp.id), code: grp.code, name, score: 100, matchType: 'exact' });
            } else if (normName.includes(normQuery) || normQuery.includes(normName)) {
                results.push({ id: String(grp.id), code: grp.code, name, score: 80, matchType: 'partial' });
            } else if (normQuery.length >= 4) {
                const dist = this.levenshteinDistance(normQuery, normName);
                if (dist <= 2) {
                    results.push({ id: String(grp.id), code: optCodeFallback(grp), name, score: 70 - dist * 10, matchType: 'fuzzy' });
                }
            }
        }
        return results.sort((a, b) => b.score - a.score).slice(0, 5);
    }

    /**
     * Resolves an existing GLOBAL/VENDOR/PRODUCT group or creates a scoped group
     * without polluting the GLOBAL catalog.
     */
    async resolveOrCreateGroup(
        ctx: RequestContext,
        params: {
            name: string;
            code?: string;
            requestedScope?: OptionScope;
            vendorId?: number | string | null;
            productId?: number | string | null;
            channelId?: number | string | null;
            isDraft?: boolean;
        },
    ): Promise<ProductOptionGroup> {
        const cleanName = (params.name || '').trim();
        const slugBase = this.toSlugCode(params.code || cleanName);
        const vendorIdNum = params.vendorId ? Number(params.vendorId) : null;
        const productIdNum = params.productId ? Number(params.productId) : null;

        const repo = this.connection.getRepository(ctx, ProductOptionGroup);
        const allGroups = await repo.find({ relations: ['translations'] });
        const activeGroups = allGroups.filter((g: any) => !g.deletedAt && !g.customFields?.mergedIntoId);

        // 1. Always prefer matching an existing GLOBAL APPROVED group (by code, normalized name, or alias)
        const globalMatch = activeGroups.find((g: any) => {
            const scope = g.customFields?.scope || 'GLOBAL';
            const status = g.customFields?.moderationStatus || 'APPROVED';
            return scope === 'GLOBAL' && status === 'APPROVED' && this.matchesEntity(g, cleanName, params.code);
        });
        if (globalMatch) {
            if (params.channelId) {
                await this.channelService.assignToChannels(ctx, ProductOptionGroup, globalMatch.id, [params.channelId]).catch(() => null);
            }
            return globalMatch;
        }

        // 2. Check existing VENDOR group owned by or shared with this vendor
        if (vendorIdNum) {
            const vendorMatch = activeGroups.find((g: any) => {
                const scope = g.customFields?.scope || 'GLOBAL';
                const allowed: string[] = (g.customFields?.allowedVendorIds || []).map(String);
                const isOwnerOrShared = Number(g.customFields?.createdByVendorId) === vendorIdNum || allowed.includes(String(vendorIdNum));
                return scope === 'VENDOR' && isOwnerOrShared && this.matchesEntity(g, cleanName, params.code);
            });
            if (vendorMatch) {
                if (params.channelId) {
                    await this.channelService.assignToChannels(ctx, ProductOptionGroup, vendorMatch.id, [params.channelId]).catch(() => null);
                }
                return vendorMatch;
            }
        }

        // 3. Check existing PRODUCT group (or any group already attached to this product)
        if (productIdNum) {
            const attachedMatch = activeGroups.find((g: any) =>
                Number(g.customFields?.sourceProductId) === productIdNum && this.matchesEntity(g, cleanName, params.code)
            );
            if (attachedMatch) {
                if (params.channelId) {
                    await this.channelService.assignToChannels(ctx, ProductOptionGroup, attachedMatch.id, [params.channelId]).catch(() => null);
                }
                return attachedMatch;
            }
            const linkedRows = await this.connection.rawConnection.query(
                `SELECT "productOptionGroupId" AS id FROM product_option_groups_product_option_group WHERE "productId" = $1`,
                [productIdNum],
            );
            const linkedIds = new Set(linkedRows.map((r: any) => String(r.id)));
            const linkedMatch = activeGroups.find((g: any) => linkedIds.has(String(g.id)) && this.matchesEntity(g, cleanName, params.code));
            if (linkedMatch) {
                if (params.channelId) {
                    await this.channelService.assignToChannels(ctx, ProductOptionGroup, linkedMatch.id, [params.channelId]).catch(() => null);
                }
                return linkedMatch;
            }
        }

        // 4. Create a new scoped group (never GLOBAL from vendor creation)
        const targetScope: OptionScope = params.requestedScope === 'VENDOR' && vendorIdNum ? 'VENDOR' : 'PRODUCT';
        const moderationStatus: OptionModerationStatus = params.isDraft ? 'DRAFT' : 'PENDING';

        let uniqueCode = slugBase;
        if (allGroups.some((g: any) => (g.code || '').toLowerCase() === uniqueCode)) {
            const suffix = targetScope === 'VENDOR' && vendorIdNum
                ? `v${vendorIdNum}`
                : (productIdNum ? `p${productIdNum}` : `u${Date.now().toString(36)}`);
            uniqueCode = `${slugBase}-${suffix}`;
            let counter = 2;
            while (allGroups.some((g: any) => (g.code || '').toLowerCase() === uniqueCode)) {
                uniqueCode = `${slugBase}-${suffix}-${counter++}`;
            }
        }

        const created = await this.productOptionGroupService.create(ctx, {
            code: uniqueCode,
            translations: [{
                languageCode: ctx.languageCode || ('fr' as any),
                name: cleanName,
            }],
            customFields: {
                scope: targetScope,
                moderationStatus,
                createdByVendorId: vendorIdNum,
                sourceProductId: productIdNum,
                aliases: [],
                mergedIntoId: null,
            },
        } as any);

        if (params.channelId) {
            await this.channelService.assignToChannels(ctx, ProductOptionGroup, created.id, [params.channelId]).catch(() => null);
        }
        return created;
    }

    /**
     * Resolves an existing option within a group (matching normalized name or alias)
     * or creates a scoped option without polluting GLOBAL choices.
     */
    async resolveOrCreateOption(
        ctx: RequestContext,
        params: {
            group: ProductOptionGroup;
            name: string;
            code?: string;
            requestedScope?: OptionScope;
            vendorId?: number | string | null;
            productId?: number | string | null;
            channelId?: number | string | null;
            isDraft?: boolean;
        },
    ): Promise<ProductOption> {
        const cleanName = (params.name || '').trim();
        const slugBase = this.toSlugCode(params.code || cleanName);
        const vendorIdNum = params.vendorId ? Number(params.vendorId) : null;
        const productIdNum = params.productId ? Number(params.productId) : null;
        const groupScope: OptionScope = ((params.group as any).customFields?.scope as OptionScope) || 'GLOBAL';

        const repo = this.connection.getRepository(ctx, ProductOption);
        const groupOptions = await repo.find({
            where: { group: { id: params.group.id } },
            relations: ['translations'],
        });
        const activeOptions = groupOptions.filter((o: any) => !o.deletedAt && !o.customFields?.mergedIntoId);

        // 1. Match existing GLOBAL APPROVED option in this group
        const globalMatch = activeOptions.find((o: any) => {
            const scope = o.customFields?.scope || 'GLOBAL';
            const status = o.customFields?.moderationStatus || 'APPROVED';
            return scope === 'GLOBAL' && status === 'APPROVED' && this.matchesEntity(o, cleanName, params.code);
        });
        if (globalMatch) {
            if (params.channelId) {
                await this.channelService.assignToChannels(ctx, ProductOption, globalMatch.id, [params.channelId]).catch(() => null);
            }
            return globalMatch;
        }

        // 2. Match existing VENDOR option owned by or shared with this vendor in this group
        if (vendorIdNum) {
            const vendorMatch = activeOptions.find((o: any) => {
                const scope = o.customFields?.scope || 'GLOBAL';
                const allowed: string[] = (o.customFields?.allowedVendorIds || []).map(String);
                const isOwnerOrShared = Number(o.customFields?.createdByVendorId) === vendorIdNum || allowed.includes(String(vendorIdNum));
                return scope === 'VENDOR' && isOwnerOrShared && this.matchesEntity(o, cleanName, params.code);
            });
            if (vendorMatch) {
                if (params.channelId) {
                    await this.channelService.assignToChannels(ctx, ProductOption, vendorMatch.id, [params.channelId]).catch(() => null);
                }
                return vendorMatch;
            }
        }

        // 3. Match existing PRODUCT option for this product in this group
        if (productIdNum) {
            const productMatch = activeOptions.find((o: any) => {
                const scope = o.customFields?.scope || 'GLOBAL';
                return scope === 'PRODUCT' && Number(o.customFields?.sourceProductId) === productIdNum && this.matchesEntity(o, cleanName, params.code);
            });
            if (productMatch) {
                if (params.channelId) {
                    await this.channelService.assignToChannels(ctx, ProductOption, productMatch.id, [params.channelId]).catch(() => null);
                }
                return productMatch;
            }
        }

        // 4. Create new scoped option (never GLOBAL from vendor)
        const targetScope: OptionScope =
            groupScope === 'PRODUCT'
                ? 'PRODUCT'
                : (params.requestedScope === 'VENDOR' && vendorIdNum ? 'VENDOR' : 'PRODUCT');
        const moderationStatus: OptionModerationStatus = params.isDraft ? 'DRAFT' : 'PENDING';

        let uniqueCode = slugBase;
        if (groupOptions.some((o: any) => (o.code || '').toLowerCase() === uniqueCode)) {
            const suffix = targetScope === 'VENDOR' && vendorIdNum
                ? `v${vendorIdNum}`
                : (productIdNum ? `p${productIdNum}` : `u${Date.now().toString(36)}`);
            uniqueCode = `${slugBase}-${suffix}`;
            let counter = 2;
            while (groupOptions.some((o: any) => (o.code || '').toLowerCase() === uniqueCode)) {
                uniqueCode = `${slugBase}-${suffix}-${counter++}`;
            }
        }

        const created = await this.productOptionService.create(ctx, params.group.id, {
            code: uniqueCode,
            translations: [{
                languageCode: ctx.languageCode || ('fr' as any),
                name: cleanName,
            }],
            customFields: {
                scope: targetScope,
                moderationStatus,
                createdByVendorId: vendorIdNum,
                sourceProductId: productIdNum,
                aliases: [],
                mergedIntoId: null,
            },
        } as any);

        if (params.channelId) {
            await this.channelService.assignToChannels(ctx, ProductOption, created.id, [params.channelId]).catch(() => null);
        }
        return created;
    }

    /**
     * Cleans up unapproved (DRAFT/PENDING/REJECTED) non-global option groups and options
     * that are no longer referenced by any active (non-deleted) product or variant.
     */
    async cleanupOrphanedOptionsForProduct(ctx: RequestContext, productId: string | number): Promise<void> {
        const pid = Number(productId);
        if (!pid) return;

        // 1. Find unapproved non-global options with 0 active variants
        const orphanOptions = await this.connection.rawConnection.query(
            `SELECT po.id FROM product_option po
             WHERE COALESCE(po."customFieldsModerationstatus", 'APPROVED') != 'APPROVED'
               AND COALESCE(po."customFieldsScope", 'GLOBAL') != 'GLOBAL'
               AND po."deletedAt" IS NULL
               AND NOT EXISTS (
                   SELECT 1 FROM product_variant_options_product_option pvo
                   INNER JOIN product_variant pv ON pv.id = pvo."productVariantId"
                   INNER JOIN product p ON p.id = pv."productId"
                   WHERE pvo."productOptionId" = po.id
                     AND p."deletedAt" IS NULL
                     AND pv."deletedAt" IS NULL
               )`,
        );
        if (orphanOptions.length > 0) {
            const optRepo = this.connection.getRepository(ctx, ProductOption);
            await optRepo.softDelete(orphanOptions.map((r: any) => r.id)).catch(() => null);
        }

        // 2. Find unapproved non-global option groups with 0 active products
        const orphanGroups = await this.connection.rawConnection.query(
            `SELECT pog.id FROM product_option_group pog
             WHERE COALESCE(pog."customFieldsModerationstatus", 'APPROVED') != 'APPROVED'
               AND COALESCE(pog."customFieldsScope", 'GLOBAL') != 'GLOBAL'
               AND pog."deletedAt" IS NULL
               AND NOT EXISTS (
                   SELECT 1 FROM product_option_groups_product_option_group pg
                   INNER JOIN product p ON p.id = pg."productId"
                   WHERE pg."productOptionGroupId" = pog.id
                     AND p."deletedAt" IS NULL
               )`,
        );
        if (orphanGroups.length > 0) {
            const grpRepo = this.connection.getRepository(ctx, ProductOptionGroup);
            await grpRepo.softDelete(orphanGroups.map((r: any) => r.id)).catch(() => null);
        }
    }

    /**
     * Transitions all DRAFT option groups/options linked to a product to PENDING when submitted for review.
     */
    async submitProductOptionsForReview(ctx: RequestContext, productId: string | number): Promise<void> {
        const pid = Number(productId);
        if (!pid) return;
        await this.connection.rawConnection.query(
            `UPDATE product_option_group
             SET "customFieldsModerationstatus" = 'PENDING', "updatedAt" = NOW()
             WHERE id IN (SELECT "productOptionGroupId" FROM product_option_groups_product_option_group WHERE "productId" = $1)
               AND ("customFieldsModerationstatus" = 'DRAFT' OR "customFieldsSourceproductid" = $1 AND "customFieldsModerationstatus" IS NULL)
               AND COALESCE("customFieldsScope", 'GLOBAL') != 'GLOBAL'`,
            [pid],
        );
        await this.connection.rawConnection.query(
            `UPDATE product_option
             SET "customFieldsModerationstatus" = 'PENDING', "updatedAt" = NOW()
             WHERE ("customFieldsSourceproductid" = $1
                    OR "groupId" IN (SELECT "productOptionGroupId" FROM product_option_groups_product_option_group WHERE "productId" = $1))
               AND "customFieldsModerationstatus" = 'DRAFT'
               AND COALESCE("customFieldsScope", 'GLOBAL') != 'GLOBAL'`,
            [pid],
        );
        // Clean up unused DRAFT options/groups created for this product (0 variants using them)
        await this.connection.rawConnection.query(
            `UPDATE product_option SET "deletedAt" = NOW(), "updatedAt" = NOW()
             WHERE "customFieldsSourceproductid" = $1
               AND "customFieldsModerationstatus" = 'DRAFT'
               AND COALESCE("customFieldsScope", 'GLOBAL') != 'GLOBAL'
               AND "deletedAt" IS NULL
               AND NOT EXISTS (SELECT 1 FROM product_variant_options_product_option pvo WHERE pvo."productOptionId" = product_option.id)`,
            [pid],
        ).catch(() => null);
        await this.connection.rawConnection.query(
            `UPDATE product_option_group SET "deletedAt" = NOW(), "updatedAt" = NOW()
             WHERE "customFieldsSourceproductid" = $1
               AND "customFieldsModerationstatus" = 'DRAFT'
               AND COALESCE("customFieldsScope", 'GLOBAL') != 'GLOBAL'
               AND "deletedAt" IS NULL
               AND NOT EXISTS (SELECT 1 FROM product_option po WHERE po."groupId" = product_option_group.id AND po."deletedAt" IS NULL)`,
            [pid],
        ).catch(() => null);
    }

    /**
     * When a product is rejected by admin, newly proposed options/groups created for this product
     * (not already GLOBAL or APPROVED) are marked REJECTED and detached from the product so the
     * seller does not see invalid proposals pre-selected on retry. Existing official options stay intact.
     */
    async rejectProposedOptionsForProduct(ctx: RequestContext, productId: string | number): Promise<void> {
        const pid = Number(productId);
        if (!pid) return;

        // Immediately soft-delete newly proposed options created for this product (if not used by any other product),
        // and detach them from this product's variants so they never clutter the DB or reappear on retry.
        const rejectedOpts = await this.connection.rawConnection.query(
            `UPDATE product_option
             SET "customFieldsModerationstatus" = 'REJECTED',
                 "deletedAt" = CASE
                     WHEN NOT EXISTS (
                         SELECT 1 FROM product_variant_options_product_option pvo
                         INNER JOIN product_variant pv ON pv.id = pvo."productVariantId"
                         WHERE pvo."productOptionId" = product_option.id
                           AND pv."productId" != $1
                           AND pv."deletedAt" IS NULL
                     ) THEN NOW()
                     ELSE "deletedAt"
                 END,
                 "updatedAt" = NOW()
             WHERE "customFieldsSourceproductid" = $1
               AND COALESCE("customFieldsScope", 'GLOBAL') != 'GLOBAL'
               AND COALESCE("customFieldsModerationstatus", 'APPROVED') != 'APPROVED'
               AND "deletedAt" IS NULL
             RETURNING id`,
            [pid],
        ).catch(() => []);

        const optRows = Array.isArray(rejectedOpts?.[0]) ? rejectedOpts[0] : (rejectedOpts || []);
        const optIds = optRows.map((r: any) => Number(r.id)).filter(Boolean);
        if (optIds.length > 0) {
            await this.connection.rawConnection.query(
                `DELETE FROM product_variant_options_product_option
                 WHERE "productOptionId" = ANY($1::int[])
                   AND "productVariantId" IN (SELECT id FROM product_variant WHERE "productId" = $2)`,
                [optIds, pid],
            ).catch(() => null);
        }

        const rejectedGroups = await this.connection.rawConnection.query(
            `UPDATE product_option_group
             SET "customFieldsModerationstatus" = 'REJECTED',
                 "deletedAt" = CASE
                     WHEN NOT EXISTS (
                         SELECT 1 FROM product_option_groups_product_option_group pg
                         WHERE pg."productOptionGroupId" = product_option_group.id
                           AND pg."productId" != $1
                     ) THEN NOW()
                     ELSE "deletedAt"
                 END,
                 "updatedAt" = NOW()
             WHERE "customFieldsSourceproductid" = $1
               AND COALESCE("customFieldsScope", 'GLOBAL') != 'GLOBAL'
               AND COALESCE("customFieldsModerationstatus", 'APPROVED') != 'APPROVED'
               AND "deletedAt" IS NULL
             RETURNING id`,
            [pid],
        ).catch(() => []);

        const grpRows = Array.isArray(rejectedGroups?.[0]) ? rejectedGroups[0] : (rejectedGroups || []);
        const grpIds = grpRows.map((r: any) => Number(r.id)).filter(Boolean);
        if (grpIds.length > 0) {
            await this.connection.rawConnection.query(
                `DELETE FROM product_option_groups_product_option_group
                 WHERE "productId" = $1 AND "productOptionGroupId" = ANY($2::int[])`,
                [pid, grpIds],
            ).catch(() => null);
        }
    }

    /**
     * Lists option groups & options attached to a specific product with their governance metadata.
     */
    async getProductOptionGovernance(ctx: RequestContext, productId: string | number): Promise<any[]> {
        const pid = Number(productId);
        const lang = ctx.languageCode || 'fr';
        const rows = await this.connection.rawConnection.query(
            `SELECT pog.id, pog.code,
                    COALESCE(pogt.name, pog.code) AS name,
                    COALESCE(pog."customFieldsScope", 'GLOBAL') AS scope,
                    COALESCE(pog."customFieldsModerationstatus", 'APPROVED') AS "moderationStatus",
                    pog."customFieldsCreatedbyvendorid" AS "createdByVendorId",
                    pog."customFieldsSourceproductid" AS "sourceProductId",
                    pog."customFieldsAliases" AS aliases
             FROM product_option_groups_product_option_group pg
             INNER JOIN product_option_group pog ON pog.id = pg."productOptionGroupId"
             LEFT JOIN product_option_group_translation pogt ON pogt."baseId" = pog.id AND pogt."languageCode" = $2
             WHERE pg."productId" = $1 AND pog."deletedAt" IS NULL
             ORDER BY pog.id ASC`,
            [pid, lang],
        );

        const result: any[] = [];
        for (const grp of rows) {
            const optRows = await this.connection.rawConnection.query(
                `SELECT DISTINCT po.id, po.code,
                        COALESCE(pot.name, po.code) AS name,
                        COALESCE(po."customFieldsScope", 'GLOBAL') AS scope,
                        COALESCE(po."customFieldsModerationstatus", 'APPROVED') AS "moderationStatus",
                        po."customFieldsCreatedbyvendorid" AS "createdByVendorId",
                        po."customFieldsSourceproductid" AS "sourceProductId",
                        po."customFieldsAliases" AS aliases
                 FROM product_option po
                 LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $2
                 WHERE po."groupId" = $1 AND po."deletedAt" IS NULL
                   AND (
                       COALESCE(po."customFieldsScope", 'GLOBAL') = 'GLOBAL'
                       OR po."customFieldsSourceproductid" = $3
                       OR EXISTS (
                           SELECT 1 FROM product_variant_options_product_option pvo
                           INNER JOIN product_variant pv ON pv.id = pvo."productVariantId"
                           WHERE pvo."productOptionId" = po.id AND pv."productId" = $3 AND pv."deletedAt" IS NULL
                       )
                   )
                 ORDER BY po.id ASC`,
                [grp.id, lang, pid],
            );

            result.push({
                id: String(grp.id),
                code: grp.code,
                name: grp.name,
                scope: grp.scope,
                moderationStatus: grp.moderationStatus,
                createdByVendorId: grp.createdByVendorId ? String(grp.createdByVendorId) : null,
                sourceProductId: grp.sourceProductId ? String(grp.sourceProductId) : null,
                aliases: parseListField(grp.aliases),
                options: optRows.map((o: any) => ({
                    id: String(o.id),
                    code: o.code,
                    name: o.name,
                    scope: o.scope,
                    moderationStatus: o.moderationStatus,
                    createdByVendorId: o.createdByVendorId ? String(o.createdByVendorId) : null,
                    sourceProductId: o.sourceProductId ? String(o.sourceProductId) : null,
                    aliases: parseListField(o.aliases),
                })),
            });
        }
        return result;
    }

    /**
     * Lists all pending/non-global option groups and option values across the platform for admin review.
     */
    async getPendingGovernanceItems(ctx: RequestContext, statusFilter?: string): Promise<{ groups: any[]; options: any[] }> {
        const lang = ctx.languageCode || 'fr';
        const statusClause = statusFilter && statusFilter !== 'ALL'
            ? `AND COALESCE(pog."customFieldsModerationstatus", 'APPROVED') = $2 AND COALESCE(pog."customFieldsScope", 'GLOBAL') != 'GLOBAL'`
            : `AND (COALESCE(pog."customFieldsModerationstatus", 'APPROVED') IN ('PENDING', 'DRAFT') OR COALESCE(pog."customFieldsScope", 'GLOBAL') != 'GLOBAL')`;

        const grpParams: any[] = [lang];
        if (statusFilter && statusFilter !== 'ALL') grpParams.push(statusFilter);

        const groups = await this.connection.rawConnection.query(
            `SELECT pog.id, pog.code,
                    COALESCE(pogt.name, pog.code) AS name,
                    COALESCE(pog."customFieldsScope", 'GLOBAL') AS scope,
                    COALESCE(pog."customFieldsModerationstatus", 'APPROVED') AS "moderationStatus",
                    pog."customFieldsCreatedbyvendorid" AS "createdByVendorId",
                    v.name AS "vendorName",
                    pog."customFieldsSourceproductid" AS "sourceProductId",
                    pt.name AS "sourceProductName",
                    (SELECT COUNT(*)::int FROM product_option_groups_product_option_group pg WHERE pg."productOptionGroupId" = pog.id) AS "usageCount"
             FROM product_option_group pog
             LEFT JOIN product_option_group_translation pogt ON pogt."baseId" = pog.id AND pogt."languageCode" = $1
             LEFT JOIN vendor v ON v.id = pog."customFieldsCreatedbyvendorid"
             LEFT JOIN product_translation pt ON pt."baseId" = pog."customFieldsSourceproductid" AND pt."languageCode" = $1
             WHERE pog."deletedAt" IS NULL ${statusClause}
             ORDER BY pog."createdAt" DESC
             LIMIT 200`,
            grpParams,
        );

        const optStatusClause = statusFilter && statusFilter !== 'ALL'
            ? `AND COALESCE(po."customFieldsModerationstatus", 'APPROVED') = $2 AND COALESCE(po."customFieldsScope", 'GLOBAL') != 'GLOBAL'`
            : `AND (COALESCE(po."customFieldsModerationstatus", 'APPROVED') IN ('PENDING', 'DRAFT') OR COALESCE(po."customFieldsScope", 'GLOBAL') != 'GLOBAL')`;

        const options = await this.connection.rawConnection.query(
            `SELECT po.id, po.code,
                    COALESCE(pot.name, po.code) AS name,
                    po."groupId",
                    COALESCE(pogt.name, pog.code) AS "groupName",
                    COALESCE(po."customFieldsScope", 'GLOBAL') AS scope,
                    COALESCE(po."customFieldsModerationstatus", 'APPROVED') AS "moderationStatus",
                    po."customFieldsCreatedbyvendorid" AS "createdByVendorId",
                    v.name AS "vendorName",
                    po."customFieldsSourceproductid" AS "sourceProductId",
                    pt.name AS "sourceProductName",
                    (SELECT COUNT(*)::int FROM product_variant_options_product_option pvo WHERE pvo."productOptionId" = po.id) AS "usageCount"
             FROM product_option po
             INNER JOIN product_option_group pog ON pog.id = po."groupId"
             LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $1
             LEFT JOIN product_option_group_translation pogt ON pogt."baseId" = pog.id AND pogt."languageCode" = $1
             LEFT JOIN vendor v ON v.id = po."customFieldsCreatedbyvendorid"
             LEFT JOIN product_translation pt ON pt."baseId" = po."customFieldsSourceproductid" AND pt."languageCode" = $1
             WHERE po."deletedAt" IS NULL AND pog."deletedAt" IS NULL ${optStatusClause}
             ORDER BY po."createdAt" DESC
             LIMIT 300`,
            grpParams,
        );

        return {
            groups: groups.map((g: any) => ({
                ...g,
                id: String(g.id),
                createdByVendorId: g.createdByVendorId ? String(g.createdByVendorId) : null,
                sourceProductId: g.sourceProductId ? String(g.sourceProductId) : null,
            })),
            options: options.map((o: any) => ({
                ...o,
                id: String(o.id),
                groupId: String(o.groupId),
                createdByVendorId: o.createdByVendorId ? String(o.createdByVendorId) : null,
                sourceProductId: o.sourceProductId ? String(o.sourceProductId) : null,
            })),
        };
    }

    /**
     * Approves a group or option in local scope (PRODUCT or VENDOR), optionally renaming it cleanly.
     */
    async approveLocal(
        ctx: RequestContext,
        params: { entityType: 'GROUP' | 'OPTION'; id: string; scope: 'PRODUCT' | 'VENDOR'; correctedName?: string },
    ): Promise<boolean> {
        const idNum = Number(params.id);
        const lang = ctx.languageCode || ('fr' as any);

        await this.connection.withTransaction(ctx, async (txCtx) => {
            const cleanName = params.correctedName?.trim();
            if (params.entityType === 'GROUP') {
                await this.productOptionGroupService.update(txCtx, {
                    id: idNum,
                    ...(cleanName ? { translations: [{ languageCode: lang, name: cleanName }] } : {}),
                    customFields: { scope: params.scope, moderationStatus: 'APPROVED' },
                } as any);
            } else {
                const parentRows = await this.connection.getRepository(txCtx, ProductOption).query(
                    `SELECT COALESCE(pog."customFieldsScope", 'GLOBAL') AS scope
                     FROM product_option po INNER JOIN product_option_group pog ON pog.id = po."groupId"
                     WHERE po.id = $1`,
                    [idNum],
                );
                if (parentRows[0] && parentRows[0].scope !== 'GLOBAL') {
                    throw new Error("Promotion impossible : le groupe de cette valeur n'est pas encore GLOBAL. Promouvez d'abord le groupe (ou fusionnez la valeur dans un groupe officiel).");
                }
                await this.productOptionService.update(txCtx, {
                    id: idNum,
                    ...(cleanName ? { translations: [{ languageCode: lang, name: cleanName }] } : {}),
                    customFields: { scope: params.scope, moderationStatus: 'APPROVED' },
                } as any);
            }
        });

        await this.syncAffectedProductVariantNames(ctx, params.entityType, idNum);
        return true;
    }

    /**
     * Rejects a proposed group or option using Vendure services.
     */
    async rejectOption(ctx: RequestContext, entityType: 'GROUP' | 'OPTION', id: string): Promise<boolean> {
        if (entityType === 'GROUP') {
            await this.productOptionGroupService.update(ctx, {
                id,
                customFields: { moderationStatus: 'REJECTED' },
            } as any);
        } else {
            await this.productOptionService.update(ctx, {
                id,
                customFields: { moderationStatus: 'REJECTED' },
            } as any);
        }
        return true;
    }

    /**
     * Promotes a local group or option to GLOBAL APPROVED using Vendure services,
     * optionally renaming it and linking a promoted group to target Collections' allowedOptionGroupIds.
     */
    async promoteToGlobal(
        ctx: RequestContext,
        params: {
            entityType: 'GROUP' | 'OPTION';
            id: string;
            correctedName?: string;
            collectionIds?: string[];
        },
    ): Promise<boolean> {
        const idNum = Number(params.id);
        const lang = ctx.languageCode || ('fr' as any);
        const cleanName = params.correctedName?.trim();

        await this.connection.withTransaction(ctx, async (txCtx) => {
            if (params.entityType === 'GROUP') {
                await this.productOptionGroupService.update(txCtx, {
                    id: idNum,
                    ...(cleanName ? { translations: [{ languageCode: lang, name: cleanName }] } : {}),
                    customFields: { scope: 'GLOBAL', moderationStatus: 'APPROVED' },
                } as any);
                await this.channelService.assignToChannels(txCtx, ProductOptionGroup, idNum, ['1']).catch(() => null);

                const childOptions = await this.connection.getRepository(txCtx, ProductOption).find({
                    where: { group: { id: idNum } },
                });
                for (const opt of childOptions) {
                    if ((opt as any).deletedAt) continue;
                    if (((opt as any).customFields?.moderationStatus || 'APPROVED') !== 'REJECTED') {
                        await this.productOptionService.update(txCtx, {
                            id: opt.id,
                            customFields: { scope: 'GLOBAL', moderationStatus: 'APPROVED' },
                        } as any);
                        await this.channelService.assignToChannels(txCtx, ProductOption, opt.id, ['1']).catch(() => null);
                    }
                }

                if (params.collectionIds && params.collectionIds.length > 0) {
                    const collRepo = this.connection.getRepository(txCtx, Collection);
                    for (const collId of params.collectionIds) {
                        const coll = await collRepo.findOne({ where: { id: collId as any } });
                        if (coll) {
                            const existingIds: string[] = ((coll as any).customFields?.allowedOptionGroupIds || []).map(String);
                            // An EMPTY list means "all global groups allowed" for this category.
                            // Appending to it would silently HIDE every other global group (Taille, Couleur...).
                            if (existingIds.length === 0) continue;
                            if (!existingIds.includes(String(idNum))) {
                                await this.collectionService.update(txCtx, {
                                    id: coll.id,
                                    customFields: { allowedOptionGroupIds: [...existingIds, String(idNum)] },
                                } as any);
                            }
                        }
                    }
                }
            } else {
                const parentRows = await this.connection.getRepository(txCtx, ProductOption).query(
                    `SELECT COALESCE(pog."customFieldsScope", 'GLOBAL') AS scope
                     FROM product_option po INNER JOIN product_option_group pog ON pog.id = po."groupId"
                     WHERE po.id = $1`,
                    [idNum],
                );
                if (parentRows[0] && parentRows[0].scope !== 'GLOBAL') {
                    throw new Error("Promotion impossible : le groupe de cette valeur n'est pas encore GLOBAL. Promouvez d'abord le groupe (ou fusionnez la valeur dans un groupe officiel).");
                }
                await this.productOptionService.update(txCtx, {
                    id: idNum,
                    ...(cleanName ? { translations: [{ languageCode: lang, name: cleanName }] } : {}),
                    customFields: { scope: 'GLOBAL', moderationStatus: 'APPROVED' },
                } as any);
                await this.channelService.assignToChannels(txCtx, ProductOption, idNum, ['1']).catch(() => null);
            }
        });

        await this.syncAffectedProductVariantNames(ctx, params.entityType, idNum);
        return true;
    }

    /**
     * Transactionally merges a duplicate/misspelled ProductOption into a canonical target ProductOption,
     * preserving all ProductVariants, SellerOffers, and OrderLines, enriching aliases, and soft-deleting the source.
     */
    async mergeOptionValue(
        ctx: RequestContext,
        params: { sourceOptionId: string; targetOptionId: string; addAlias?: boolean },
    ): Promise<boolean> {
        const srcId = Number(params.sourceOptionId);
        const tgtId = Number(params.targetOptionId);
        if (!srcId || !tgtId || srcId === tgtId) {
            throw new Error('Identifiants source et cible invalides pour la fusion.');
        }

        const lang = ctx.languageCode || 'fr';
        let affectedProductIds: number[] = [];

        await this.connection.withTransaction(ctx, async (txCtx) => {
            // All queries below MUST go through the transaction (a failure rolls everything back).
            const txq = (sql: string, qp?: any[]) => this.connection.getRepository(txCtx, ProductOption).query(sql, qp);
            const srcRows = await txq(
                `SELECT po.id, po.code, po."groupId", po."customFieldsAliases" AS aliases,
                        COALESCE(pot.name, po.code) AS name
                 FROM product_option po
                 LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $2
                 WHERE po.id = $1 AND po."deletedAt" IS NULL`,
                [srcId, lang],
            );
            const tgtRows = await txq(
                `SELECT po.id, po.code, po."groupId", po."customFieldsAliases" AS aliases,
                        COALESCE(pot.name, po.code) AS name
                 FROM product_option po
                 LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $2
                 WHERE po.id = $1 AND po."deletedAt" IS NULL`,
                [tgtId, lang],
            );

            if (!srcRows.length || !tgtRows.length) {
                throw new Error('Option source ou cible introuvable.');
            }
            const srcOpt = srcRows[0];
            const tgtOpt = tgtRows[0];

            // Find all variants using sourceOptionId
            const variantRows = await txq(
                `SELECT pvo."productVariantId" AS "variantId", pv."productId"
                 FROM product_variant_options_product_option pvo
                 INNER JOIN product_variant pv ON pv.id = pvo."productVariantId"
                 WHERE pvo."productOptionId" = $1`,
                [srcId],
            );
            affectedProductIds = Array.from(new Set(variantRows.map((r: any) => Number(r.productId)).filter(Boolean)));

            for (const vr of variantRows) {
                await txq(
                    `INSERT INTO product_variant_options_product_option ("productVariantId", "productOptionId")
                     VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                    [vr.variantId, tgtId],
                );
                await txq(
                    `DELETE FROM product_variant_options_product_option
                     WHERE "productVariantId" = $1 AND "productOptionId" = $2`,
                    [vr.variantId, srcId],
                );
                if (vr.productId) {
                    await txq(
                        `INSERT INTO product_option_groups_product_option_group ("productId", "productOptionGroupId")
                         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                        [vr.productId, tgtOpt.groupId],
                    );
                }
            }

            // Enrich target aliases
            if (params.addAlias !== false) {
                const existingAliases = parseListField(tgtOpt.aliases);
                const srcAliases = parseListField(srcOpt.aliases);
                const mergedAliases = Array.from(new Set([
                    ...existingAliases,
                    ...srcAliases,
                    srcOpt.name,
                ].map((a) => a.trim()).filter(Boolean)));
                await txq(
                    `UPDATE product_option SET "customFieldsAliases" = $1, "updatedAt" = NOW() WHERE id = $2`,
                    [mergedAliases.join(','), tgtId],
                );
            }

            // Soft-delete source option and record mergedIntoId
            await txq(
                `UPDATE product_option
                 SET "deletedAt" = NOW(), "customFieldsMergedintoid" = $1, "updatedAt" = NOW()
                 WHERE id = $2`,
                [tgtId, srcId],
            );

            // Deduplicate any variants on affected products that now share identical option sets
            for (const pid of affectedProductIds) {
                await this.deduplicateProductVariantsAfterMerge(txq, pid);
            }
        });

        for (const pid of affectedProductIds) {
            await this.syncProductVariantNames(ctx, pid);
        }
        return true;
    }

    /**
     * Transactionally merges a duplicate/misspelled ProductOptionGroup into a canonical target group.
     * Reassigns product links, matches or moves child options, enriches aliases, and soft-deletes the source group.
     */
    async mergeOptionGroup(
        ctx: RequestContext,
        params: { sourceGroupId: string; targetGroupId: string; addAlias?: boolean },
    ): Promise<boolean> {
        const srcId = Number(params.sourceGroupId);
        const tgtId = Number(params.targetGroupId);
        if (!srcId || !tgtId || srcId === tgtId) {
            throw new Error('Identifiants source et cible invalides pour la fusion de groupe.');
        }

        const lang = ctx.languageCode || 'fr';
        let affectedProductIds: number[] = [];

        await this.connection.withTransaction(ctx, async (txCtx) => {
            // All queries below MUST go through the transaction (a failure rolls everything back).
            const txq = (sql: string, qp?: any[]) => this.connection.getRepository(txCtx, ProductOption).query(sql, qp);
            const srcRows = await txq(
                `SELECT pog.id, pog.code, pog."customFieldsAliases" AS aliases,
                        pog."customFieldsCreatedbyvendorid" AS "createdByVendorId",
                        pog."customFieldsAllowedvendorids" AS "allowedVendorIds",
                        COALESCE(pogt.name, pog.code) AS name
                 FROM product_option_group pog
                 LEFT JOIN product_option_group_translation pogt ON pogt."baseId" = pog.id AND pogt."languageCode" = $2
                 WHERE pog.id = $1 AND pog."deletedAt" IS NULL`,
                [srcId, lang],
            );
            const tgtRows = await txq(
                `SELECT pog.id, pog.code, pog."customFieldsAliases" AS aliases,
                        pog."customFieldsCreatedbyvendorid" AS "createdByVendorId",
                        pog."customFieldsAllowedvendorids" AS "allowedVendorIds",
                        COALESCE(pogt.name, pog.code) AS name,
                        COALESCE(pog."customFieldsScope", 'GLOBAL') AS scope
                 FROM product_option_group pog
                 LEFT JOIN product_option_group_translation pogt ON pogt."baseId" = pog.id AND pogt."languageCode" = $2
                 WHERE pog.id = $1 AND pog."deletedAt" IS NULL`,
                [tgtId, lang],
            );
            if (!srcRows.length || !tgtRows.length) {
                throw new Error('Groupe source ou cible introuvable.');
            }
            const srcGroup = srcRows[0];
            const tgtGroup = tgtRows[0];

            // 0. Guard: refuse to merge when one product uses BOTH groups, otherwise a variant could end up
            //    with two options of the same group (breaks Vendure's one-option-per-group rule).
            const conflictRows = await txq(
                `SELECT DISTINCT a."productId" FROM product_option_groups_product_option_group a
                 INNER JOIN product_option_groups_product_option_group b ON b."productId" = a."productId"
                 WHERE a."productOptionGroupId" = $1 AND b."productOptionGroupId" = $2`,
                [srcId, tgtId],
            );
            if (conflictRows.length > 0) {
                throw new Error(`Fusion impossible : ${conflictRows.length} produit(s) utilisent à la fois les deux groupes (ex. produit #${conflictRows[0].productId}). Corrigez d'abord ces produits.`);
            }

            // 1. Reassign Product <-> OptionGroup links
            const prodLinks = await txq(
                `SELECT "productId" FROM product_option_groups_product_option_group WHERE "productOptionGroupId" = $1`,
                [srcId],
            );
            affectedProductIds = prodLinks.map((r: any) => Number(r.productId)).filter(Boolean);

            for (const pl of prodLinks) {
                await txq(
                    `INSERT INTO product_option_groups_product_option_group ("productId", "productOptionGroupId")
                     VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                    [pl.productId, tgtId],
                );
                await txq(
                    `DELETE FROM product_option_groups_product_option_group
                     WHERE "productId" = $1 AND "productOptionGroupId" = $2`,
                    [pl.productId, srcId],
                );
            }

            // 2. Reconcile child options of srcGroup with tgtGroup
            const srcOptions = await txq(
                `SELECT po.id, po.code, po."customFieldsAliases" AS aliases, COALESCE(pot.name, po.code) AS name
                 FROM product_option po
                 LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $2
                 WHERE po."groupId" = $1 AND po."deletedAt" IS NULL`,
                [srcId, lang],
            );
            const tgtOptions = await txq(
                `SELECT po.id, po.code, po."customFieldsAliases" AS aliases, COALESCE(pot.name, po.code) AS name
                 FROM product_option po
                 LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $2
                 WHERE po."groupId" = $1 AND po."deletedAt" IS NULL`,
                [tgtId, lang],
            );

            for (const so of srcOptions) {
                const normSo = this.normalizeKey(so.name);
                const matchedTgt = tgtOptions.find((to: any) =>
                    this.normalizeKey(to.name) === normSo ||
                    parseListField(to.aliases).some((a) => this.normalizeKey(a) === normSo),
                );

                if (matchedTgt) {
                    // Reassign variants from so.id -> matchedTgt.id
                    const vRows = await txq(
                        `SELECT "productVariantId" FROM product_variant_options_product_option WHERE "productOptionId" = $1`,
                        [so.id],
                    );
                    for (const vr of vRows) {
                        await txq(
                            `INSERT INTO product_variant_options_product_option ("productVariantId", "productOptionId")
                             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                            [vr.productVariantId, matchedTgt.id],
                        );
                        await txq(
                            `DELETE FROM product_variant_options_product_option WHERE "productVariantId" = $1 AND "productOptionId" = $2`,
                            [vr.productVariantId, so.id],
                        );
                    }
                    const newAliases = Array.from(new Set([...parseListField(matchedTgt.aliases), ...parseListField(so.aliases), so.name].filter(Boolean)));
                    matchedTgt.aliases = [...parseListField(matchedTgt.aliases), so.name].join(',');
                    await txq(
                        `UPDATE product_option SET "customFieldsAliases" = $1, "updatedAt" = NOW() WHERE id = $2`,
                        [newAliases.join(','), matchedTgt.id],
                    );
                    await txq(
                        `UPDATE product_option SET "deletedAt" = NOW(), "customFieldsMergedintoid" = $1, "updatedAt" = NOW() WHERE id = $2`,
                        [matchedTgt.id, so.id],
                    );
                } else {
                    // Move option to target group, ensuring unique code within target group and aligning scope
                    let newCode = so.code;
                    if (tgtOptions.some((to: any) => String(to.code).toLowerCase() === String(newCode).toLowerCase())) {
                        newCode = `${so.code}-m${so.id}`;
                    }
                    tgtOptions.push({ ...so, code: newCode });
                    if (tgtGroup.scope === 'GLOBAL') {
                        await txq(
                            `UPDATE product_option
                             SET "groupId" = $1,
                                 code = $2,
                                 "customFieldsScope" = 'GLOBAL',
                                 "customFieldsModerationstatus" = CASE WHEN COALESCE("customFieldsModerationstatus", 'APPROVED') = 'REJECTED' THEN 'REJECTED' ELSE 'APPROVED' END,
                                 "updatedAt" = NOW()
                             WHERE id = $3`,
                            [tgtId, newCode, so.id],
                        );
                        await txq(
                            `INSERT INTO product_option_channels_channel ("productOptionId", "channelId") VALUES ($1, 1) ON CONFLICT DO NOTHING`,
                            [so.id],
                        );
                    } else {
                        await txq(
                            `UPDATE product_option
                             SET "groupId" = $1,
                                 code = $2,
                                 "customFieldsScope" = $3,
                                 "updatedAt" = NOW()
                             WHERE id = $4`,
                            [tgtId, newCode, tgtGroup.scope, so.id],
                        );
                    }
                }
            }

            // 3. Enrich target group aliases and shared vendor access (when target is VENDOR scope)
            if (tgtGroup.scope === 'VENDOR') {
                const combinedVendorIds = Array.from(new Set([
                    ...parseListField(tgtGroup.allowedVendorIds),
                    ...parseListField(srcGroup.allowedVendorIds),
                    ...(tgtGroup.createdByVendorId ? [String(tgtGroup.createdByVendorId)] : []),
                    ...(srcGroup.createdByVendorId ? [String(srcGroup.createdByVendorId)] : []),
                ].filter(Boolean)));
                await this.productOptionGroupService.update(txCtx, {
                    id: tgtId,
                    customFields: { allowedVendorIds: combinedVendorIds },
                } as any);
                // Every option of the merged group must be visible to ALL the vendors now sharing the group.
                await txq(
                    `UPDATE product_option SET "customFieldsAllowedvendorids" = $1, "updatedAt" = NOW()
                     WHERE "groupId" = $2 AND "deletedAt" IS NULL AND COALESCE("customFieldsScope", 'GLOBAL') = 'VENDOR'`,
                    [combinedVendorIds.join(','), tgtId],
                );
            }

            if (params.addAlias !== false) {
                const existingAliases = parseListField(tgtGroup.aliases);
                const srcAliases = parseListField(srcGroup.aliases);
                const mergedAliases = Array.from(new Set([
                    ...existingAliases,
                    ...srcAliases,
                    srcGroup.name,
                ].map((a) => a.trim()).filter(Boolean)));
                await txq(
                    `UPDATE product_option_group SET "customFieldsAliases" = $1, "updatedAt" = NOW() WHERE id = $2`,
                    [mergedAliases.join(','), tgtId],
                );
            }

            // 4. Soft-delete source group
            await txq(
                `UPDATE product_option_group
                 SET "deletedAt" = NOW(), "customFieldsMergedintoid" = $1, "updatedAt" = NOW()
                 WHERE id = $2`,
                [tgtId, srcId],
            );

            // 5. Deduplicate any variants on affected products that now share identical option sets
            for (const pid of affectedProductIds) {
                await this.deduplicateProductVariantsAfterMerge(txq, pid);
            }
        });

        for (const pid of affectedProductIds) {
            await this.syncProductVariantNames(ctx, pid);
        }
        return true;
    }

    /**
     * Merges active ProductVariants of a product that share the exact same option combination
     * after an option group/value merge. Preserves every vendor's SellerOffer (price, stock, photo)
     * by reassigning offers to the surviving variant and soft-deleting the duplicate variant.
     */
    private async deduplicateProductVariantsAfterMerge(
        txq: (sql: string, qp?: any[]) => Promise<any[]>,
        productId: number,
    ): Promise<void> {
        const rows = await txq(
            `SELECT pv.id AS "variantId",
                    COALESCE(STRING_AGG(pvo."productOptionId"::text, ',' ORDER BY pvo."productOptionId"), '') AS "optSig",
                    (SELECT COUNT(*) FROM seller_offer so WHERE so."productVariantId" = pv.id AND so.status = 'approved')::int AS "approvedCnt",
                    (SELECT COUNT(*) FROM seller_offer so WHERE so."productVariantId" = pv.id)::int AS "totalCnt"
             FROM product_variant pv
             LEFT JOIN product_variant_options_product_option pvo ON pvo."productVariantId" = pv.id
             WHERE pv."productId" = $1 AND pv."deletedAt" IS NULL
             GROUP BY pv.id`,
            [productId],
        );

        const bySig = new Map<string, Array<{ variantId: number; approvedCnt: number; totalCnt: number }>>();
        for (const r of rows) {
            if (!r.optSig) continue; // Only deduplicate variants that have options
            const list = bySig.get(r.optSig) || [];
            list.push({
                variantId: Number(r.variantId),
                approvedCnt: Number(r.approvedCnt || 0),
                totalCnt: Number(r.totalCnt || 0),
            });
            bySig.set(r.optSig, list);
        }

        for (const [, group] of bySig.entries()) {
            if (group.length <= 1) continue;
            group.sort((a, b) => (b.approvedCnt - a.approvedCnt) || (b.totalCnt - a.totalCnt) || (a.variantId - b.variantId));
            const survivorId = group[0].variantId;

            for (let i = 1; i < group.length; i++) {
                const dupId = group[i].variantId;
                const dupOffers = await txq(
                    `SELECT id, "vendorId", status, stock FROM seller_offer WHERE "productVariantId" = $1`,
                    [dupId],
                );
                for (const offer of dupOffers) {
                    const existingOnSurvivor = await txq(
                        `SELECT id, status, stock FROM seller_offer WHERE "productVariantId" = $1 AND "vendorId" = $2 LIMIT 1`,
                        [survivorId, offer.vendorId],
                    );
                    if (existingOnSurvivor.length === 0) {
                        await txq(
                            `UPDATE seller_offer SET "productVariantId" = $1, "updatedAt" = NOW() WHERE id = $2`,
                            [survivorId, offer.id],
                        );
                    } else {
                        const surv = existingOnSurvivor[0];
                        if (surv.status !== 'approved' && offer.status === 'approved') {
                            await txq(`DELETE FROM seller_offer WHERE id = $1`, [surv.id]);
                            await txq(
                                `UPDATE seller_offer SET "productVariantId" = $1, "updatedAt" = NOW() WHERE id = $2`,
                                [survivorId, offer.id],
                            );
                        } else {
                            await txq(`DELETE FROM seller_offer WHERE id = $1`, [offer.id]);
                        }
                    }
                }

                await txq(`DELETE FROM search_index_item WHERE "productVariantId" = $1`, [dupId]);
                await txq(
                    `UPDATE product_variant SET "deletedAt" = NOW(), enabled = false, "updatedAt" = NOW() WHERE id = $1`,
                    [dupId],
                );
            }
        }
    }

    private async syncAffectedProductVariantNames(ctx: RequestContext, entityType: 'GROUP' | 'OPTION', id: number): Promise<void> {
        const rows = entityType === 'GROUP'
            ? await this.connection.rawConnection.query(
                `SELECT DISTINCT "productId" FROM product_option_groups_product_option_group WHERE "productOptionGroupId" = $1`,
                [id],
            )
            : await this.connection.rawConnection.query(
                `SELECT DISTINCT pv."productId"
                 FROM product_variant_options_product_option pvo
                 INNER JOIN product_variant pv ON pv.id = pvo."productVariantId"
                 WHERE pvo."productOptionId" = $1`,
                [id],
            );

        for (const r of rows) {
            if (r.productId) {
                await this.syncProductVariantNames(ctx, Number(r.productId));
            }
        }
    }

    /**
     * Detects clusters of similar/duplicate ProductOptionGroups and ProductOptions
     * (by normalized key, aliases, and Levenshtein distance) so admins can batch-merge them in 1 click.
     */
    async detectDuplicateClusters(ctx: RequestContext): Promise<{
        groupClusters: Array<{ canonical: any; duplicates: any[]; reason: string }>;
        optionClusters: Array<{ groupId: string; groupName: string; canonical: any; duplicates: any[]; reason: string }>;
    }> {
        const lang = ctx.languageCode || 'fr';
        const groups = await this.connection.rawConnection.query(
            `SELECT pog.id, pog.code,
                    COALESCE(pogt.name, pog.code) AS name,
                    COALESCE(pog."customFieldsScope", 'GLOBAL') AS scope,
                    COALESCE(pog."customFieldsModerationstatus", 'APPROVED') AS "moderationStatus",
                    pog."customFieldsAliases" AS aliases,
                    (SELECT COUNT(*)::int FROM product_option_groups_product_option_group pg WHERE pg."productOptionGroupId" = pog.id) AS "usageCount"
             FROM product_option_group pog
             LEFT JOIN product_option_group_translation pogt ON pogt."baseId" = pog.id AND pogt."languageCode" = $1
             WHERE pog."deletedAt" IS NULL AND pog."customFieldsMergedintoid" IS NULL
             ORDER BY pog.id ASC`,
            [lang],
        );

        const groupItems = groups.map((g: any) => ({
            id: String(g.id),
            code: g.code,
            name: g.name,
            scope: g.scope,
            moderationStatus: g.moderationStatus,
            aliases: parseListField(g.aliases),
            usageCount: Number(g.usageCount || 0),
            norm: this.normalizeKey(g.name),
        }));

        const visitedGrp = new Set<string>();
        const groupClusters: Array<{ canonical: any; duplicates: any[]; reason: string }> = [];

        for (let i = 0; i < groupItems.length; i++) {
            const a = groupItems[i];
            if (visitedGrp.has(a.id) || !a.norm) continue;
            const cluster = [a];
            let reason = 'Nom normalisé identique';

            for (let j = i + 1; j < groupItems.length; j++) {
                const b = groupItems[j];
                if (visitedGrp.has(b.id) || !b.norm) continue;
                const aliasMatch =
                    a.aliases.some((al: string) => this.normalizeKey(al) === b.norm) ||
                    b.aliases.some((al: string) => this.normalizeKey(al) === a.norm);
                const exactNorm = a.norm === b.norm;
                const fuzzy = !exactNorm && a.norm.length >= 4 && b.norm.length >= 4 && this.levenshteinDistance(a.norm, b.norm) <= 2;

                if (exactNorm || aliasMatch || fuzzy) {
                    if (fuzzy) reason = 'Orthographe très proche';
                    else if (aliasMatch) reason = 'Correspondance alias';
                    cluster.push(b);
                }
            }

            if (cluster.length >= 2) {
                for (const item of cluster) visitedGrp.add(item.id);
                cluster.sort((x, y) => {
                    const xGlobal = x.scope === 'GLOBAL' && x.moderationStatus === 'APPROVED' ? 1 : 0;
                    const yGlobal = y.scope === 'GLOBAL' && y.moderationStatus === 'APPROVED' ? 1 : 0;
                    if (xGlobal !== yGlobal) return yGlobal - xGlobal;
                    return y.usageCount - x.usageCount;
                });
                groupClusters.push({
                    canonical: cluster[0],
                    duplicates: cluster.slice(1),
                    reason,
                });
            }
        }

        // Option value clusters within each group
        const options = await this.connection.rawConnection.query(
            `SELECT po.id, po.code, po."groupId",
                    COALESCE(pot.name, po.code) AS name,
                    COALESCE(pogt.name, pog.code) AS "groupName",
                    COALESCE(po."customFieldsScope", 'GLOBAL') AS scope,
                    COALESCE(po."customFieldsModerationstatus", 'APPROVED') AS "moderationStatus",
                    po."customFieldsAliases" AS aliases,
                    (SELECT COUNT(*)::int FROM product_variant_options_product_option pvo WHERE pvo."productOptionId" = po.id) AS "usageCount"
             FROM product_option po
             INNER JOIN product_option_group pog ON pog.id = po."groupId"
             LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $1
             LEFT JOIN product_option_group_translation pogt ON pogt."baseId" = pog.id AND pogt."languageCode" = $1
             WHERE po."deletedAt" IS NULL AND pog."deletedAt" IS NULL AND po."customFieldsMergedintoid" IS NULL
             ORDER BY po."groupId" ASC, po.id ASC`,
            [lang],
        );

        const optsByGroup = new Map<string, any[]>();
        for (const o of options) {
            const gid = String(o.groupId);
            if (!optsByGroup.has(gid)) optsByGroup.set(gid, []);
            optsByGroup.get(gid)!.push({
                id: String(o.id),
                code: o.code,
                name: o.name,
                groupId: gid,
                groupName: o.groupName,
                scope: o.scope,
                moderationStatus: o.moderationStatus,
                aliases: parseListField(o.aliases),
                usageCount: Number(o.usageCount || 0),
                norm: this.normalizeKey(o.name),
            });
        }

        const optionClusters: Array<{ groupId: string; groupName: string; canonical: any; duplicates: any[]; reason: string }> = [];
        for (const [gid, items] of optsByGroup.entries()) {
            const visitedOpt = new Set<string>();
            for (let i = 0; i < items.length; i++) {
                const a = items[i];
                if (visitedOpt.has(a.id) || !a.norm) continue;
                const cluster = [a];
                let reason = 'Valeur normalisée identique';

                for (let j = i + 1; j < items.length; j++) {
                    const b = items[j];
                    if (visitedOpt.has(b.id) || !b.norm) continue;
                    const exactNorm = a.norm === b.norm;
                    const aliasMatch =
                        a.aliases.some((al: string) => this.normalizeKey(al) === b.norm) ||
                        b.aliases.some((al: string) => this.normalizeKey(al) === a.norm);
                    const fuzzy = !exactNorm && a.norm.length >= 4 && b.norm.length >= 4 && this.levenshteinDistance(a.norm, b.norm) <= 1;

                    if (exactNorm || aliasMatch || fuzzy) {
                        if (fuzzy) reason = 'Faute de frappe proche';
                        else if (aliasMatch) reason = 'Correspondance alias';
                        cluster.push(b);
                    }
                }

                if (cluster.length >= 2) {
                    for (const item of cluster) visitedOpt.add(item.id);
                    cluster.sort((x, y) => {
                        const xGlobal = x.scope === 'GLOBAL' && x.moderationStatus === 'APPROVED' ? 1 : 0;
                        const yGlobal = y.scope === 'GLOBAL' && y.moderationStatus === 'APPROVED' ? 1 : 0;
                        if (xGlobal !== yGlobal) return yGlobal - xGlobal;
                        return y.usageCount - x.usageCount;
                    });
                    optionClusters.push({
                        groupId: gid,
                        groupName: a.groupName,
                        canonical: cluster[0],
                        duplicates: cluster.slice(1),
                        reason,
                    });
                }
            }
        }

        return { groupClusters, optionClusters };
    }

    async mergeOptionGroupsBatch(
        ctx: RequestContext,
        params: { sourceGroupIds: string[]; targetGroupId: string; addAlias?: boolean },
    ): Promise<boolean> {
        for (const srcId of params.sourceGroupIds || []) {
            if (String(srcId) === String(params.targetGroupId)) continue;
            await this.mergeOptionGroup(ctx, {
                sourceGroupId: String(srcId),
                targetGroupId: String(params.targetGroupId),
                addAlias: params.addAlias,
            });
        }
        return true;
    }

    async mergeOptionValuesBatch(
        ctx: RequestContext,
        params: { sourceOptionIds: string[]; targetOptionId: string; addAlias?: boolean },
    ): Promise<boolean> {
        for (const srcId of params.sourceOptionIds || []) {
            if (String(srcId) === String(params.targetOptionId)) continue;
            await this.mergeOptionValue(ctx, {
                sourceOptionId: String(srcId),
                targetOptionId: String(params.targetOptionId),
                addAlias: params.addAlias,
            });
        }
        return true;
    }

    async updateOptionAliases(
        ctx: RequestContext,
        params: { entityType: 'GROUP' | 'OPTION'; id: string; aliases: string[] },
    ): Promise<boolean> {
        const cleanAliases = Array.from(new Set((params.aliases || []).map((a) => a.trim()).filter(Boolean)));
        if (params.entityType === 'GROUP') {
            await this.productOptionGroupService.update(ctx, {
                id: params.id,
                customFields: { aliases: cleanAliases },
            } as any);
        } else {
            await this.productOptionService.update(ctx, {
                id: params.id,
                customFields: { aliases: cleanAliases },
            } as any);
        }
        return true;
    }

    /**
     * Grants a seller (vendorId) shop-level ('VENDOR') access to all non-GLOBAL, non-REJECTED
     * ProductOptionGroups and ProductOptions attached to a product they are selling/grafting onto.
     * Preserves existing createdByVendorId and allowedVendorIds without exposing to unrelated sellers.
     */
    async grantVendorAccessToProductOptionGroups(
        ctx: RequestContext,
        productId: string | number,
        vendorId: string | number,
    ): Promise<void> {
        const vIdStr = String(vendorId);
        if (!productId || !vIdStr) return;

        const attachedGroups = await this.connection.getRepository(ctx, ProductOptionGroup).find({
            where: { products: { id: productId as any } },
            relations: ['options'],
        });

        for (const og of attachedGroups) {
            if ((og as any).deletedAt) continue;
            const cf = (og as any).customFields || {};
            const scope = cf.scope || 'GLOBAL';
            const modStatus = cf.moderationStatus || 'APPROVED';

            if (scope !== 'GLOBAL' && modStatus !== 'REJECTED') {
                const existingAllowed = parseListField(cf.allowedVendorIds);
                const allowedSet = new Set<string>(existingAllowed);
                if (cf.createdByVendorId) {
                    allowedSet.add(String(cf.createdByVendorId));
                }
                allowedSet.add(vIdStr);

                if (scope !== 'VENDOR' || !existingAllowed.includes(vIdStr) || (cf.createdByVendorId && !existingAllowed.includes(String(cf.createdByVendorId)))) {
                    await this.productOptionGroupService.update(ctx, {
                        id: og.id,
                        customFields: {
                            scope: 'VENDOR',
                            allowedVendorIds: Array.from(allowedSet),
                        },
                    } as any);
                }
            }

            for (const opt of og.options || []) {
                if ((opt as any).deletedAt) continue;
                const ocf = (opt as any).customFields || {};
                const oScope = ocf.scope || 'GLOBAL';
                const oStatus = ocf.moderationStatus || 'APPROVED';

                if (oScope !== 'GLOBAL' && oStatus !== 'REJECTED') {
                    const existingOAllowed = parseListField(ocf.allowedVendorIds);
                    const oAllowedSet = new Set<string>(existingOAllowed);
                    if (ocf.createdByVendorId) {
                        oAllowedSet.add(String(ocf.createdByVendorId));
                    }
                    oAllowedSet.add(vIdStr);

                    if (oScope !== 'VENDOR' || !existingOAllowed.includes(vIdStr) || (ocf.createdByVendorId && !existingOAllowed.includes(String(ocf.createdByVendorId)))) {
                        await this.productOptionService.update(ctx, {
                            id: opt.id,
                            customFields: {
                                scope: 'VENDOR',
                                allowedVendorIds: Array.from(oAllowedSet),
                            },
                        } as any);
                    }
                }
            }
        }
    }

    private async syncProductVariantNames(ctx: RequestContext, productId: number): Promise<void> {
        const lang = ctx.languageCode || 'fr';
        const prodRows = await this.connection.rawConnection.query(
            `SELECT name FROM product_translation WHERE "baseId" = $1 AND "languageCode" = $2 LIMIT 1`,
            [productId, lang],
        );
        const prodName = prodRows[0]?.name;
        if (!prodName) return;

        const variants = await this.connection.rawConnection.query(
            `SELECT id FROM product_variant WHERE "productId" = $1 AND "deletedAt" IS NULL`,
            [productId],
        );

        for (const v of variants) {
            const opts = await this.connection.rawConnection.query(
                `SELECT COALESCE(pot.name, po.code) AS name
                 FROM product_variant_options_product_option pvo
                 INNER JOIN product_option po ON po.id = pvo."productOptionId"
                 LEFT JOIN product_option_translation pot ON pot."baseId" = po.id AND pot."languageCode" = $2
                 WHERE pvo."productVariantId" = $1 AND po."deletedAt" IS NULL
                 ORDER BY po."groupId" ASC, po.id ASC`,
                [v.id, lang],
            );
            const optSuffix = opts.map((o: any) => o.name).filter(Boolean).join(' - ');
            const newName = optSuffix ? `${prodName} - ${optSuffix}` : prodName;
            await this.connection.rawConnection.query(
                `UPDATE product_variant_translation SET name = $1, "updatedAt" = NOW() WHERE "baseId" = $2 AND "languageCode" = $3`,
                [newName, v.id, lang],
            );
            // Keep the storefront search index consistent with the new variant name.
            await this.connection.rawConnection.query(
                `UPDATE search_index_item SET "productVariantName" = $1 WHERE "productVariantId" = $2 AND "languageCode" = $3`,
                [newName, v.id, lang],
            ).catch(() => null);
        }
    }
}

function optCodeFallback(grp: any): string {
    return grp?.code || '';
}

function parseListField(val: any): string[] {
    if (!val) return [];
    if (Array.isArray(val)) return val.map(String).filter(Boolean);
    if (typeof val === 'string') {
        return val.split(',').map((s) => s.trim()).filter(Boolean);
    }
    return [];
}
