import { Injectable } from '@nestjs/common';
import { EntityHydrator, ListQueryBuilder, TransactionalConnection, ID, RequestContext, PaginatedList, Logger } from '@vendure/core';
import { DeletionResponse, DeletionResult } from '@vendure/common/lib/generated-types';
import { Page } from '../entities/page.entity';
import { PageSection } from '../entities/section.entity';
import { Market } from '../../geo-engine/entities/market.entity';
import { GeoZone } from '../../geo-engine/entities/geo-zone.entity';
import { PagePreset } from '../entities/page-preset.entity';
import { SiteSeason } from '../entities/site-season.entity';
import * as fs from 'fs/promises';
import * as path from 'path';

@Injectable()
export class CMSService {
    private lastSeasonCheck: number = 0;
    private readonly SEASON_CHECK_INTERVAL = 5 * 60 * 1000; // 5 minutes

    constructor(
        private connection: TransactionalConnection,
        private listQueryBuilder: ListQueryBuilder,
        private entityHydrator: EntityHydrator,
    ) { }

    private replacePlaceholdersInObject(obj: any, replacer: (txt: string) => string): any {
        if (typeof obj === 'string') {
            return replacer(obj);
        }
        if (Array.isArray(obj)) {
            return obj.map(item => this.replacePlaceholdersInObject(item, replacer));
        }
        if (obj !== null && typeof obj === 'object') {
            const result: any = {};
            for (const key of Object.keys(obj)) {
                result[key] = this.replacePlaceholdersInObject(obj[key], replacer);
            }
            return result;
        }
        return obj;
    }

    private getAssetUrl(pathStr: string | null | undefined): string {
        if (!pathStr) return '';
        const normalizedPath = pathStr.replace(/\\/g, '/');
        if (normalizedPath.startsWith('http://') || normalizedPath.startsWith('https://')) {
            return normalizedPath;
        }
        
        let cleanPath = normalizedPath.startsWith('/') ? normalizedPath.substring(1) : normalizedPath;
        if (!cleanPath.startsWith('assets/')) {
            cleanPath = `assets/${cleanPath}`;
        }
        
        const isDev = process.env.APP_ENV === 'dev';
        const baseUrl = isDev 
            ? `http://localhost:${process.env.PORT || 3000}`
            : (process.env.ASSET_URL_PREFIX ? process.env.ASSET_URL_PREFIX.replace(/\/assets\/?$/, '') : 'https://api.ahizan.com');
            
        return `${baseUrl}/${cleanPath}`;
    }

    findAll(ctx: RequestContext, options?: any): Promise<PaginatedList<Page>> {
        return this.listQueryBuilder
            .build(Page, options, { ctx })
            .getManyAndCount()
            .then(([items, totalItems]) => ({ items, totalItems }));
    }

    async findOne(ctx: RequestContext, id: ID): Promise<Page | null> {
        // Disable cache to ensure fresh reads after mutations
        const page = await this.connection.getRepository(ctx, Page).findOne({
            where: { id },
            relations: ['sections'],
            cache: false,
        });
        if (page && page.sections) {
            page.sections.sort((a, b) => (a.order || 0) - (b.order || 0));
        }
        return page;
    }

    async findOneBySlug(ctx: RequestContext, slug: string): Promise<Page | null> {
        const now = new Date();

        // 1. Check if an active Season campaign is currently active
        const activeSeason = await this.connection.getRepository(ctx, SiteSeason)
            .createQueryBuilder('season')
            .leftJoinAndSelect('season.preset', 'preset')
            .where('season.isActive = :isActive', { isActive: true })
            .andWhere('(season.startDate IS NULL OR season.startDate <= :now)', { now })
            .andWhere('(season.endDate IS NULL OR season.endDate >= :now)', { now })
            .orderBy('season.updatedAt', 'DESC')
            .getOne();

        if (activeSeason?.preset?.sectionsJson) {
            try {
                const rawSections = JSON.parse(activeSeason.preset.sectionsJson);
                if (Array.isArray(rawSections) && rawSections.length > 0) {
                    const pageSections = rawSections.filter((s: any) => {
                        const sSlug = s.pageSlug || 'home';
                        return sSlug === slug || (slug === 'home' && (!s.pageSlug || s.pageSlug === 'home'));
                    });

                    if (pageSections.length > 0) {
                        const dynamicSections = pageSections.map((s: any, idx: number) => new PageSection({
                            id: s.id || `season-sec-${idx}`,
                            type: s.type,
                            title: s.title || '',
                            description: s.description || '',
                            layout: s.layout || 'grid',
                            order: s.order !== undefined ? s.order : idx,
                            isActive: s.isActive !== false,
                            dataJson: typeof s.dataJson === 'string' ? s.dataJson : JSON.stringify(s.dataJson || s.data || {}),
                        }));
                        dynamicSections.sort((a, b) => (a.order || 0) - (b.order || 0));

                        return new Page({
                            id: (slug === 'home' ? 'home' : `season-${slug}`) as any,
                            slug,
                            title: slug === 'home' ? `Accueil • ${activeSeason.name}` : slug,
                            type: slug === 'home' ? 'HOME' : 'CUSTOM',
                            isActive: true,
                            sections: dynamicSections,
                            activePreset: activeSeason.preset
                        });
                    }
                }
            } catch (e) {
                Logger.error(`${'[CMS Service] Error parsing active season preset sectionsJson:'} ${e instanceof Error ? e.message : String(e)}`, 'CMSService', e instanceof Error ? e.stack : undefined);
            }
        }

        // 2. Normal State: Render the published Page and its active sections from database
        const page = await this.connection.getRepository(ctx, Page).findOne({
            where: { slug, isActive: true },
            relations: ['sections', 'activePreset'],
            cache: false,
        });

        if (page && page.sections && page.sections.length > 0) {
            page.sections.sort((a, b) => (a.order || 0) - (b.order || 0));
            return page;
        }

        // 3. Fallback: If page has no sections, check if a default Habillage preset exists
        if (!page || !page.sections || page.sections.length === 0) {
            const defaultHabillage = await this.connection.getRepository(ctx, PagePreset)
                .createQueryBuilder('preset')
                .where('preset.isDefault = :isDefault', { isDefault: true })
                .andWhere('preset.isBackup = :isBackup', { isBackup: false })
                .orderBy('preset.updatedAt', 'DESC')
                .getOne();

            if (defaultHabillage?.sectionsJson) {
                try {
                    const rawSections = JSON.parse(defaultHabillage.sectionsJson);
                    if (Array.isArray(rawSections) && rawSections.length > 0) {
                        const pageSections = rawSections.filter((s: any) => {
                            const sSlug = s.pageSlug || 'home';
                            return sSlug === slug || (slug === 'home' && (!s.pageSlug || s.pageSlug === 'home'));
                        });

                        if (pageSections.length > 0) {
                            const dynamicSections = pageSections.map((s: any, idx: number) => new PageSection({
                                id: s.id || `default-sec-${idx}`,
                                type: s.type,
                                title: s.title || '',
                                description: s.description || '',
                                layout: s.layout || 'grid',
                                order: s.order !== undefined ? s.order : idx,
                                isActive: s.isActive !== false,
                                dataJson: typeof s.dataJson === 'string' ? s.dataJson : JSON.stringify(s.dataJson || s.data || {}),
                            }));
                            dynamicSections.sort((a, b) => (a.order || 0) - (b.order || 0));

                            return new Page({
                                id: (slug === 'home' ? 'home' : `default-${slug}`) as any,
                                slug,
                                title: page?.title || defaultHabillage.name,
                                type: slug === 'home' ? 'HOME' : 'CUSTOM',
                                isActive: true,
                                sections: dynamicSections,
                                activePreset: defaultHabillage
                            });
                        }
                    }
                } catch (e) {
                    Logger.error(`${'[CMS Service] Error parsing fallback default habillage preset:'} ${e instanceof Error ? e.message : String(e)}`, 'CMSService', e instanceof Error ? e.stack : undefined);
                }
            }
        }

        if (page) {
            return page;
        }

        // If not found in Page, check if it matches a Market slug
        const market = await this.connection.getRepository(ctx, Market).findOne({
            where: { slug },
            relations: ['geoZone'],
        });

        if (market) {
            // Find home page to copy theme/layout settings if needed
            const homePage = await this.connection.getRepository(ctx, Page).findOne({
                where: { slug: 'home' },
                relations: ['sections'],
                cache: false,
            });

            const layoutSections = homePage
                ? homePage.sections.filter(s => ['THEME_SETTINGS', 'HEADER_CONF', 'TOP_BAR', 'FOOTER_CONF'].includes(s.type))
                : [];

            // Check if there is a customized page template for "market" slug
            const templatePage = await this.connection.getRepository(ctx, Page).findOne({
                where: { slug: 'market' },
                relations: ['sections'],
                cache: false,
            });

            let finalSections: PageSection[] = [];

            if (templatePage && templatePage.sections?.length > 0) {
                // Use template page layout, clone and customize sections
                finalSections = templatePage.sections.map(section => {
                    const s = new PageSection({
                        id: `market-section-${section.id}` as any,
                        type: section.type,
                        title: section.title,
                        description: section.description,
                        layout: section.layout,
                        order: section.order,
                        isActive: section.isActive,
                        dataJson: section.dataJson
                    });

                    if (s.dataJson) {
                        try {
                            let data = JSON.parse(s.dataJson);

                            const replacePlaceholders = (txt: string) => {
                                return txt
                                    .replace(/\{\{market\.name\}\}/g, market.name || '')
                                    .replace(/\{\{market\.slug\}\}/g, market.slug || '')
                                    .replace(/\{\{market\.description\}\}/g, market.description || '')
                                    .replace(/\{\{market\.image\}\}/g, this.getAssetUrl(market.image))
                                    .replace(/\{\{market\.icon\}\}/g, this.getAssetUrl(market.icon))
                                    .replace(/\{\{market\.latitude\}\}/g, market.centerLatitude ? String(market.centerLatitude) : '')
                                    .replace(/\{\{market\.longitude\}\}/g, market.centerLongitude ? String(market.centerLongitude) : '')
                                    .replace(/\{\{market\.radius\}\}/g, market.radiusMeters ? String(market.radiusMeters) : '')
                                    .replace(/\{\{market\.map\}\}/g, '<div id="ahizan-custom-map" class="ahizan-interactive-map" style="width:100%; height:450px; min-height:300px; border-radius:16px; border:1px solid #cbd5e1; z-index:10;"></div>');
                            };

                            data = this.replacePlaceholdersInObject(data, replacePlaceholders);

                            // Inject dynamic market info based on component type
                            if (s.type === 'HERO') {
                                data.title = market.name;
                                data.subtitle = `Découvrez les commerces, artisans et produits certifiés au sein du marché ${market.name}.`;
                                data.backgroundImage = this.getAssetUrl(market.image) || data.backgroundImage || '';
                            } else if (s.type === 'MARKET_HERO_BANNER' || s.type === 'MARKET_IDENTITY_HERO') {
                                data.marketId = String(market.id);
                                data.marketName = market.name;
                                data.marketSlug = market.slug;
                                data.marketDescription = market.description;
                                data.marketImage = this.getAssetUrl(market.image) || data.marketImage || '';
                                data.marketLocation = market.geoZone?.name || data.marketLocation || '';
                            } else if (s.type === 'MARKET_SEARCH_BAR' || s.type === 'MARKET_PRODUCT_SEARCH') {
                                data.marketId = String(market.id);
                                data.marketName = market.name;
                                data.marketSlug = market.slug;
                                data.placeholder = data.placeholder || `Rechercher un produit au ${market.name}...`;
                            } else if (s.type === 'MARKET_INFO') {
                                data = {
                                    id: market.id,
                                    name: market.name,
                                    slug: market.slug,
                                    description: market.description,
                                    latitude: market.centerLatitude,
                                    longitude: market.centerLongitude,
                                    radius: market.radiusMeters,
                                    image: this.getAssetUrl(market.image),
                                    icon: this.getAssetUrl(market.icon),
                                    location: market.geoZone ? { id: market.geoZone.id, name: market.geoZone.name, type: market.geoZone.type } : null,
                                    ...(typeof data === 'object' ? data : {})
                                };
                            } else if (s.type === 'MARKET_CODE') {
                                data.id = market.id;
                                data.name = market.name;
                                data.latitude = market.centerLatitude;
                                data.longitude = market.centerLongitude;
                                data.radius = market.radiusMeters;
                                data.type = 'MARKET';
                            } else if (s.type === 'LOCAL_PRODUCTS' || s.type === 'PRODUCT_COLLECTION') {
                                data.marketId = String(market.id);
                                data.marketName = market.name;
                                data.locationSource = 'FIXED_MARKET';
                                data.title = data.title || `🛍️ En ce moment à ${market.name}`;
                                data.subtitle = data.subtitle || `Articles disponibles immédiatement chez les vendeurs de ${market.name}`;
                            } else if (s.type === 'LOCAL_VENDORS' || s.type === 'LOCAL_VENDORS_SECTION' || s.type === 'VENDOR_SHOWCASE') {
                                data.marketId = String(market.id);
                                data.marketName = market.name;
                                data.locationSource = 'FIXED_MARKET';
                                data.title = data.title || `🏪 Les Boutiques de ${market.name}`;
                                data.subtitle = data.subtitle || `Commerçants et artisans installés au marché ${market.name}`;
                            } else if (s.type === 'TABBED_PRODUCT_GRID') {
                                data.marketId = String(market.id);
                                data.marketName = market.name;
                                data.title = data.title || `🔥 Ça bouge à ${market.name}`;
                                data.subtitle = data.subtitle || `Les meilleures affaires et nouveautés de ${market.name}`;
                            } else if (s.type === 'LOCAL_CASCADE_ENGINE') {
                                data.marketId = String(market.id);
                                data.marketName = market.name;
                                data.title = data.title || `🛍️ Tout le Marché de ${market.name}`;
                                data.subtitle = data.subtitle || `Filtrez par catégorie, prix et boutiques de ${market.name}`;
                            } else if (s.type === 'PRODUCT_GRID') {
                                data.marketId = String(market.id);
                                data.title = data.title || `Sélection de ${market.name}`;
                                data.subtitle = data.subtitle || `Les derniers articles ajoutés par les vendeurs du marché ${market.name}`;
                            }

                            s.dataJson = JSON.stringify(data);
                        } catch (e) {
                            Logger.error(`${`Failed to parse/process template section dataJson for market ${market.name}, section ${section.id}:`} ${e instanceof Error ? e.message : String(e)}`, 'CMSService', e instanceof Error ? e.stack : undefined);
                        }
                    }
                    return s;
                });
            } else {
                // Fallback to rich, intelligent default market layout
                const marketInfoSection = new PageSection({
                    id: 'market-info' as any,
                    type: 'MARKET_INFO',
                    title: `🌴 ${market.name}`,
                    description: market.description || `Marché officiel ${market.name}`,
                    layout: 'default',
                    order: 10,
                    isActive: true,
                    dataJson: JSON.stringify({
                        id: market.id,
                        name: market.name,
                        slug: market.slug,
                        description: market.description,
                        latitude: market.centerLatitude,
                        longitude: market.centerLongitude,
                        radius: market.radiusMeters,
                        image: this.getAssetUrl(market.image),
                        icon: this.getAssetUrl(market.icon),
                        location: market.geoZone ? { id: market.geoZone.id, name: market.geoZone.name, type: market.geoZone.type } : null,
                        showProducts: false,
                    }),
                });

                const marketCategoriesSection = new PageSection({
                    id: 'market-categories' as any,
                    type: 'CATEGORIES',
                    title: `🚶 Les Allées de ${market.name}`,
                    description: `Explorez les rayons et univers du marché ${market.name}`,
                    layout: 'grid',
                    order: 20,
                    isActive: true,
                    dataJson: JSON.stringify({
                        title: `🚶 Les Allées de ${market.name}`,
                        subtitle: `Que recherchez-vous aujourd'hui au marché ?`,
                        style: 'pills',
                        columns: 6,
                    }),
                });

                const marketVendorsSection = new PageSection({
                    id: 'market-vendors' as any,
                    type: 'LOCAL_VENDORS',
                    title: `🏪 Les Boutiques de ${market.name}`,
                    description: `Commerçants et artisans installés au marché ${market.name}`,
                    layout: 'carousel',
                    order: 30,
                    isActive: true,
                    dataJson: JSON.stringify({
                        title: `🏪 Les Boutiques de ${market.name}`,
                        subtitle: `Achetez directement auprès des vendeurs résidents vérifiés`,
                        layoutStyle: 'carousel',
                        take: 12,
                        marketId: String(market.id),
                        marketName: market.name,
                        locationSource: 'FIXED_MARKET',
                    }),
                });

                const marketLiveProductsSection = new PageSection({
                    id: 'market-live-products' as any,
                    type: 'LOCAL_PRODUCTS',
                    title: `🛍️ En ce moment à ${market.name}`,
                    description: `Articles disponibles chez les vendeurs de ${market.name}`,
                    layout: 'grid',
                    order: 40,
                    isActive: true,
                    dataJson: JSON.stringify({
                        title: `🛍️ En ce moment à ${market.name}`,
                        subtitle: `Produits disponibles immédiatement avec livraison express`,
                        experienceStrategy: 'LOCAL_DISCOVERY',
                        selectionMode: 'AUTOMATIC',
                        layout: 'grid-4',
                        limit: 8,
                        marketId: String(market.id),
                        marketName: market.name,
                        locationSource: 'FIXED_MARKET',
                    }),
                });

                const marketTabbedSection = new PageSection({
                    id: 'market-trending' as any,
                    type: 'TABBED_PRODUCT_GRID',
                    title: `🔥 Ça bouge à ${market.name}`,
                    description: `Sélections populaires et nouveautés du marché`,
                    layout: 'tabs',
                    order: 50,
                    isActive: true,
                    dataJson: JSON.stringify({
                        title: `🔥 Ça bouge à ${market.name}`,
                        subtitle: `Les meilleures affaires et nouveautés de ${market.name}`,
                        marketId: String(market.id),
                        marketName: market.name,
                        tabs: [
                            { id: 'trending', label: 'Populaires', strategy: 'TRENDING' },
                            { id: 'latest', label: 'Nouveautés', strategy: 'LATEST' },
                            { id: 'promos', label: 'Bonnes Affaires', strategy: 'FLASH_SALE' },
                        ],
                        limit: 8,
                        columns: 4,
                    }),
                });

                const marketCatalogSection = new PageSection({
                    id: 'market-catalog' as any,
                    type: 'LOCAL_CASCADE_ENGINE',
                    title: `🛍️ Tout le Marché de ${market.name}`,
                    description: `Grand catalogue complet avec filtres`,
                    layout: 'full',
                    order: 60,
                    isActive: true,
                    dataJson: JSON.stringify({
                        title: `🛍️ Tout le Marché de ${market.name}`,
                        subtitle: `Filtrez par catégorie, prix et boutiques de ${market.name}`,
                        marketId: String(market.id),
                        marketName: market.name,
                        showFilters: true,
                        pageSize: 24,
                    }),
                });

                finalSections = [
                    ...layoutSections.filter(s => ['THEME_SETTINGS', 'HEADER_CONF', 'TOP_BAR'].includes(s.type)),
                    marketInfoSection,
                    marketCategoriesSection,
                    marketVendorsSection,
                    marketLiveProductsSection,
                    marketTabbedSection,
                    marketCatalogSection,
                    ...layoutSections.filter(s => s.type === 'FOOTER_CONF'),
                ];
            }

            finalSections.forEach((s, idx) => {
                s.order = idx + 1;
            });

            const dynamicPage = new Page({
                id: `market-page-${market.id}` as any,
                slug: market.slug,
                title: market.name,
                type: 'MARKET',
                isActive: true,
                metaTitle: `${market.name} | Marché Ahizan`,
                metaDescription: market.description,
                sections: finalSections,
            });

            return dynamicPage;
        }

        // If not found in Market, check if it matches a Neighborhood slug
        const geoRepo = this.connection.getRepository(ctx, GeoZone);
        const neighborhoods = await geoRepo.find({
            where: { type: 'NEIGHBORHOOD' as any },
            relations: ['parent'],
        });

        const slugify = (text: string) => text.toLowerCase()
            .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '');

        const geo = neighborhoods.find((n: GeoZone) => slugify(n.name) === slug);

        if (geo) {
            // Find home page to copy theme/layout settings if needed
            const homePage = await this.connection.getRepository(ctx, Page).findOne({
                where: { slug: 'home' },
                relations: ['sections'],
                cache: false,
            });

            const layoutSections = homePage
                ? homePage.sections.filter(s => ['THEME_SETTINGS', 'HEADER_CONF', 'TOP_BAR', 'FOOTER_CONF'].includes(s.type))
                : [];

            const geoSlug = slugify(geo.name);

            // Check if there is a customized page template for "neighborhood" slug
            const templatePage = await this.connection.getRepository(ctx, Page).findOne({
                where: { slug: 'neighborhood' },
                relations: ['sections'],
                cache: false,
            });

            let finalSections: PageSection[] = [];

            if (templatePage && templatePage.sections?.length > 0) {
                // Use template page layout, clone and customize sections
                finalSections = templatePage.sections.map(section => {
                    const s = new PageSection({
                        id: `neighborhood-section-${section.id}` as any,
                        type: section.type,
                        title: section.title,
                        description: section.description,
                        layout: section.layout,
                        order: section.order,
                        isActive: section.isActive,
                        dataJson: section.dataJson
                    });

                    if (s.dataJson) {
                        try {
                            let data = JSON.parse(s.dataJson);

                            const replacePlaceholders = (txt: string) => {
                                return txt
                                    .replace(/\{\{neighborhood\.name\}\}/g, geo.name || '')
                                    .replace(/\{\{neighborhood\.slug\}\}/g, geoSlug || '')
                                    .replace(/\{\{neighborhood\.image\}\}/g, this.getAssetUrl(geo.image))
                                    .replace(/\{\{neighborhood\.icon\}\}/g, this.getAssetUrl(geo.icon))
                                    .replace(/\{\{neighborhood\.latitude\}\}/g, geo.centerLatitude ? String(geo.centerLatitude) : '')
                                    .replace(/\{\{neighborhood\.longitude\}\}/g, geo.centerLongitude ? String(geo.centerLongitude) : '')
                                    .replace(/\{\{neighborhood\.radius\}\}/g, geo.radiusMeters ? String(geo.radiusMeters) : '')
                                    .replace(/\{\{neighborhood\.parent\.name\}\}/g, geo.parent ? geo.parent.name : '')
                                    .replace(/\{\{neighborhood\.map\}\}/g, '<div id="ahizan-custom-map" class="ahizan-interactive-map" style="width:100%; height:450px; min-height:300px; border-radius:16px; border:1px solid #cbd5e1; z-index:10;"></div>');
                            };

                            data = this.replacePlaceholdersInObject(data, replacePlaceholders);

                            // Inject dynamic neighborhood info based on component type
                            if (s.type === 'HERO') {
                                data.title = `Quartier ${geo.name}`;
                                data.subtitle = `Découvrez les commerces, artisans et produits certifiés au sein du quartier ${geo.name}.`;
                                data.backgroundImage = this.getAssetUrl(geo.image) || data.backgroundImage || '';
                            } else if (s.type === 'NEIGHBORHOOD_INFO') {
                                data = {
                                    id: geo.id,
                                    name: geo.name,
                                    slug: geoSlug,
                                    type: geo.type,
                                    image: this.getAssetUrl(geo.image),
                                    icon: this.getAssetUrl(geo.icon),
                                    latitude: geo.centerLatitude,
                                    longitude: geo.centerLongitude,
                                    radius: geo.radiusMeters,
                                    parent: geo.parent ? { id: geo.parent.id, name: geo.parent.name, type: geo.parent.type } : null,
                                };
                            } else if (s.type === 'NEIGHBORHOOD_CODE') {
                                data.id = geo.id;
                                data.name = geo.name;
                                data.latitude = geo.centerLatitude;
                                data.longitude = geo.centerLongitude;
                                data.radius = geo.radiusMeters;
                                data.type = 'NEIGHBORHOOD';
                            } else if (s.type === 'LOCAL_PRODUCTS') {
                                data.locationId = geo.id;
                                data.locationName = geo.name;
                            } else if (s.type === 'PRODUCT_GRID') {
                                data.locationId = geo.id;
                                data.title = data.title || `Sélection du Quartier`;
                                data.subtitle = data.subtitle || `Les derniers articles ajoutés par les vendeurs du quartier ${geo.name}`;
                            }

                            s.dataJson = JSON.stringify(data);
                        } catch (e) {
                            Logger.error(`${`Failed to parse/process template section dataJson for neighborhood ${geo.name}, section ${section.id}:`} ${e instanceof Error ? e.message : String(e)}`, 'CMSService', e instanceof Error ? e.stack : undefined);
                        }
                    }
                    return s;
                });
            } else {
                // Fallback to hardcoded generation
                const neighborhoodHeroSection = new PageSection({
                    id: 'neighborhood-hero' as any,
                    type: 'HERO',
                    title: geo.name,
                    description: `Bienvenue dans le quartier ${geo.name}. Retrouvez l'ensemble des boutiques de ce quartier et achetez en direct.`,
                    layout: 'split',
                    order: 10,
                    isActive: true,
                    dataJson: JSON.stringify({
                        title: `Quartier ${geo.name}`,
                        subtitle: `Découvrez les commerces, artisans et produits certifiés au sein du quartier ${geo.name}.`,
                        backgroundImage: this.getAssetUrl(geo.image) || '',
                        ctaText: 'Explorer les boutiques',
                        ctaLink: '#boutiques',
                    }),
                });

                const neighborhoodInfoSection = new PageSection({
                    id: 'neighborhood-info' as any,
                    type: 'NEIGHBORHOOD_INFO',
                    title: geo.name,
                    description: '',
                    layout: 'default',
                    order: 15,
                    isActive: true,
                    dataJson: JSON.stringify({
                        id: geo.id,
                        name: geo.name,
                        slug: geoSlug,
                        type: geo.type,
                        image: this.getAssetUrl(geo.image),
                        icon: this.getAssetUrl(geo.icon),
                        parent: geo.parent ? { id: geo.parent.id, name: geo.parent.name, type: geo.parent.type } : null,
                    }),
                });

                const neighborhoodProductsGridSection = new PageSection({
                    id: 'neighborhood-products' as any,
                    type: 'PRODUCT_GRID',
                    title: `Produits de ${geo.name}`,
                    description: `Sélection de produits vendus par les commerçants du quartier ${geo.name}.`,
                    layout: 'grid',
                    order: 20,
                    isActive: true,
                    dataJson: JSON.stringify({
                        title: `Sélection du Quartier`,
                        subtitle: `Les derniers articles ajoutés par les vendeurs du quartier ${geo.name}`,
                        filterType: 'LATEST',
                        take: 12,
                        columns: 4,
                    }),
                });

                finalSections = [
                    ...layoutSections.filter(s => ['THEME_SETTINGS', 'HEADER_CONF', 'TOP_BAR'].includes(s.type)),
                    neighborhoodHeroSection,
                    neighborhoodInfoSection,
                    neighborhoodProductsGridSection,
                    ...layoutSections.filter(s => s.type === 'FOOTER_CONF'),
                ];
            }

            finalSections.forEach((s, idx) => {
                s.order = idx + 1;
            });

            const dynamicPage = new Page({
                id: `neighborhood-page-${geo.id}` as any,
                slug: geoSlug,
                title: geo.name,
                type: 'NEIGHBORHOOD',
                isActive: true,
                metaTitle: `${geo.name} | Quartier Ahizan`,
                metaDescription: `Retrouvez l'ensemble des boutiques du quartier ${geo.name} sur Ahizan.`,
                sections: finalSections,
            });

            return dynamicPage;
        }

        return null;
    }

    // --- Seasons ---
    async getActiveSeason(ctx: RequestContext): Promise<SiteSeason | null> {
        const now = new Date();
        return this.connection.getRepository(ctx, SiteSeason)
            .createQueryBuilder('season')
            .leftJoinAndSelect('season.preset', 'preset')
            .where('season.isActive = :isActive', { isActive: true })
            .andWhere('(season.startDate IS NULL OR season.startDate <= :now)', { now })
            .andWhere('(season.endDate IS NULL OR season.endDate >= :now)', { now })
            .orderBy('season.updatedAt', 'DESC')
            .getOne();
    }

    async findAllSeasons(ctx: RequestContext): Promise<SiteSeason[]> {
        return this.connection.getRepository(ctx, SiteSeason).find({
            relations: ['preset'],
            order: { createdAt: 'DESC' }
        });
    }

    async createSeason(ctx: RequestContext, input: any): Promise<SiteSeason> {
        let preset = null;
        if (input.presetId) {
            preset = await this.connection.getEntityOrThrow(ctx, PagePreset, input.presetId);
        }
        const season = new SiteSeason({ ...input, preset });
        return this.connection.getRepository(ctx, SiteSeason).save(season);
    }

    async updateSeason(ctx: RequestContext, input: any): Promise<SiteSeason> {
        const season = await this.connection.getEntityOrThrow(ctx, SiteSeason, input.id);
        if (input.presetId !== undefined) {
            if (input.presetId) {
                season.preset = await this.connection.getEntityOrThrow(ctx, PagePreset, input.presetId);
            } else {
                season.preset = null as any;
            }
        }
        Object.assign(season, input);
        return this.connection.getRepository(ctx, SiteSeason).save(season);
    }

    async deleteSeason(ctx: RequestContext, id: ID): Promise<DeletionResponse> {
        const season = await this.connection.getEntityOrThrow(ctx, SiteSeason, id);
        await this.connection.getRepository(ctx, SiteSeason).remove(season);
        return { result: DeletionResult.DELETED };
    }

    async createPage(ctx: RequestContext, input: any): Promise<Page> {
        const page = new Page(input);
        const savedPage = await this.connection.getRepository(ctx, Page).save(page);

        if (savedPage.slug === 'flash_deals') {
            await this.seedFlashDealsSections(ctx, savedPage);
        } else if (savedPage.slug === 'local_discovery') {
            await this.seedLocalDiscoverySections(ctx, savedPage);
        } else if (savedPage.slug === 'market') {
            await this.seedMarketSections(ctx, savedPage);
        }

        return this.findOne(ctx, savedPage.id) as Promise<Page>;
    }

    async seedFlashDealsSections(ctx: RequestContext, page: Page) {
        const sectionsRepo = this.connection.getRepository(ctx, PageSection);
        const existingCount = await sectionsRepo.count({ where: { page: { id: page.id } } });
        if (existingCount > 0) return;

        const s1 = new PageSection({
            page,
            type: 'FLASH_HERO_BANNER',
            title: 'En-tête Ventes Flash',
            description: 'Bannière principale et compte à rebours',
            order: 0,
            isActive: true,
            dataJson: JSON.stringify({
                title: 'Les Meilleures Remises Du Moment',
                subtitle: 'Découvrez toutes les offres promotionnelles à durée et stock limités proposées par nos boutiques au Bénin.',
                badgeText: '⚡ Ventes Flash Quotidiennes',
                icon: '⚡',
                showCountdown: false,
                isUnlimited: true,
                countdownEnd: '',
                bgColor: '#0f172a',
                textColor: '#ffffff',
                badgeBgColor: '#e11d48',
                showBeninGuarantees: true,
            })
        });

        const s2 = new PageSection({
            page,
            type: 'FLASH_DEALS_SEARCH_HUB',
            title: 'Recherche & Filtres Flash',
            description: 'Barre de recherche et filtres de remises',
            order: 1,
            isActive: true,
            dataJson: JSON.stringify({
                showSearch: true,
                showDiscountFilters: true,
                showPriceFilter: true,
                showSort: true,
                enableCatalogFallback: true,
            })
        });

        const s3 = new PageSection({
            page,
            type: 'FLASH_DEALS_GRID',
            title: 'Grille des Produits Flash',
            description: 'Affichage des produits en promotion',
            order: 2,
            isActive: true,
            dataJson: JSON.stringify({
                columns: 4,
                take: 24,
                cardStyle: 'standard',
                showVendor: true,
                showMarket: true,
            })
        });

        await sectionsRepo.save([s1, s2, s3]);
    }

    async seedLocalDiscoverySections(ctx: RequestContext, page: Page) {
        const sectionsRepo = this.connection.getRepository(ctx, PageSection);
        const existingCount = await sectionsRepo.count({ where: { page: { id: page.id } } });
        if (existingCount > 0) return;

        const s1 = new PageSection({
            page,
            type: 'LOCAL_HERO_BANNER',
            title: 'En-tête Découverte Locale',
            description: 'Bannière et sélecteur de localisation rapide',
            order: 0,
            isActive: true,
            dataJson: JSON.stringify({
                title: 'Découvrez Vos Commerces & Marchés',
                subtitle: 'Retrouvez les produits, marchés physiques et boutiques vérifiées les plus proches de chez vous au Bénin avec livraison express.',
                badgeText: '📍 Découverte Locale & Proximité',
                icon: '📍',
                showQuickLocationSelector: true,
                showGpsDetectionButton: true,
                bgColor: '#0f172a',
                textColor: '#ffffff',
                badgeBgColor: '#059669',
            })
        });

        const s2 = new PageSection({
            page,
            type: 'LOCAL_DISCOVERY_TABS',
            title: 'Onglets de Découverte',
            description: '4 onglets (Produits / Marchés / Quartiers / Boutiques)',
            order: 1,
            isActive: true,
            dataJson: JSON.stringify({
                defaultTab: 'products',
                showProductsTab: true,
                showMarketsTab: true,
                showNeighborhoodsTab: true,
                showVendorsTab: true,
            })
        });

        const s3 = new PageSection({
            page,
            type: 'LOCAL_CASCADE_ENGINE',
            title: 'Moteur de Cascade de Proximité',
            description: 'Filtrage par zones kilométriques (Zone A, B, C)',
            order: 2,
            isActive: true,
            dataJson: JSON.stringify({
                title: 'Sélection de Produits par Proximité',
                zoneARadiusKm: 3,
                zoneBRadiusKm: 10,
                zoneALabel: 'À proximité immédiate (< 3 km)',
                zoneBLabel: 'Dans votre commune / ville (< 10 km)',
                zoneCLabel: 'Disponibles au Bénin avec livraison',
                boostCertified: true,
                maxPerZone: 16,
                showZoneBadges: true,
                showSlaInfo: true,
            })
        });

        const s4 = new PageSection({
            page,
            type: 'LOCAL_MARKETS_SECTION',
            title: 'Marchés Populaires du Bénin',
            description: 'Dantokpa, Ganhi, Ouando, Missèbo...',
            order: 3,
            isActive: true,
            dataJson: JSON.stringify({
                title: 'Marchés Populaires du Bénin',
                subtitle: 'Explorez les grands pôles commerciaux et leurs commerçants.',
                layout: 'grid',
                take: 12,
                showDistance: true,
                showProductsCount: true,
            })
        });

        const s5 = new PageSection({
            page,
            type: 'LOCAL_NEIGHBORHOODS_SECTION',
            title: 'Quartiers & Villes du Bénin',
            description: 'Cotonou, Calavi, Porto-Novo, Parakou...',
            order: 4,
            isActive: true,
            dataJson: JSON.stringify({
                title: 'Quartiers & Villes du Bénin',
                subtitle: 'Sélectionnez votre quartier pour afficher les offres de proximité.',
                layout: 'grid',
                take: 12,
            })
        });

        const s6 = new PageSection({
            page,
            type: 'LOCAL_VENDORS_SECTION',
            title: 'Boutiques et Marchands Certifiés',
            description: 'Boutiques de confiance et contact direct',
            order: 5,
            isActive: true,
            dataJson: JSON.stringify({
                title: 'Boutiques et Marchands Certifiés',
                subtitle: 'Commandez en direct auprès de boutiques de confiance au Bénin.',
                layout: 'grid',
                take: 12,
                showMarketBadge: true,
                showWhatsappDirect: true,
            })
        });

        await sectionsRepo.save([s1, s2, s3, s4, s5, s6]);
    }

    async seedMarketSections(ctx: RequestContext, page: Page) {
        const sectionsRepo = this.connection.getRepository(ctx, PageSection);
        const existingCount = await sectionsRepo.count({ where: { page: { id: page.id } } });
        if (existingCount > 0) return;

        const s1 = new PageSection({
            page,
            type: 'MARKET_INFO',
            title: '🌴 {{market.name}}',
            description: 'Identité et ambiance officielle du marché',
            order: 0,
            isActive: true,
            dataJson: JSON.stringify({
                name: '{{market.name}}',
                slug: '{{market.slug}}',
                description: '{{market.description}}',
                image: '{{market.image}}',
                icon: '{{market.icon}}',
                latitude: '{{market.latitude}}',
                longitude: '{{market.longitude}}',
                radius: '{{market.radius}}',
                showProducts: false,
            })
        });

        const s2 = new PageSection({
            page,
            type: 'CATEGORIES',
            title: '🚶 Les Allées de {{market.name}}',
            description: 'Explorez les rayons et univers du marché',
            order: 1,
            isActive: true,
            dataJson: JSON.stringify({
                title: '🚶 Les Allées de {{market.name}}',
                subtitle: 'Que recherchez-vous aujourd\'hui dans le marché ?',
                style: 'pills',
                columns: 6,
            })
        });

        const s3 = new PageSection({
            page,
            type: 'LOCAL_VENDORS',
            title: '🏪 Les Boutiques de {{market.name}}',
            description: 'Commerçants et artisans installés au marché {{market.name}}',
            order: 2,
            isActive: true,
            dataJson: JSON.stringify({
                title: '🏪 Les Boutiques de {{market.name}}',
                subtitle: 'Achetez directement auprès des vendeurs résidents vérifiés',
                layoutStyle: 'carousel',
                take: 12,
                locationSource: 'FIXED_MARKET',
            })
        });

        const s4 = new PageSection({
            page,
            type: 'LOCAL_PRODUCTS',
            title: '🛍️ En ce moment à {{market.name}}',
            description: 'Articles disponibles chez les vendeurs de ce marché',
            order: 3,
            isActive: true,
            dataJson: JSON.stringify({
                title: '🛍️ En ce moment à {{market.name}}',
                subtitle: 'Produits disponibles immédiatement avec livraison express',
                experienceStrategy: 'LOCAL_DISCOVERY',
                selectionMode: 'AUTOMATIC',
                layout: 'grid-4',
                limit: 8,
                locationSource: 'FIXED_MARKET',
            })
        });

        const s5 = new PageSection({
            page,
            type: 'TABBED_PRODUCT_GRID',
            title: '🔥 Ça bouge à {{market.name}}',
            description: 'Nouveautés, meilleures ventes et promos du marché',
            order: 4,
            isActive: true,
            dataJson: JSON.stringify({
                title: '🔥 Ça bouge à {{market.name}}',
                subtitle: 'Les meilleures affaires et nouveautés de {{market.name}}',
                tabs: [
                    { id: 'trending', label: 'Populaires', filterType: 'TRENDING' },
                    { id: 'latest', label: 'Nouveautés', filterType: 'LATEST' },
                    { id: 'promos', label: 'Bonnes Affaires', filterType: 'FLASH_DEALS' },
                ],
                limit: 8,
                columns: 4,
            })
        });

        const s6 = new PageSection({
            page,
            type: 'LOCAL_CASCADE_ENGINE',
            title: '🛍️ Tout le Marché de {{market.name}}',
            description: 'Grand catalogue complet avec filtres',
            order: 5,
            isActive: true,
            dataJson: JSON.stringify({
                title: '🛍️ Tout le Marché de {{market.name}}',
                subtitle: 'Filtrez par catégorie, prix et boutiques de {{market.name}}',
                showFilters: true,
                pageSize: 24,
            })
        });

        await sectionsRepo.save([s1, s2, s3, s4, s5, s6]);
    }

    async updatePage(ctx: RequestContext, input: any): Promise<Page> {
        const page = await this.connection.getEntityOrThrow(ctx, Page, input.id);
        const updatedPage = Object.assign(page, input);
        return this.connection.getRepository(ctx, Page).save(updatedPage);
    }

    async deletePage(ctx: RequestContext, id: ID): Promise<DeletionResponse> {
        const page = await this.connection.getEntityOrThrow(ctx, Page, id);
        if (['home', 'category', 'product', 'market', 'neighborhood', 'flash_deals', 'local_discovery'].includes(page.slug)) {
            throw new Error(`Impossible de supprimer la page système par défaut "${page.slug}"`);
        }
        await this.connection.getRepository(ctx, Page).remove(page);
        return {
            result: DeletionResult.DELETED,
        };
    }

    async ensureHomePage(ctx: RequestContext) {
        Logger.info('[CMSService] Checking for "home" page...', 'CMSService');
        let homepage = await this.connection.getRepository(ctx, Page).findOne({
            where: { slug: 'home' },
            relations: ['sections']
        });

        if (!homepage) {
            Logger.info('[CMSService] No "home" page found. Creating default with sections...', 'CMSService');
            try {
                homepage = await this.createPage(ctx, {
                    slug: 'home',
                    title: 'Boutique AHIZAN - Accueil',
                    type: 'HOME',
                    isActive: true
                });
            } catch (err: any) {
                Logger.error(`${'[CMSService] Failed to create default "home" page:'} ${err.message instanceof Error ? err.message.message : String(err.message)}`, 'CMSService', err.message instanceof Error ? err.message.stack : undefined);
                return;
            }
        }

        // Provision Parallel Worlds first if no presets exist
        const presetsCount = await this.connection.getRepository(ctx, PagePreset).count();
        if (presetsCount === 0) {
            Logger.info('[CMSService] No habillages found. Creating parallel worlds...', 'CMSService');
            await this.createParallelWorldHabillages(ctx, homepage.id);
        }

        // Mandatory sections for the storefront layout to work correctly
        const mandatoryTypes = ['THEME_SETTINGS', 'HEADER_CONF', 'TOP_BAR', 'FOOTER_CONF'];
        const existingTypes = (homepage.sections || []).map(s => s.type);
        const missingMandatory = mandatoryTypes.some(type => !existingTypes.includes(type));

        if (homepage && (!homepage.sections || homepage.sections.length === 0 || missingMandatory)) {
            Logger.info(`[CMSService] Home page needs initialization. Attempting default habillage publication...`, 'CMSService');
            const defaultPreset = await this.connection.getRepository(ctx, PagePreset).findOne({
                where: { isDefault: true }
            });
            if (defaultPreset) {
                await this.publishHabillage(ctx, defaultPreset.id, homepage.id);
            } else {
                await this.migrateLegacyData(ctx, homepage.id);
            }
        } else {
            Logger.info('[CMSService] "home" page already exists and is fully populated.', 'CMSService');
        }

        // Also ensure flash_deals and local_discovery pages exist with default sections
        try {
            const pageRepo = this.connection.getRepository(ctx, Page);
            let flashPage = await pageRepo.findOne({ where: { slug: 'flash_deals' }, relations: ['sections'] });
            if (!flashPage) {
                flashPage = await pageRepo.save(new Page({
                    slug: 'flash_deals',
                    title: '⚡ Ventes Flash',
                    type: 'CUSTOM' as any,
                    isActive: true,
                }));
                await this.seedFlashDealsSections(ctx, flashPage);
            } else if (!flashPage.sections || flashPage.sections.length === 0) {
                await this.seedFlashDealsSections(ctx, flashPage);
            }

            let localPage = await pageRepo.findOne({ where: { slug: 'local_discovery' }, relations: ['sections'] });
            if (!localPage) {
                localPage = await pageRepo.save(new Page({
                    slug: 'local_discovery',
                    title: '📍 Découverte Locale',
                    type: 'CUSTOM' as any,
                    isActive: true,
                }));
                await this.seedLocalDiscoverySections(ctx, localPage);
            } else if (!localPage.sections || localPage.sections.length === 0) {
                await this.seedLocalDiscoverySections(ctx, localPage);
            }
        } catch (e: any) {
            Logger.warn(`${'[CMSService] ensureSystemPages warning:'} ${e.message}`, 'CMSService');
        }
    }

    async createParallelWorldHabillages(ctx: RequestContext, homePageId: ID) {
        // Base sections from home page to guarantee functional layout
        const homePage = await this.findOne(ctx, homePageId);
        const baseSections = (homePage?.sections || []).map(s => ({
            type: s.type,
            title: s.title,
            description: s.description,
            layout: s.layout,
            order: s.order,
            isActive: s.isActive,
            pageSlug: 'home',
            dataJson: s.dataJson,
        }));

        // 1. Thème Sombre (Dark Mode)
        const darkSections = baseSections.map(s => {
            if (s.type === 'THEME_SETTINGS') {
                return { ...s, dataJson: JSON.stringify({
                    primaryColor: '#ffffff',
                    secondaryColor: '#f59e0b',
                    backgroundColor: '#0f172a', // Dark background
                    textColor: '#f8fafc',
                    surfaceColor: '#1e293b',
                    borderColor: '#334155',
                    fontFamily: 'Inter, sans-serif',
                    backgroundType: 'color'
                })};
            }
            if (s.type === 'HEADER_CONF') {
                const hData = JSON.parse(s.dataJson || '{}');
                return { ...s, dataJson: JSON.stringify({ ...hData, headerBgColor: '#0f172a', headerTextColor: '#ffffff' })};
            }
            return s;
        });

        await this.createPreset(ctx, {
            name: "Thème Sombre",
            description: "Un univers parallèle avec un design élégant et sombre.",
            sectionsJson: JSON.stringify(darkSections),
            isBuiltIn: true,
            isDraft: false,
            status: 'published'
        });

        // 2. Thème Moderne (Vibrant)
        const modernSections = baseSections.map(s => {
            if (s.type === 'THEME_SETTINGS') {
                return { ...s, dataJson: JSON.stringify({
                    primaryColor: '#e31837', // Vibrant Red
                    secondaryColor: '#2563eb', // Blue accent
                    backgroundColor: '#ffffff',
                    textColor: '#111827',
                    surfaceColor: '#f3f4f6',
                    fontFamily: 'Outfit, sans-serif', // Modern font
                    borderRadius: '16px', // Extra rounded
                    cardRadius: '24px'
                })};
            }
            if (s.type === 'HEADER_CONF') {
                const hData = JSON.parse(s.dataJson || '{}');
                return { ...s, dataJson: JSON.stringify({ ...hData, headerBgColor: '#ffffff', headerTextColor: '#111827', headerShadow: true })};
            }
            return s;
        });

        await this.createPreset(ctx, {
            name: "Thème Moderne",
            description: "Un univers parallèle vibrant, arrondi et moderne.",
            sectionsJson: JSON.stringify(modernSections),
            isBuiltIn: true,
            isDraft: false,
            status: 'published'
        });

        // 3. Habillage1 (Default Habillage)
        let habillage1Sections = [];
        try {
            const defaultHabillagePath = path.join(process.cwd(), 'static', 'default-habillage.json');
            const data = await fs.readFile(defaultHabillagePath, 'utf-8');
            habillage1Sections = JSON.parse(data);
        } catch (e) {
            Logger.error(`${'[CMSService] Failed to read default-habillage.json, using fallback baseSections:'} ${e instanceof Error ? e.message : String(e)}`, 'CMSService', e instanceof Error ? e.stack : undefined);
            habillage1Sections = baseSections;
        }

        const preset = await this.createPreset(ctx, {
            name: "Habillage1",
            description: "Habillage par défaut d'Ahizan.",
            sectionsJson: JSON.stringify(habillage1Sections),
            isBuiltIn: false,
            isDraft: false,
            status: 'published'
        });

        preset.isDefault = true;
        await this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async migrateLegacyData(ctx: RequestContext, pageId: ID) {
        // Paths from BannerService
        const staticPath = path.join(process.cwd(), 'static');
        const paths = {
            banner: path.join(staticPath, 'banner-config.json'),
            hero: path.join(staticPath, 'hero-config.json'),
            promo: path.join(staticPath, 'promo-config.json'),
            flash: path.join(staticPath, 'flash-versions.json'),
            general: path.join(staticPath, 'general-config.json')
        };

        const readJson = async (p: string) => {
            try { return JSON.parse(await fs.readFile(p, 'utf-8')); } catch { return null; }
        };

        const [banner, hero, promo, flash, general] = await Promise.all([
            readJson(paths.banner), readJson(paths.hero), readJson(paths.promo),
            readJson(paths.flash), readJson(paths.general)
        ]);

        await this.clearPageSections(ctx, pageId);
        let order = 0;

        // 1. THEME & GENERAL
        if (general) {
            await this.createSection(ctx, {
                pageId, type: 'THEME_SETTINGS', title: '🎨 Thème & Couleurs', order: order++, isActive: true,
                dataJson: JSON.stringify({
                    primaryColor: '#0f172a',
                    backgroundColor: general.background?.value || '#ffffff',
                    backgroundType: general.background?.type || 'color'
                })
            });
        }

        // 2. HEADER
        await this.createSection(ctx, {
            pageId, type: 'HEADER_CONF', title: 'Header & Navigation', order: order++, isActive: true,
            dataJson: JSON.stringify({
                siteName: 'AHIZAN',
                logoUrl: general?.logoUrl || '',
                sticky: true,
                menuItems: [{ label: 'Accueil', link: '/' }, { label: 'Boutique', link: '/search' }]
            })
        });

        // 3. TOP BAR (from banner-config)
        if (banner) {
            await this.createSection(ctx, {
                pageId, type: 'TOP_BAR', title: 'Flash Info', order: order++, isActive: banner.isActive,
                dataJson: JSON.stringify({
                    text: banner.mainText || banner.topText,
                    backgroundColor: '#e31837',
                    textColor: 'white'
                })
            });
        }

        // 4. HERO
        if (hero) {
            const template = hero.selectedTemplate || 'classic';
            const config = hero[template] || {};
            await this.createSection(ctx, {
                pageId, type: 'HERO', title: '🚀 Section Héro', order: order++, isActive: true,
                dataJson: JSON.stringify({
                    title: config.title || config.mainTitle,
                    subtitle: config.subtitle || config.mainSubtitle,
                    ctaText: config.buttonText || config.mainButtonText,
                    ctaLink: config.buttonLink || config.mainButtonLink,
                    backgroundImage: config.bgUrl,
                    height: "md"
                })
            });
        }

        // 5. FLASH DEALS
        if (Array.isArray(flash)) {
            for (const f of flash.filter(v => v.isActive)) {
                await this.createSection(ctx, {
                    pageId, type: 'FLASH_DEALS', title: `🔥 ${f.name || 'Vente Flash'}`, order: order++, isActive: true,
                    dataJson: JSON.stringify(f)
                });
            }
        }

        // 6. PROMO (QuickLinks)
        if (promo) {
            if (promo.showQuickLinks) {
                await this.createSection(ctx, {
                    pageId, type: 'CATEGORIES', title: '� Nos Catégories', order: order++, isActive: true,
                    dataJson: JSON.stringify({ title: "Nos Catégories", layout: "grid" })
                });
            }
        }

        // 7. FOOTER
        await this.createSection(ctx, {
            pageId, type: 'FOOTER_CONF', title: '🗺️ Pied de page', order: order++, isActive: true,
            dataJson: JSON.stringify({
                about: "AHIZAN marketplace.",
                copyrightText: "© 2026 AHIZAN. Tous droits réservés."
            })
        });

        Logger.info(`[CMSService] Legacy migration completed for page ${pageId}. Created ${order} sections.`, 'CMSService');
    }

    async clearPageSections(ctx: RequestContext, pageId: ID) {
        const repository = await this.connection.getRepository(ctx, PageSection);
        const sections = await repository.find({ where: { page: { id: pageId } } });
        if (sections.length > 0) {
            await repository.remove(sections);
        }
    }

    async initializeHomePage(ctx: RequestContext, pageId: ID) {
        // Clear existing sections first to avoid duplicates when resetting
        await this.clearPageSections(ctx, pageId);

        // --- GLOBAL CONFIGS (Invisible in front but stored in CMS) ---

        // 0. THEME SETTINGS (Colors, Fonts)
        await this.createSection(ctx, {
            pageId,
            type: 'THEME_SETTINGS',
            title: '🎨 Thème & Couleurs',
            order: 0,
            isActive: true,
            dataJson: JSON.stringify({
                primaryColor: '#0f172a',
                secondaryColor: '#f59e0b',
                backgroundColor: '#ffffff',
                fontFamily: 'Inter, sans-serif',
                borderRadius: '8px',
                layoutMode: 'boxed',
                backgroundType: 'color',
                backgroundImageUrl: '',
                backgroundVideoUrl: ''
            })
        });

        // 2. Header Configuration
        await this.createSection(ctx, {
            pageId,
            type: 'HEADER_CONF',
            title: 'Header & Navigation',
            order: 2,
            isActive: true,
            dataJson: JSON.stringify({
                siteName: 'AHIZAN',
                logoUrl: '',
                sticky: true,
                layoutType: 'standard',
                columnCount: 1,
                columnsData: [],
                menuItems: [
                    { label: 'Accueil', link: '/' },
                    { label: 'Boutique', link: '/search' },
                    { label: 'Vendeurs', link: '/vendors' }
                ],
                showSearch: true,
                searchPlaceholder: 'Rechercher un produit, une marque ou une catégorie',
                showVendorLink: true,
                vendorLinkText: 'Vendez sur AHIZAN',
                vendorLinkUrl: '/register',
                helpLinks: [{ label: 'Aide', link: '/help' }]
            })
        });

        // --- VISUAL SECTIONS ---

        // 3. Hero Section
        await this.createSection(ctx, {
            pageId,
            type: 'HERO',
            title: '🚀 Section Héro',
            order: 3,
            isActive: true,
            dataJson: JSON.stringify({
                title: "Découvrez l'Afrique Autrement",
                subtitle: "La première plateforme de commerce électronique panafricaine dédiée aux produits authentiques.",
                ctaText: "Acheter Maintenant",
                ctaLink: "/search",
                backgroundImage: "https://images.unsplash.com/photo-1523381210434-271e8be1f52b",
                textAlign: "center",
                overlayColor: "rgba(15, 23, 42, 0.5)",
                height: "md"
            })
        });

        
        // 5. Featured Products
        await this.createSection(ctx, {
            pageId,
            type: 'PRODUCT_GRID',
            title: '✨ Meilleures Ventes',
            order: 5,
            isActive: true,
            dataJson: JSON.stringify({
                filterType: "BEST_SELLERS",
                take: 8,
                layout: "carousel"
            })
        });

        // 6. Blog Posts
        await this.createSection(ctx, {
            pageId,
            type: 'BLOG_POSTS',
            title: '📖 Nos Publications',
            order: 6,
            isActive: true,
            dataJson: JSON.stringify({
                title: "Dernières Actualités",
                description: "Conseils, tendances et coulisses d'AHIZAN.",
                count: 3,
                layout: "grid"
            })
        });

        // 7. Footer
        await this.createSection(ctx, {
            pageId,
            type: 'FOOTER_CONF',
            title: '🗺️ Pied de page',
            order: 7,
            isActive: true,
            dataJson: JSON.stringify({
                about: "AHIZAN est votre marketplace de confiance pour le shopping en ligne au Bénin.",
                facebook: "https://facebook.com/ahizan",
                whatsapp: "+22900000000",
                showNewsletter: true,
                newsletterTitle: "NOUVEAU SUR AHIZAN ?",
                newsletterSubtitle: "Inscrivez-vous pour recevoir nos offres exclusives.",
                linkGroups: [
                    { title: "BESOIN D'AIDE ?", links: [{ label: 'Discuter avec nous', link: '/contact' }, { label: 'Aide & FAQ', link: '/help' }] },
                    { title: 'LIENS UTILES', links: [{ label: 'Suivre sa commande', link: '/account/orders' }, { label: 'Politique de retour', link: '/returns' }] },
                    { title: 'À PROPOS', links: [{ label: 'Qui sommes-nous', link: '/about' }, { label: 'Conditions générales', link: '/terms' }] }
                ],
                paymentMethods: ['Mobile Money', 'Cash'],
                copyrightText: "© 2026 AHIZAN. Tous droits réservés."
            })
        });

        return this.findOne(ctx, pageId);
    }

    async createSection(ctx: RequestContext, input: any): Promise<PageSection> {
        const page = await this.connection.getEntityOrThrow(ctx, Page, input.pageId);
        const section = new PageSection(input);
        section.page = page;
        return this.connection.getRepository(ctx, PageSection).save(section);
    }

    async updateSection(ctx: RequestContext, input: any): Promise<PageSection> {
        const section = await this.connection.getEntityOrThrow(ctx, PageSection, input.id);
        const updatedSection = Object.assign(section, input);
        const saved = await this.connection.getRepository(ctx, PageSection).save(updatedSection);
        if (saved.type === 'THEME_SETTINGS') {
            try {
                const { CMSPlugin } = require('../cms.plugin');
                CMSPlugin.watermarkServiceInstance?.clearCache();
            } catch (e) {
                Logger.warn(`Failed to clear watermark cache: ${e instanceof Error ? e.message : String(e)}`, 'CMSService');
            }
        }
        return saved;
    }

    async deleteSection(ctx: RequestContext, id: ID): Promise<DeletionResponse> {
        const section = await this.connection.getEntityOrThrow(ctx, PageSection, id);
        await this.connection.getRepository(ctx, PageSection).remove(section);
        return {
            result: 'DELETED' as any,
        };
    }

    // --- Presets ---

    async findAllPresets(ctx: RequestContext): Promise<PagePreset[]> {
        return this.connection.getRepository(ctx, PagePreset).find({ order: { createdAt: 'DESC' } });
    }

    async createPreset(ctx: RequestContext, input: any): Promise<PagePreset> {
        this.validatePresetData(input);
        const preset = new PagePreset(input);
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async updatePreset(ctx: RequestContext, input: any): Promise<PagePreset> {
        this.validatePresetData(input);
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, input.id);
        Object.assign(preset, input);
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async deletePreset(ctx: RequestContext, id: ID): Promise<DeletionResponse> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, id);
        await this.connection.getRepository(ctx, PagePreset).remove(preset);
        return { result: 'DELETED' as any };
    }

    private validatePresetData(input: any): void {
        if (input.sectionsJson) {
            let parsed;
            try { parsed = JSON.parse(input.sectionsJson); } catch { throw new Error('sectionsJson invalide'); }
            if (!Array.isArray(parsed)) throw new Error('sectionsJson doit être un tableau');
            // Permissive validation: just warn on unknown types, don't block
            const knownTypes = ['TOP_BAR','THEME_SETTINGS','HEADER_CONF','HERO','FLASH_DEALS','QUICK_LINKS',
                'CATEGORIES','CATEGORY_GRID','PRODUCT_GRID','TABBED_PRODUCT_GRID','FOOTER_CONF','FEATURES','MODALS',
                'CUSTOM','BLOG_POSTS','TESTIMONIALS','NEWSLETTER','CTA_VENDOR','COLLECTION_HEADER',
                'PROMO_BANNER','PROMO_GRID','FLEX_GRID','SEARCH_BAR','RECENTLY_VIEWED','HERO_SLIDER',
                'VENDOR_SHOWCASE','CTA','SOCIAL_PROOF','BRAND_BAR','SEASONAL_BANNER', 'LOCAL_PRODUCTS',
                'MARKET_CODE', 'NEIGHBORHOOD_CODE', 'HERO_STORY_SCROLLER', 'HERO_SLIM_BANNER',
                'QUAD_CATEGORY_CARD', 'QUAD_GRID', 'CIRCULAR_CATEGORY_NAV', 'TRUST_FOOTER_BAR'];
            for (const s of parsed) {
                if (!s.type) throw new Error('Section sans type détectée');
                if (!knownTypes.includes(s.type)) {
                    Logger.warn(`[CMS] Type de section non reconnu: ${s.type} — sera conservé tel quel`, 'CMSService');
                }
            }
        }
        if (input.sectionsJson && input.sectionsJson.length > 2 * 1024 * 1024) {
            throw new Error('Preset trop volumineux (max 2MB)');
        }
    }

    async applyPreset(ctx: RequestContext, presetId: ID, pageId: ID): Promise<Page | null> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);

        // AUTO-BACKUP: save current state before overwriting
        const currentPage = await this.findOne(ctx, pageId);
        if (currentPage && currentPage.sections?.length > 0) {
            await this.savePageAsPreset(ctx, pageId,
                `auto-backup-${Date.now()}`, "Sauvegarde automatique avant changement d'habillage");
        }

        const sections = JSON.parse(preset.sectionsJson);

        // Group sections by pageSlug
        const sectionsBySlug: Record<string, any[]> = {};
        for (const sectionData of sections) {
            const slug = sectionData.pageSlug || 'home';
            if (!sectionsBySlug[slug]) sectionsBySlug[slug] = [];
            sectionsBySlug[slug].push(sectionData);
        }

        // Apply sections to all referenced pages
        for (const [slug, pageSections] of Object.entries(sectionsBySlug)) {
            let targetPage = await this.findOneBySlug(ctx, slug);
            if (!targetPage) {
                targetPage = await this.createPage(ctx, { slug, title: slug, type: 'CUSTOM', isActive: true });
            }

            await this.clearPageSections(ctx, targetPage.id);
            for (const sectionData of pageSections) {
                await this.createSection(ctx, {
                    pageId: targetPage.id,
                    type: sectionData.type,
                    title: sectionData.title || '',
                    description: sectionData.description || '',
                    layout: sectionData.layout || 'grid',
                    order: sectionData.order || 0,
                    isActive: sectionData.isActive !== false,
                    dataJson: typeof sectionData.dataJson === 'string' ? sectionData.dataJson : JSON.stringify(sectionData.dataJson || {}),
                });
            }
        }

        return this.findOne(ctx, pageId);
    }

    async savePageAsPreset(ctx: RequestContext, pageId: ID, name: string, description?: string): Promise<PagePreset> {
        const page = await this.findOne(ctx, pageId);
        if (!page) throw new Error(`Page ${pageId} not found`);

        const sectionsData = (page.sections || []).map(s => ({
            type: s.type,
            title: s.title,
            description: s.description,
            layout: s.layout,
            order: s.order,
            isActive: s.isActive,
            pageSlug: page.slug, // Set pageSlug on export
            dataJson: s.dataJson,
        }));

        return this.createPreset(ctx, {
            name,
            description: description || '',
            sectionsJson: JSON.stringify(sectionsData),
            isBuiltIn: false,
        });
    }

    // --- Draft System ---

    async createDraftFromPreset(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        const sourcePreset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);
        const userId = ctx.activeUserId;
        if (!userId) throw new Error('Utilisateur non authentifié');

        // Archive any existing draft for this user
        await this.archiveUserDrafts(ctx, userId);

        const draft = new PagePreset({
            name: `Draft: ${sourcePreset.name}`,
            description: `Brouillon basé sur "${sourcePreset.name}"`,
            sectionsJson: sourcePreset.sectionsJson,
            thumbnail: sourcePreset.thumbnail,
            isBuiltIn: false,
            isDraft: true,
            draftOwnerId: userId,
            draftSessionId: `session-${Date.now()}`,
            status: 'draft',
            version: 1,
            sourcePresetId: sourcePreset.id,
        });
        return this.connection.getRepository(ctx, PagePreset).save(draft);
    }

    async createDraftFromCurrentPage(ctx: RequestContext, pageId: ID): Promise<PagePreset> {
        const userId = ctx.activeUserId;
        if (!userId) throw new Error('Utilisateur non authentifié');

        // Archive any existing draft for this user
        await this.archiveUserDrafts(ctx, userId);

        const page = await this.findOne(ctx, pageId);
        if (!page) throw new Error(`Page ${pageId} non trouvée`);

        const sectionsData = (page.sections || []).map(s => ({
            type: s.type,
            title: s.title,
            description: s.description,
            layout: s.layout,
            order: s.order,
            isActive: s.isActive,
            dataJson: s.dataJson,
        }));

        const sourceId = page.activePreset?.id || null;

        const draft = new PagePreset({
            name: `Draft: ${page.title}`,
            description: `Brouillon basé sur la page "${page.title}"`,
            sectionsJson: JSON.stringify(sectionsData),
            isBuiltIn: false,
            isDraft: true,
            draftOwnerId: userId,
            draftSessionId: `session-${Date.now()}`,
            status: 'draft',
            version: 1,
            sourcePresetId: sourceId,
        });
        return this.connection.getRepository(ctx, PagePreset).save(draft);
    }

    async getActiveDraft(ctx: RequestContext): Promise<PagePreset | null> {
        const userId = ctx.activeUserId;
        if (!userId) return null;

        const draft = await this.connection.getRepository(ctx, PagePreset)
            .createQueryBuilder('preset')
            .where('preset.isDraft = :isDraft', { isDraft: true })
            .andWhere('preset.draftOwnerId = :ownerId', { ownerId: userId })
            .andWhere('preset.status = :status', { status: 'draft' })
            .orderBy('preset.createdAt', 'DESC')
            .getOne();

        return draft || null;
    }

    async updateDraftSection(ctx: RequestContext, draftId: ID, sectionType: string, sectionDataJson: string): Promise<PagePreset> {
        const draft = await this.connection.getEntityOrThrow(ctx, PagePreset, draftId);
        if (!draft.isDraft) throw new Error('Ce preset n\'est pas un brouillon');

        let sections = JSON.parse(draft.sectionsJson);
        const idx = sections.findIndex((s: any) => s.type === sectionType);
        const newSectionData = JSON.parse(sectionDataJson);

        if (idx >= 0) {
            sections[idx] = { ...sections[idx], ...newSectionData, type: sectionType };
        } else {
            sections.push({ ...newSectionData, type: sectionType, order: sections.length });
        }

        draft.sectionsJson = JSON.stringify(sections);
        return this.connection.getRepository(ctx, PagePreset).save(draft);
    }

    async publishDraft(ctx: RequestContext, draftId: ID, pageId: ID): Promise<Page> {
        const draft = await this.connection.getEntityOrThrow(ctx, PagePreset, draftId);
        if (!draft.isDraft) throw new Error('Ce preset n\'est pas un brouillon');

        // AUTO-BACKUP: save current state before overwriting
        const currentPage = await this.findOne(ctx, pageId);
        if (currentPage && currentPage.sections?.length > 0) {
            await this.savePageAsPreset(ctx, pageId,
                `auto-backup-${Date.now()}`, "Sauvegarde automatique avant publication du draft");
        }

        const sections = JSON.parse(draft.sectionsJson);

        // Group sections by pageSlug
        const sectionsBySlug: Record<string, any[]> = {};
        for (const sectionData of sections) {
            const slug = sectionData.pageSlug || 'home';
            if (!sectionsBySlug[slug]) sectionsBySlug[slug] = [];
            sectionsBySlug[slug].push(sectionData);
        }

        // Apply sections to all referenced pages
        for (const [slug, pageSections] of Object.entries(sectionsBySlug)) {
            let targetPage = await this.findOneBySlug(ctx, slug);
            if (!targetPage) {
                targetPage = await this.createPage(ctx, { slug, title: slug, type: 'CUSTOM', isActive: true });
            }

            await this.clearPageSections(ctx, targetPage.id);
            for (const sectionData of pageSections) {
                await this.createSection(ctx, {
                    pageId: targetPage.id,
                    type: sectionData.type,
                    title: sectionData.title || '',
                    description: sectionData.description || '',
                    layout: sectionData.layout || 'grid',
                    order: sectionData.order || 0,
                    isActive: sectionData.isActive !== false,
                    dataJson: typeof sectionData.dataJson === 'string' ? sectionData.dataJson : JSON.stringify(sectionData.dataJson || {}),
                });
            }

            // Set activePreset on the target page using update
            await this.connection.getRepository(ctx, Page).update(targetPage.id, { activePreset: draft });
        }

        // Update draft status → published
        draft.isDraft = false;
        draft.status = 'published';
        draft.publishedAt = new Date();
        draft.previousPresetId = draft.sourcePresetId;
        draft.version = (draft.version || 1) + 1;
        draft.draftOwnerId = null as any;
        draft.draftSessionId = null as any;
        await this.connection.getRepository(ctx, PagePreset).save(draft);

        // Note: activePreset was set in the loop above for all pages

        return this.findOne(ctx, pageId) as Promise<Page>;
    }

    async createPresetFromDraft(ctx: RequestContext, draftId: ID, name: string, description?: string): Promise<PagePreset> {
        const draft = await this.connection.getEntityOrThrow(ctx, PagePreset, draftId);
        if (!draft.isDraft) throw new Error('Ce preset n\'est pas un brouillon');

        const preset = new PagePreset({
            name,
            description: description || '',
            sectionsJson: draft.sectionsJson,
            thumbnail: draft.thumbnail,
            isBuiltIn: false,
            isDraft: false,
            status: 'published',
            version: 1,
            sourcePresetId: draft.sourcePresetId,
        });
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async updatePresetFromDraft(ctx: RequestContext, draftId: ID, presetId: ID): Promise<PagePreset> {
        const draft = await this.connection.getEntityOrThrow(ctx, PagePreset, draftId);
        if (!draft.isDraft) throw new Error('Ce preset n\'est pas un brouillon');

        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);

        // Versioning: save previous version as backup
        const backup = new PagePreset({
            name: `${preset.name} (v${preset.version})`,
            description: `Version antérieure`,
            sectionsJson: preset.sectionsJson,
            thumbnail: preset.thumbnail,
            isBuiltIn: false,
            isDraft: false,
            status: 'archived',
            version: preset.version,
            previousPresetId: preset.previousPresetId,
            sourcePresetId: preset.sourcePresetId,
        });
        await this.connection.getRepository(ctx, PagePreset).save(backup);

        // Update preset with draft data
        preset.sectionsJson = draft.sectionsJson;
        preset.thumbnail = draft.thumbnail;
        preset.version = (preset.version || 1) + 1;
        preset.previousPresetId = backup.id;
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async archivePreset(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);
        if (preset.isDraft) throw new Error('Impossible d\'archiver un brouillon');
        preset.status = 'archived';
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async restorePresetVersion(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);
        if (preset.status !== 'archived') throw new Error('Seuls les presets archivés peuvent être restaurés');
        preset.status = 'published';
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    // --- SeasonSchedule ---

    async findAllSeasonSchedules(ctx: RequestContext): Promise<any[]> {
        const repo = this.connection.getRepository(ctx, 'SeasonSchedule');
        return repo.find({ order: { priority: 'DESC' } });
    }

    async createSeasonSchedule(ctx: RequestContext, input: any): Promise<any> {
        const repo = this.connection.getRepository(ctx, 'SeasonSchedule');
        return repo.save(repo.create(input));
    }

    async updateSeasonSchedule(ctx: RequestContext, input: any): Promise<any> {
        const repo = this.connection.getRepository(ctx, 'SeasonSchedule');
        const schedule = await repo.findOne({ where: { id: input.id } });
        if (!schedule) throw new Error(`SeasonSchedule ${input.id} non trouvé`);
        Object.assign(schedule, input);
        return repo.save(schedule);
    }

    async deleteSeasonSchedule(ctx: RequestContext, id: ID): Promise<DeletionResponse> {
        const repo = this.connection.getRepository(ctx, 'SeasonSchedule');
        const schedule = await repo.findOne({ where: { id } as any });
        if (!schedule) throw new Error(`SeasonSchedule ${id} non trouvé`);
        await repo.remove(schedule);
        return { result: 'DELETED' as any };
    }

    // --- Draft Helpers ---

    private async archiveUserDrafts(ctx: RequestContext, userId: ID): Promise<void> {
        const repo = this.connection.getRepository(ctx, PagePreset);
        const existingDrafts = await repo.find({
            where: { isDraft: true, draftOwnerId: userId as any, status: 'draft' } as any,
        });
        for (const d of existingDrafts) {
            d.status = 'archived';
            d.isDraft = false;
            await repo.save(d);
        }
    }

    // --- Season Auto-Activation (Cron Job) ---

    async checkSeasonState(ctx: RequestContext): Promise<void> {
        const now = Date.now();
        if (now - this.lastSeasonCheck < this.SEASON_CHECK_INTERVAL) return;
        this.lastSeasonCheck = now;

        // 1. Deactivate expired seasons
        const activeSeasons = await this.connection.getRepository(ctx, SiteSeason)
            .createQueryBuilder('season')
            .leftJoinAndSelect('season.preset', 'preset')
            .where('season.isActive = :isActive', { isActive: true })
            .getMany();

        for (const season of activeSeasons) {
            if (season.endDate && new Date(season.endDate) < new Date()) {
                season.isActive = false;
                await this.connection.getRepository(ctx, SiteSeason).save(season);

                // Re-apply default preset on home page
                const defaultPreset = await this.connection.getRepository(ctx, PagePreset)
                    .findOne({ where: { isDefault: true } });
                if (defaultPreset) {
                    const homePage = await this.connection.getRepository(ctx, Page)
                        .findOne({ where: { slug: 'home' } });
                    if (homePage) await this.applyPreset(ctx, defaultPreset.id, homePage.id);
                }
            }
        }

        // 2. Activate seasons whose start date is reached
        const inactiveSeasons = await this.connection.getRepository(ctx, SiteSeason)
            .createQueryBuilder('season')
            .leftJoinAndSelect('season.preset', 'preset')
            .where('season.isActive = :isActive', { isActive: false })
            .getMany();

        for (const season of inactiveSeasons) {
            if (season.startDate && new Date(season.startDate) <= new Date()
                && (!season.endDate || new Date(season.endDate) >= new Date())) {
                season.isActive = true;
                await this.connection.getRepository(ctx, SiteSeason).save(season);

                // Apply the season's preset on home page
                if (season.preset) {
                    const homePage = await this.connection.getRepository(ctx, Page)
                        .findOne({ where: { slug: 'home' } });
                    if (homePage) await this.applyPreset(ctx, season.preset.id, homePage.id);
                }
            }
        }
    }

    // --- Preview Preset ---

    async previewPreset(ctx: RequestContext, presetId: ID): Promise<Page | null> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);
        const homePage = await this.findOneBySlug(ctx, 'home');
        if (!homePage) return null;

        const sections = JSON.parse(preset.sectionsJson).map((s: any) => ({
            ...s,
            id: `preview-${s.type}-${s.order}`,
            dataJson: typeof s.dataJson === 'string' ? s.dataJson : JSON.stringify(s.dataJson || {}),
        }));

        return { ...homePage, sections } as Page;
    }

    async previewHabillage(ctx: RequestContext, presetId: ID): Promise<any> {
        Logger.info(`${'[CMS Service] previewHabillage called with presetId:'} ${presetId} ${'channelId:'} ${ctx.channelId}`, 'CMSService');
        // Use raw repository to bypass channel filtering — preview must work across channels
        const preset = await this.connection.getRepository(ctx, PagePreset)
            .createQueryBuilder('preset')
            .where('preset.id = :id', { id: presetId })
            .getOne();
        if (!preset) {
            Logger.error(`preset NOT FOUND for id: ${presetId}`, 'CMSService');
            throw new Error(`Habillage avec l'ID ${presetId} introuvable`);
        }
        Logger.info(`${'[CMS Service] preset found:'} ${preset.id} ${preset.name} ${'isDefault:'} ${preset.isDefault}`, 'CMSService');
        const rawSections = JSON.parse(preset.sectionsJson);
        Logger.info(`${'[CMS Service] rawSections count:'} ${rawSections.length} ${'types:'} ${rawSections.map((s: any) => s.type).join(', ')}`, 'CMSService');

        const sections = (Array.isArray(rawSections) ? rawSections : []).map((s: any, i: number) => ({
            id: `preview-${s.type}-${i}`,
            type: s.type || 'CUSTOM',
            title: s.title || '',
            description: s.description || '',
            layout: s.layout || 'grid',
            order: s.order ?? i,
            isActive: s.isActive !== false,
            pageSlug: s.pageSlug || 'home',
            dataJson: typeof s.dataJson === 'string' ? s.dataJson : JSON.stringify(s.dataJson || {}),
        }));

        return {
            id: preset.id,
            name: preset.name,
            isDefault: preset.isDefault,
            isBackup: preset.isBackup,
            sections,
        };
    }

    // --- Habillage System ---

    async getActiveHabillage(ctx: RequestContext): Promise<PagePreset | null> {
        const homePage = await this.findOneBySlug(ctx, 'home');
        if (!homePage?.activePreset) return null;
        return this.connection.getRepository(ctx, PagePreset).findOne({
            where: { id: homePage.activePreset.id }
        });
    }

    async findHabillages(ctx: RequestContext, status?: string, isBackup?: boolean): Promise<PagePreset[]> {
        const qb = this.connection.getRepository(ctx, PagePreset)
            .createQueryBuilder('preset')
            .orderBy('preset.isDefault', 'DESC')
            .addOrderBy('preset.createdAt', 'DESC');

        if (status) {
            qb.andWhere('preset.status = :status', { status });
        }
        
        if (isBackup !== undefined) {
            qb.andWhere('preset.isBackup = :isBackup', { isBackup });
        } else {
            qb.andWhere('preset.isBackup = false');
        }
        return qb.getMany();
    }

    async createInstantHabillage(ctx: RequestContext, name: string): Promise<PagePreset> {
        // Snapshot ALL storefront pages
        const pages = await this.connection.getRepository(ctx, Page).find({ relations: ['sections'] });
        const sectionsData: any[] = [];
        
        for (const page of pages) {
            if (page.sections && page.sections.length > 0) {
                sectionsData.push(...page.sections.map(s => ({
                    type: s.type,
                    title: s.title,
                    description: s.description,
                    layout: s.layout,
                    order: s.order,
                    isActive: s.isActive,
                    pageSlug: page.slug,
                    dataJson: s.dataJson,
                })));
            }
        }

        const sectionsJson = JSON.stringify(sectionsData);
        const history = [sectionsJson];

        const habillage = new PagePreset({
            name,
            description: `Habillage créé le ${new Date().toLocaleString('fr-FR')}`,
            sectionsJson,
            isBuiltIn: false,
            isDraft: false,
            isBackup: false,
            status: 'published',
            version: 1,
            changeHistory: JSON.stringify(history),
            historyPointer: 0,
        });
        return this.connection.getRepository(ctx, PagePreset).save(habillage);
    }

    async openHabillage(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);

        let history: string[] = [];
        try {
            history = preset.changeHistory ? JSON.parse(preset.changeHistory) : [];
        } catch (e) {
            history = [];
        }

        let needsSave = false;
        if (!history || history.length === 0) {
            history = [preset.sectionsJson];
            preset.historyPointer = 0;
            needsSave = true;
        } else if (history.length > 10) {
            // Trim bloated history down to max 10 entries for instant loading
            const pointer = Math.min(preset.historyPointer ?? history.length - 1, history.length - 1);
            const start = Math.max(0, pointer - 9);
            history = history.slice(start, pointer + 1);
            preset.historyPointer = history.length - 1;
            needsSave = true;
        }

        if (needsSave) {
            preset.changeHistory = JSON.stringify(history);
            await this.connection.getRepository(ctx, PagePreset).save(preset);
        }

        return preset;
    }

    async setHabillageDefault(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        // Unset current default
        const currentDefault = await this.connection.getRepository(ctx, PagePreset)
            .findOne({ where: { isDefault: true } });
        if (currentDefault) {
            currentDefault.isDefault = false;
            await this.connection.getRepository(ctx, PagePreset).save(currentDefault);
        }

        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);
        preset.isDefault = true;
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async unsetHabillageDefault(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);
        preset.isDefault = false;
        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async undoHabillage(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);

        if (!preset.changeHistory) throw new Error('Aucun historique disponible');

        const history: string[] = JSON.parse(preset.changeHistory);
        const pointer = preset.historyPointer;

        if (pointer <= 0) throw new Error('Rien à annuler');

        const newPointer = pointer - 1;
        preset.sectionsJson = history[newPointer];
        preset.historyPointer = newPointer;

        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async redoHabillage(ctx: RequestContext, presetId: ID): Promise<PagePreset> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);

        if (!preset.changeHistory) throw new Error('Aucun historique disponible');

        const history: string[] = JSON.parse(preset.changeHistory);
        const pointer = preset.historyPointer;

        if (pointer >= history.length - 1) throw new Error('Rien à rétablir');

        const newPointer = pointer + 1;
        preset.sectionsJson = history[newPointer];
        preset.historyPointer = newPointer;

        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async autoSaveHabillage(ctx: RequestContext, presetId: ID, sectionsJson: string): Promise<PagePreset> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);

        // Push to change history, truncating any redo states
        let history: string[] = preset.changeHistory ? JSON.parse(preset.changeHistory) : [];
        const pointer = preset.historyPointer >= 0 ? preset.historyPointer : history.length - 1;

        // Truncate future states beyond current pointer
        history = history.slice(0, pointer + 1);
        // Append new state
        history.push(sectionsJson);

        // Keep history manageable (max 10 entries for fast transfers)
        if (history.length > 10) {
            history = history.slice(history.length - 10);
        }

        preset.sectionsJson = sectionsJson;
        preset.changeHistory = JSON.stringify(history);
        preset.historyPointer = history.length - 1;

        return this.connection.getRepository(ctx, PagePreset).save(preset);
    }

    async publishHabillage(ctx: RequestContext, presetId: ID, pageId: ID, directSectionsJson?: string): Promise<Page> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, presetId);

        if (directSectionsJson) {
            preset.sectionsJson = directSectionsJson;
            await this.connection.getRepository(ctx, PagePreset).save(preset);
        }

        // Only auto-backup if the current active preset is NOT the default
        const currentPage = await this.findOne(ctx, pageId);
        if (currentPage && currentPage.sections?.length > 0) {
            const currentActiveId = currentPage.activePreset?.id;
            const isCurrentlyDefault = currentActiveId
                ? (await this.connection.getRepository(ctx, PagePreset).findOne({ where: { id: currentActiveId } }))?.isDefault
                : false;

            if (!isCurrentlyDefault) {
                // Auto-backup current state before overwriting
                await this.savePageAsPreset(ctx, pageId,
                    `auto-backup-${Date.now()}`, "Sauvegarde automatique avant changement d'habillage");
                // Mark backup
                const backups = await this.connection.getRepository(ctx, PagePreset)
                    .find({ where: { name: `auto-backup-${Date.now()}` } as any });
                // The backup was just created, find latest
                const latestBackup = await this.connection.getRepository(ctx, PagePreset)
                    .createQueryBuilder('preset')
                    .where('preset.name LIKE :name', { name: 'auto-backup-%' })
                    .orderBy('preset.createdAt', 'DESC')
                    .getOne();
                if (latestBackup) {
                    latestBackup.isBackup = true;
                    await this.connection.getRepository(ctx, PagePreset).save(latestBackup);
                }
            }
        }

        const sections = JSON.parse(preset.sectionsJson || '[]');

        // Group sections by pageSlug
        const sectionsBySlug: Record<string, any[]> = {};
        for (const sectionData of sections) {
            const slug = sectionData.pageSlug || currentPage?.slug || 'home';
            if (!sectionsBySlug[slug]) sectionsBySlug[slug] = [];
            sectionsBySlug[slug].push(sectionData);
        }

        // Ensure at least the current page is updated if sectionsBySlug was empty
        if (Object.keys(sectionsBySlug).length === 0 && currentPage) {
            sectionsBySlug[currentPage.slug || 'home'] = [];
        }

        // Apply sections to all referenced pages
        for (const [slug, pageSections] of Object.entries(sectionsBySlug)) {
            let targetPage = await this.connection.getRepository(ctx, Page).findOne({ where: { slug } });
            if (!targetPage) {
                targetPage = await this.createPage(ctx, { slug, title: slug, type: 'CUSTOM', isActive: true });
            } else if (!targetPage.isActive) {
                targetPage.isActive = true;
                await this.connection.getRepository(ctx, Page).save(targetPage);
            }

            await this.clearPageSections(ctx, targetPage.id);
            for (let i = 0; i < pageSections.length; i++) {
                const sectionData = pageSections[i];
                await this.createSection(ctx, {
                    pageId: targetPage.id,
                    type: sectionData.type,
                    title: sectionData.title || '',
                    description: sectionData.description || '',
                    layout: sectionData.layout || 'grid',
                    order: sectionData.order !== undefined ? sectionData.order : i,
                    isActive: sectionData.isActive !== false,
                    dataJson: typeof sectionData.dataJson === 'string' ? sectionData.dataJson : JSON.stringify(sectionData.dataJson || {}),
                });
            }

            // Set activePreset on the target page using update to prevent relation overrides
            await this.connection.getRepository(ctx, Page).update(targetPage.id, { activePreset: preset });
        }

        // Mark preset as published
        preset.status = 'published';
        preset.publishedAt = new Date();
        await this.connection.getRepository(ctx, PagePreset).save(preset);

        return this.findOne(ctx, pageId) as Promise<Page>;
    }

    async deleteHabillage(ctx: RequestContext, id: ID): Promise<DeletionResponse> {
        const preset = await this.connection.getEntityOrThrow(ctx, PagePreset, id);
        await this.connection.getRepository(ctx, PagePreset).remove(preset);
        return { result: 'DELETED' as any };
    }



    async getThemeSettingsDirect(): Promise<any | null> {
        const repository = this.connection.rawConnection.getRepository(PageSection);
        const section = await repository.findOne({
            where: { type: 'THEME_SETTINGS', isActive: true },
            order: { updatedAt: 'DESC' }
        });
        if (!section || !section.dataJson) return null;
        try {
            return JSON.parse(section.dataJson);
        } catch (e) {
            return null;
        }
    }
}
