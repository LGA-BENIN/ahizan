import { Injectable } from '@nestjs/common';
import {
    TransactionalConnection,
    RequestContext,
    Collection,
    CollectionService,
    ChannelService,
    ProductService,
    Product,
} from '@vendure/core';
import { OptionGroupGovernanceService } from './option-group-governance.service';

@Injectable()
export class CategoryGovernanceService {
    constructor(
        private connection: TransactionalConnection,
        private collectionService: CollectionService,
        private channelService: ChannelService,
        private productService: ProductService,
        private optionGovernance: OptionGroupGovernanceService,
    ) {}

    /**
     * Suggests existing active Collections matching a seller's proposed category name.
     */
    async suggestCategoryMatches(
        ctx: RequestContext,
        query: string,
    ): Promise<Array<{ id: string; name: string; slug: string; parentName: string | null; score: number }>> {
        const normQuery = this.optionGovernance.normalizeKey(query);
        if (!normQuery) return [];

        const lang = ctx.languageCode || 'fr';
        const collections = await this.connection.getRepository(ctx, Collection).find({
            relations: ['translations', 'parent', 'parent.translations'],
        });

        const results: Array<{ id: string; name: string; slug: string; parentName: string | null; score: number }> = [];

        for (const coll of collections) {
            if ((coll as any).isPrivate || (coll as any).isRoot) continue;
            const tr = coll.translations?.find((t: any) => t.languageCode === lang) || coll.translations?.[0];
            const name = tr?.name || '';
            const slug = tr?.slug || '';
            if (!name || name === '__root_collection__') continue;

            const parentTr = coll.parent?.translations?.find((t: any) => t.languageCode === lang) || coll.parent?.translations?.[0];
            const parentName = parentTr?.name && parentTr.name !== '__root_collection__' ? parentTr.name : null;

            const normName = this.optionGovernance.normalizeKey(name);
            let score = 0;
            if (normName === normQuery) {
                score = 100;
            } else if (normName.includes(normQuery) || normQuery.includes(normName)) {
                score = 80;
            } else if (normQuery.length >= 4) {
                const dist = this.optionGovernance.levenshteinDistance(normQuery, normName);
                if (dist <= 2) {
                    score = 70 - dist * 10;
                }
            }

            if (score > 0) {
                results.push({
                    id: String(coll.id),
                    name,
                    slug,
                    parentName,
                    score,
                });
            }
        }

        return results.sort((a, b) => b.score - a.score).slice(0, 5);
    }

    /**
     * Lists products with pending category proposals for admin visibility.
     */
    async getPendingCategoryProposals(ctx: RequestContext): Promise<any[]> {
        const lang = ctx.languageCode || 'fr';
        const rows = await this.connection.rawConnection.query(
            `SELECT p.id AS "productId",
                    COALESCE(pt.name, 'Produit #' || p.id) AS "productName",
                    p."customFieldsProposedcategoryname" AS "proposedCategoryName",
                    p."customFieldsProposedparentcollectionid" AS "proposedParentCollectionId",
                    COALESCE(ct.name, '') AS "proposedParentName",
                    p."customFieldsCategoryproposalstatus" AS "categoryProposalStatus",
                    v.id AS "vendorId",
                    v.name AS "vendorName"
             FROM product p
             LEFT JOIN product_translation pt ON pt."baseId" = p.id AND pt."languageCode" = $1
             LEFT JOIN collection_translation ct ON ct."baseId" = p."customFieldsProposedparentcollectionid" AND ct."languageCode" = $1
             LEFT JOIN vendor v ON v.id = p."customFieldsVendorid"
             WHERE p."deletedAt" IS NULL
               AND p."customFieldsCategoryproposalstatus" = 'PENDING'
               AND p."customFieldsProposedcategoryname" IS NOT NULL
             ORDER BY p."updatedAt" DESC
             LIMIT 200`,
            [lang],
        );
        return rows.map((r: any) => ({
            ...r,
            productId: String(r.productId),
            proposedParentCollectionId: r.proposedParentCollectionId ? String(r.proposedParentCollectionId) : null,
            vendorId: r.vendorId ? String(r.vendorId) : null,
        }));
    }

    /**
     * Resolves a vendor's category proposal directly from the validation cockpit:
     * - CREATE_AND_APPROVE: creates the real Collection, assigns product variants, marks APPROVED.
     * - MAP_TO_EXISTING: assigns product variants to targetCollectionId, marks MAPPED.
     * - REJECT: marks categoryProposalStatus = REJECTED and rejects product with reason.
     */
    async adminResolveCategoryProposal(
        ctx: RequestContext,
        params: {
            productId: string;
            action: 'CREATE_AND_APPROVE' | 'MAP_TO_EXISTING' | 'REJECT';
            categoryName?: string;
            parentCollectionId?: string;
            targetCollectionId?: string;
            rejectionReason?: string;
        },
    ): Promise<{ success: boolean; collectionId?: string }> {
        const pid = Number(params.productId);
        if (!pid) throw new Error('ID produit invalide.');

        const lang = ctx.languageCode || 'fr';

        if (params.action === 'REJECT') {
            const reason = (params.rejectionReason || '').trim() || 'Catégorie proposée refusée par l\'administrateur.';
            await this.productService.update(ctx, {
                id: pid,
                customFields: {
                    categoryProposalStatus: 'REJECTED',
                    approvalStatus: 'rejected',
                    rejectionReason: reason,
                },
            } as any);
            return { success: true };
        }

        const product = await this.productService.findOne(ctx, pid, ['variants']);
        const variantIds: string[] = (product?.variants || []).filter((v: any) => !v.deletedAt).map((v: any) => String(v.id));

        if (params.action === 'MAP_TO_EXISTING') {
            const targetId = params.targetCollectionId;
            if (!targetId) throw new Error('Veuillez sélectionner une catégorie existante cible.');
            await this.attachVariantsToCollection(ctx, variantIds, targetId);
            await this.productService.update(ctx, {
                id: pid,
                customFields: { categoryProposalStatus: 'MAPPED' },
            } as any);
            return { success: true, collectionId: String(targetId) };
        }

        if (params.action === 'CREATE_AND_APPROVE') {
            const cleanName = (params.categoryName || (product as any)?.customFields?.proposedCategoryName || '').trim();
            if (!cleanName) throw new Error('Nom de catégorie requis pour la création.');

            const parentId = params.parentCollectionId || ((product as any)?.customFields?.proposedParentCollectionId ? String((product as any).customFields.proposedParentCollectionId) : undefined);

            // Prevent duplicate categories: if a matching active collection already exists, map to it instead of creating a duplicate.
            const existingMatches = await this.suggestCategoryMatches(ctx, cleanName);
            const exactMatch = existingMatches.find(m => m.score === 100);
            if (exactMatch) {
                await this.attachVariantsToCollection(ctx, variantIds, exactMatch.id);
                await this.productService.update(ctx, {
                    id: pid,
                    customFields: { categoryProposalStatus: 'MAPPED' },
                } as any);
                return { success: true, collectionId: String(exactMatch.id) };
            }
            const slug = this.optionGovernance.toSlugCode(cleanName) + '-' + Date.now().toString(36).slice(-4);

            const createdCollection = await this.collectionService.create(ctx, {
                isPrivate: false,
                ...(parentId ? { parentId } : {}),
                translations: [{
                    languageCode: lang as any,
                    name: cleanName,
                    slug,
                    description: '',
                }],
                filters: variantIds.length > 0
                    ? [{
                        code: 'variant-id-filter',
                        arguments: [{ name: 'variantIds', value: JSON.stringify(variantIds) }],
                    }]
                    : [],
            });

            await this.channelService.assignToChannels(ctx, Collection, createdCollection.id, ['1']).catch(() => null);
            await this.attachVariantsToCollection(ctx, variantIds, String(createdCollection.id));

            await this.productService.update(ctx, {
                id: pid,
                customFields: {
                    categoryProposalStatus: 'APPROVED',
                    proposedCategoryName: cleanName,
                },
            } as any);
            return { success: true, collectionId: String(createdCollection.id) };
        }

        throw new Error(`Action inconnue : ${params.action}`);
    }

    private async attachVariantsToCollection(ctx: RequestContext, variantIds: string[], collectionId: string): Promise<void> {
        if (!variantIds.length || !collectionId) return;

        const collection = await this.connection.getRepository(ctx, Collection).findOne({
            where: { id: collectionId as any },
        });
        if (!collection) {
            throw new Error(`Collection #${collectionId} introuvable.`);
        }

        const existingFilters = (collection as any).filters || [];
        const variantFilter = existingFilters.find((f: any) => f.code === 'variant-id-filter');
        let currentVariantIds: string[] = [];
        if (variantFilter) {
            const arg = variantFilter.args?.find((a: any) => a.name === 'variantIds');
            if (arg?.value) {
                try {
                    currentVariantIds = JSON.parse(arg.value);
                } catch {
                    currentVariantIds = [];
                }
            }
        }
        const mergedIds = Array.from(new Set([...currentVariantIds, ...variantIds.map(String)]));
        const updatedFilters = existingFilters.filter((f: any) => f.code !== 'variant-id-filter');
        updatedFilters.push({
            code: 'variant-id-filter',
            args: [{ name: 'variantIds', value: JSON.stringify(mergedIds) }],
        });

        await this.connection.getRepository(ctx, Collection).update(
            { id: collectionId as any },
            { filters: updatedFilters },
        );

        for (const vid of variantIds) {
            await this.connection.rawConnection.query(
                `INSERT INTO collection_product_variants_product_variant ("collectionId", "productVariantId")
                 VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                [Number(collectionId), Number(vid)],
            );
        }
    }
}
