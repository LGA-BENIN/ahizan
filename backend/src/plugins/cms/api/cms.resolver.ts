import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Ctx, RequestContext, Transaction, Allow, Permission, ID, PaginatedList, AssetService, Asset, ChannelService, User, Channel, CollectionService, Collection, TransactionalConnection } from '@vendure/core';
import { DeletionResponse } from '@vendure/common/lib/generated-types';
import { CMSService } from '../service/cms.service';
import { ExperienceEngineService } from '../service/experience-engine.service';
import { SearchEngineService } from '../service/search-engine.service';
import { Page } from '../entities/page.entity';
import { PageSection } from '../entities/section.entity';
import { PagePreset } from '../entities/page-preset.entity';
import { SiteSeason } from '../entities/site-season.entity';
import { manageCMSPermission } from '../cms.permissions';

let shopCollectionsTreeCache: { data: any[]; expiresAt: number } | null = null;

export function invalidateCollectionsTreeCache() {
    shopCollectionsTreeCache = null;
}

@Resolver()
export class CMSAdminResolver {
    constructor(
        private cmsService: CMSService,
        private assetService: AssetService,
        private channelService: ChannelService,
        private collectionService: CollectionService,
        private connection: TransactionalConnection,
    ) { }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createCmsAsset(@Ctx() ctx: RequestContext, @Args('file') file: any): Promise<Asset> {
        const channel = await this.channelService.getDefaultChannel();
        const superAdminCtx = new RequestContext({
            channel,
            apiType: 'admin',
            isAuthorized: true,
            authorizedAsOwnerOnly: false,
        });

        // Check if file is a GIF - if so, skip Sharp processing to preserve animation
        const isGif = file.mimetype === 'image/gif' || file.filename?.toLowerCase().endsWith('.gif');

        if (isGif) {
            // For GIFs, we need to save the file directly without processing
            // This is a workaround to preserve GIF animation
            const fs = require('fs');
            const path = require('path');
            const assetsDir = path.join(__dirname, '../../../static/assets');
            const uniqueName = `${Date.now()}-${file.filename}`;
            const filePath = path.join(assetsDir, uniqueName);

            // Ensure directory exists
            if (!fs.existsSync(assetsDir)) {
                fs.mkdirSync(assetsDir, { recursive: true });
            }

            // Write file directly
            const buffer = await file.buffer;
            fs.writeFileSync(filePath, buffer);

            // Create asset record manually
            const asset = new Asset();
            asset.name = file.filename;
            asset.type = 'IMAGE' as any;
            asset.mimeType = 'image/gif';
            asset.source = `/assets/${uniqueName}`;
            asset.preview = `/assets/${uniqueName}`;
            asset.fileSize = buffer.length;
            asset.width = 0; // Will be 0 for unprocessed GIFs
            asset.height = 0;
            asset.focalPoint = { x: 0.5, y: 0.5 };

            const savedAsset = await this.connection.getRepository(superAdminCtx, Asset).save(asset);
            return savedAsset;
        }

        const res = await this.assetService.create(superAdminCtx, { file });
        if ((res as any).errorCode) {
            throw new Error((res as any).message || 'Asset upload failed');
        }
        return res as Asset;
    }

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async pages(@Ctx() ctx: RequestContext, @Args() args: any): Promise<PaginatedList<Page>> {
        return this.cmsService.findAll(ctx, args.options);
    }

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async page(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<Page | null> {
        return this.cmsService.findOne(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createPage(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<Page> {
        return this.cmsService.createPage(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async updatePage(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<Page> {
        return this.cmsService.updatePage(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async deletePage(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<DeletionResponse> {
        return this.cmsService.deletePage(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createSection(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<PageSection> {
        return this.cmsService.createSection(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async updateSection(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<PageSection> {
        return this.cmsService.updateSection(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async deleteSection(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<DeletionResponse> {
        return this.cmsService.deleteSection(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async initializeHomePage(@Ctx() ctx: RequestContext, @Args() args: { pageId: ID }): Promise<Page | null> {
        return this.cmsService.initializeHomePage(ctx, args.pageId);
    }

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async pagePresets(@Ctx() ctx: RequestContext): Promise<PagePreset[]> {
        return this.cmsService.findAllPresets(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createPreset(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<PagePreset> {
        return this.cmsService.createPreset(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async updatePreset(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<PagePreset> {
        return this.cmsService.updatePreset(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async deletePreset(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<DeletionResponse> {
        return this.cmsService.deletePreset(ctx, args.id);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async applyPreset(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID, pageId: ID }): Promise<Page | null> {
        return this.cmsService.applyPreset(ctx, args.presetId, args.pageId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async savePageAsPreset(@Ctx() ctx: RequestContext, @Args() args: { pageId: ID, name: string, description?: string }): Promise<PagePreset> {
        return this.cmsService.savePageAsPreset(ctx, args.pageId, args.name, args.description);
    }

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async previewPreset(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<Page | null> {
        return this.cmsService.previewPreset(ctx, args.presetId);
    }

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async siteSeasons(@Ctx() ctx: RequestContext): Promise<SiteSeason[]> {
        return this.cmsService.findAllSeasons(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createSeason(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<SiteSeason> {
        return this.cmsService.createSeason(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async updateSeason(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<SiteSeason> {
        return this.cmsService.updateSeason(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async deleteSeason(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<DeletionResponse> {
        return this.cmsService.deleteSeason(ctx, args.id);
    }

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async cmsFacetValues(@Ctx() ctx: RequestContext): Promise<any[]> {
        const { FacetValue } = await import('@vendure/core');
        const connection = (this.cmsService as any).connection;
        const facets = await connection.getRepository(ctx, FacetValue).find({
            relations: ['facet']
        });
        
        // Translate and map to public JSON
        return facets.map((f: any) => ({
            id: f.id,
            name: f.name || f.code, // Fallback to code if name is undefined (translations)
            code: f.code,
            facet: {
                name: f.facet?.name || f.facet?.code,
                code: f.facet?.code
            }
        }));
    }

    @Query()
    @Allow(Permission.Public)
    async cmsCollectionsTree(@Ctx() ctx: RequestContext): Promise<any[]> {
        try {
            // Use TransactionalConnection directly (same pattern as CMSService and bootstrap diagnostic)
            const connection = (this.cmsService as any).connection;
            const { Collection: CollectionEntity } = await import('@vendure/core');
            const collections = await connection.getRepository(ctx, CollectionEntity).find({
                relations: ['featuredAsset', 'parent', 'translations'],
            });

            console.log(`[cmsCollectionsTree admin] Found ${collections.length} total collections`);

            const getName = (coll: any): string => {
                // Vendure v3: name/slug are on translations, not directly on the entity
                if (coll.name) return coll.name;
                const trans = coll.translations || [];
                const frTrans = trans.find((t: any) => t.languageCode === 'fr') || trans[0];
                return frTrans?.name || coll.slug || '';
            };
            const getSlug = (coll: any): string => {
                if (coll.slug) return coll.slug;
                const trans = coll.translations || [];
                const frTrans = trans.find((t: any) => t.languageCode === 'fr') || trans[0];
                return frTrans?.slug || '';
            };

            // Filter out root/technical collections (Vendure creates a root collection with no real name)
            const filteredIds = new Set<string>();
            const realCollections = collections.filter((c: any) => {
                const name = getName(c);
                const isRoot = !name || name.startsWith('_root_') || name === '__root_collection__';
                if (isRoot) filteredIds.add(c.id);
                return !isRoot;
            });

            console.log(`[cmsCollectionsTree admin] After filtering root collections: ${realCollections.length} collections`);

            // Log each collection for debugging
            realCollections.forEach((c: any) => {
                console.log(`[cmsCollectionsTree admin] Collection: id=${c.id}, name=${getName(c)}, slug=${getSlug(c)}, parentId=${c.parentId}`);
            });

            // Collections whose parent was filtered out become top-level
            const topLevel = realCollections.filter((c: any) => {
                return !c.parentId || c.parentId === c.id || filteredIds.has(c.parentId);
            });
            console.log(`[cmsCollectionsTree admin] Top-level collections: ${topLevel.length}`);

            const buildNode = (coll: any): any => {
                const children = realCollections.filter((c: any) => c.parentId === coll.id && c.id !== coll.id);
                return {
                    id: coll.id,
                    name: getName(coll),
                    slug: getSlug(coll),
                    featuredAsset: coll.featuredAsset || null,
                    children: children.map(buildNode),
                };
            };
            const result = topLevel.map(buildNode);
            console.log(`[cmsCollectionsTree admin] Returning ${result.length} collection nodes`);
            return result;
        } catch (error) {
            console.error('[cmsCollectionsTree admin] Error:', error);
            return [];
        }
    }

    // --- Draft System ---

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async getActiveDraft(@Ctx() ctx: RequestContext): Promise<PagePreset | null> {
        return this.cmsService.getActiveDraft(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createDraftFromPreset(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.createDraftFromPreset(ctx, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createDraftFromCurrentPage(@Ctx() ctx: RequestContext, @Args() args: { pageId: ID }): Promise<PagePreset> {
        return this.cmsService.createDraftFromCurrentPage(ctx, args.pageId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async updateDraftSection(@Ctx() ctx: RequestContext, @Args() args: { draftId: ID, sectionType: string, sectionDataJson: string }): Promise<PagePreset> {
        return this.cmsService.updateDraftSection(ctx, args.draftId, args.sectionType, args.sectionDataJson);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async publishDraft(@Ctx() ctx: RequestContext, @Args() args: { draftId: ID, pageId: ID }): Promise<Page | null> {
        return this.cmsService.publishDraft(ctx, args.draftId, args.pageId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createPresetFromDraft(@Ctx() ctx: RequestContext, @Args() args: { draftId: ID, name: string, description?: string }): Promise<PagePreset> {
        return this.cmsService.createPresetFromDraft(ctx, args.draftId, args.name, args.description);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async updatePresetFromDraft(@Ctx() ctx: RequestContext, @Args() args: { draftId: ID, presetId: ID }): Promise<PagePreset> {
        return this.cmsService.updatePresetFromDraft(ctx, args.draftId, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async archivePreset(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.archivePreset(ctx, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async restorePresetVersion(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.restorePresetVersion(ctx, args.presetId);
    }

    // --- SeasonSchedule ---

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async seasonSchedules(@Ctx() ctx: RequestContext): Promise<any[]> {
        return this.cmsService.findAllSeasonSchedules(ctx);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createSeasonSchedule(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<any> {
        return this.cmsService.createSeasonSchedule(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async updateSeasonSchedule(@Ctx() ctx: RequestContext, @Args('input') input: any): Promise<any> {
        return this.cmsService.updateSeasonSchedule(ctx, input);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async deleteSeasonSchedule(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<DeletionResponse> {
        return this.cmsService.deleteSeasonSchedule(ctx, args.id);
    }

    // --- Habillage System ---

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async activeHabillage(@Ctx() ctx: RequestContext): Promise<PagePreset | null> {
        return this.cmsService.getActiveHabillage(ctx);
    }

    @Query()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async habillages(@Ctx() ctx: RequestContext, @Args() args: { status?: string, isBackup?: boolean }): Promise<PagePreset[]> {
        return this.cmsService.findHabillages(ctx, args.status, args.isBackup);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async createInstantHabillage(@Ctx() ctx: RequestContext, @Args() args: { name: string }): Promise<PagePreset> {
        return this.cmsService.createInstantHabillage(ctx, args.name);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async openHabillage(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.openHabillage(ctx, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async setHabillageDefault(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.setHabillageDefault(ctx, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async unsetHabillageDefault(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.unsetHabillageDefault(ctx, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async undoHabillage(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.undoHabillage(ctx, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async redoHabillage(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<PagePreset> {
        return this.cmsService.redoHabillage(ctx, args.presetId);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async autoSaveHabillage(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID, sectionsJson: string }): Promise<PagePreset> {
        return this.cmsService.autoSaveHabillage(ctx, args.presetId, args.sectionsJson);
    }

    @Mutation()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async publishHabillage(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID, pageId: ID, sectionsJson?: string }): Promise<Page> {
        return this.cmsService.publishHabillage(ctx, args.presetId, args.pageId, args.sectionsJson);
    }

    @Mutation()
    @Transaction()
    @Allow(manageCMSPermission.Permission, Permission.UpdateSettings)
    async deleteHabillage(@Ctx() ctx: RequestContext, @Args() args: { id: ID }): Promise<DeletionResponse> {
        return this.cmsService.deleteHabillage(ctx, args.id);
    }


}

@Resolver()
export class CMSShopResolver {
    constructor(
        private cmsService: CMSService,
        private collectionService: CollectionService,
        private experienceEngine: ExperienceEngineService,
        private searchEngine: SearchEngineService,
    ) { }

    @Query()
    @Allow(Permission.Public)
    async page(@Ctx() ctx: RequestContext, @Args() args: { id?: ID, slug?: string }): Promise<Page | null> {
        if (args.id) {
            return this.cmsService.findOne(ctx, args.id);
        }
        return this.cmsService.findOneBySlug(ctx, args.slug || '');
    }

    @Query()
    @Allow(Permission.Public)
    async pageExperience(@Ctx() ctx: RequestContext, @Args() args: { slug: string, context?: any }): Promise<any> {
        const page = await this.cmsService.findOneBySlug(ctx, args.slug);
        if (!page) {
            return { slug: args.slug, title: '', sections: [], evaluatedCount: 0 };
        }

        const expContext = args.context || {};
        const sections = page.sections || [];
        const filteredSections = sections.filter(s => {
            if (!s.isActive) return false;
            return this.experienceEngine.evaluateRules(s.rulesJson, expContext);
        });

        return {
            slug: page.slug,
            title: page.title,
            sections: filteredSections,
            evaluatedCount: sections.length
        };
    }

    @Query()
    @Allow(Permission.Public)
    async emsSearch(@Ctx() ctx: RequestContext, @Args() args: { query: string, geoZoneId?: string }): Promise<any> {
        return this.searchEngine.search(args.query, { geoZoneId: args.geoZoneId });
    }

    @Query()
    @Allow(Permission.Public)
    async activeSeason(@Ctx() ctx: RequestContext): Promise<SiteSeason | null> {
        return this.cmsService.getActiveSeason(ctx);
    }

    @Query()
    @Allow(Permission.Public)
    async previewPreset(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<Page | null> {
        return this.cmsService.previewPreset(ctx, args.presetId);
    }

    @Query()
    @Allow(Permission.Public)
    async previewHabillage(@Ctx() ctx: RequestContext, @Args() args: { presetId: ID }): Promise<any> {
        return this.cmsService.previewHabillage(ctx, args.presetId);
    }

    @Query()
    @Allow(Permission.Public)
    async cmsFacetValues(@Ctx() ctx: RequestContext): Promise<any[]> {
        const { FacetValue } = await import('@vendure/core');
        const connection = (this.cmsService as any).connection;
        const facets = await connection.getRepository(ctx, FacetValue).find({
            relations: ['facet']
        });
        
        return facets.map((f: any) => ({
            id: f.id,
            name: f.name || f.code,
            code: f.code,
            facet: {
                name: f.facet?.name || f.facet?.code,
                code: f.facet?.code
            }
        }));
    }

    @Query()
    @Allow(Permission.Public)
    async cmsCollectionsTree(@Ctx() ctx: RequestContext): Promise<any[]> {
        if (shopCollectionsTreeCache && shopCollectionsTreeCache.expiresAt > Date.now()) {
            return shopCollectionsTreeCache.data;
        }

        try {
            // Use TransactionalConnection directly (same pattern as CMSService and bootstrap diagnostic)
            const connection = (this.cmsService as any).connection;
            const { Collection: CollectionEntity } = await import('@vendure/core');
            const collections = await connection.getRepository(ctx, CollectionEntity).find({
                relations: ['featuredAsset', 'parent', 'translations'],
            });

            const getName = (coll: any): string => {
                // Vendure v3: name/slug are on translations, not directly on the entity
                if (coll.name) return coll.name;
                const trans = coll.translations || [];
                const frTrans = trans.find((t: any) => t.languageCode === 'fr') || trans[0];
                return frTrans?.name || coll.slug || '';
            };
            const getSlug = (coll: any): string => {
                if (coll.slug) return coll.slug;
                const trans = coll.translations || [];
                const frTrans = trans.find((t: any) => t.languageCode === 'fr') || trans[0];
                return frTrans?.slug || '';
            };

            // Filter out root/technical collections (Vendure creates a root collection with no real name)
            const filteredIds = new Set<string>();
            const realCollections = collections.filter((c: any) => {
                const name = getName(c);
                const isRoot = !name || name.startsWith('_root_') || name === '__root_collection__';
                if (isRoot) filteredIds.add(c.id);
                return !isRoot;
            });

            // Collections whose parent was filtered out become top-level
            const topLevel = realCollections.filter((c: any) => {
                return !c.parentId || c.parentId === c.id || filteredIds.has(c.parentId);
            });
            const buildNode = (coll: any): any => {
                const children = realCollections.filter((c: any) => c.parentId === coll.id && c.id !== coll.id);
                return {
                    id: coll.id,
                    name: getName(coll),
                    slug: getSlug(coll),
                    featuredAsset: coll.featuredAsset || null,
                    children: children.map(buildNode),
                };
            };
            const result = topLevel.map(buildNode);
            shopCollectionsTreeCache = { data: result, expiresAt: Date.now() + 2 * 60 * 1000 };
            return result;
        } catch (error) {
            return [];
        }
    }
}
