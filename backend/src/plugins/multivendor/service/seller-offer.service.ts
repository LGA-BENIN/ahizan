import { Injectable } from '@nestjs/common';
import { 
    TransactionalConnection, 
    RequestContext, 
    ProductVariant, 
    ProductVariantService,
    StockLocationService,
    ChannelService,
    Logger,
} from '@vendure/core';
import { SellerOffer, DeliveryTimeUnit, ProductCondition } from '../entities/seller-offer.entity';
import { Vendor } from '../entities/vendor.entity';

@Injectable()
export class SellerOfferService {
    private offersCache = new Map<string, { timestamp: number; data: SellerOffer[] }>();
    private readonly OFFERS_CACHE_TTL = 60 * 1000; // 60s memory cache

    constructor(
        private connection: TransactionalConnection,
        private productVariantService: ProductVariantService,
        private stockLocationService: StockLocationService,
        private channelService: ChannelService,
    ) {}

    async getOffersForVariant(ctx: RequestContext, variantId: string): Promise<SellerOffer[]> {
        const where: any = { productVariant: { id: variantId } };
        if (ctx.apiType === 'shop') {
            where.status = 'approved';
        }
        return this.connection.getRepository(ctx, SellerOffer).find({
            where,
            relations: ['vendor', 'vendor.logo', 'productVariant', 'productVariant.translations', 'productVariant.featuredAsset'],
        });
    }

    async getOffersForVariants(ctx: RequestContext, variantIds: string[]): Promise<SellerOffer[]> {
        if (!variantIds || variantIds.length === 0) return [];
        const numVariantIds = variantIds.map(v => Number(v)).filter(v => !isNaN(v) && v > 0);
        if (numVariantIds.length === 0) return [];

        const cacheKey = `${ctx.apiType}:${numVariantIds.slice().sort((a, b) => a - b).join(',')}`;
        const cached = this.offersCache.get(cacheKey);
        if (cached && (Date.now() - cached.timestamp < this.OFFERS_CACHE_TTL)) {
            return cached.data;
        }

        const qb = this.connection.getRepository(ctx, SellerOffer)
            .createQueryBuilder('offer')
            .leftJoinAndSelect('offer.vendor', 'vendor')
            .leftJoinAndSelect('vendor.logo', 'logo')
            .leftJoinAndSelect('offer.productVariant', 'variant')
            .leftJoinAndSelect('variant.translations', 'translations')
            .leftJoinAndSelect('variant.featuredAsset', 'variantAsset')
            .leftJoinAndSelect('variant.options', 'options')
            .leftJoinAndSelect('options.translations', 'optionTranslations')
            .leftJoinAndSelect('options.group', 'optionGroup')
            .leftJoinAndSelect('optionGroup.translations', 'optionGroupTranslations')
            .leftJoinAndSelect('variant.product', 'product')
            .leftJoinAndSelect('product.featuredAsset', 'productAsset')
            .where('offer.productVariantId IN (:...variantIds)', { variantIds: numVariantIds })
            .andWhere('variant.deletedAt IS NULL')
            .andWhere('product.deletedAt IS NULL');

        if (ctx.apiType === 'shop') {
            qb.andWhere('offer.status = :status', { status: 'approved' })
              .andWhere('product.enabled = true')
              .andWhere('variant.enabled = true');
        }
        const existingOffers = await qb.getMany();

        // Fallback to variant customFields promotion if offer doesn't have its own promo set
        for (const offer of existingOffers) {
            const variantCf = (offer.productVariant as any)?.customFields;
            const offerPromoActive = Boolean(offer.onPromotion && offer.promotionalPrice != null && offer.promotionalPrice > 0);
            const variantPromoActive = Boolean(variantCf?.onPromotion && variantCf?.promotionalPrice != null && variantCf.promotionalPrice > 0);
            if (!offerPromoActive && variantPromoActive) {
                offer.onPromotion = true;
                offer.promotionalPrice = Number(variantCf.promotionalPrice);
            }
        }

        // Populate vendor fallback coordinates from market/geo_zone if vendor latitude/longitude is null
        const vendorsWithMissingCoords = existingOffers
            .map((o: any) => o.vendor)
            .filter((v: any) => v && (v.latitude == null || v.longitude == null) && (v.physicalMarketId || v.locationId));

        if (vendorsWithMissingCoords.length > 0) {
            try {
                const marketIds = Array.from(new Set(vendorsWithMissingCoords.map((v: any) => v.physicalMarketId).filter(Boolean)));
                const locationIds = Array.from(new Set(vendorsWithMissingCoords.map((v: any) => v.locationId).filter(Boolean)));

                const marketMap = new Map<number, { lat: number; lng: number }>();
                if (marketIds.length > 0) {
                    const rawMarkets = await this.connection.rawConnection.query(
                        `SELECT id, "centerLatitude", "centerLongitude" FROM market WHERE id = ANY($1)`,
                        [marketIds]
                    );
                    for (const m of rawMarkets) {
                        if (m.centerLatitude != null && m.centerLongitude != null) {
                            marketMap.set(Number(m.id), { lat: Number(m.centerLatitude), lng: Number(m.centerLongitude) });
                        }
                    }
                }

                const zoneMap = new Map<number, { lat: number; lng: number }>();
                if (locationIds.length > 0) {
                    const rawZones = await this.connection.rawConnection.query(
                        `SELECT id, "centerLatitude", "centerLongitude" FROM geo_zone WHERE id = ANY($1)`,
                        [locationIds]
                    );
                    for (const z of rawZones) {
                        if (z.centerLatitude != null && z.centerLongitude != null) {
                            zoneMap.set(Number(z.id), { lat: Number(z.centerLatitude), lng: Number(z.centerLongitude) });
                        }
                    }
                }

                for (const v of vendorsWithMissingCoords) {
                    if (v.physicalMarketId && marketMap.has(Number(v.physicalMarketId))) {
                        const coords = marketMap.get(Number(v.physicalMarketId))!;
                        v.latitude = coords.lat;
                        v.longitude = coords.lng;
                    } else if (v.locationId && zoneMap.has(Number(v.locationId))) {
                        const coords = zoneMap.get(Number(v.locationId))!;
                        v.latitude = coords.lat;
                        v.longitude = coords.lng;
                    }
                }
            } catch (err) {
                Logger.warn(`Fallback coordinate lookup failed: ${err instanceof Error ? err.message : String(err)}`, 'SellerOfferService');
            }
        }

        // Fallback for variants that belong to a vendor but don't have an explicit seller_offer row
        const foundVariantIds = new Set(existingOffers.map(o => Number(o.productVariant?.id || (o as any).productVariantId)));
        const missingIds = numVariantIds.filter(id => !foundVariantIds.has(id));

        if (missingIds.length > 0) {
            try {
                const shopFilter = ctx.apiType === 'shop' 
                    ? `AND p.enabled = true AND pv.enabled = true AND p."deletedAt" IS NULL AND pv."deletedAt" IS NULL AND (pv."customFieldsOfferstatus" = 'APPROVED' OR pv."customFieldsOfferstatus" IS NULL)` 
                    : `AND p."deletedAt" IS NULL AND pv."deletedAt" IS NULL`;
                const rawRows = await this.connection.rawConnection.query(
                    `SELECT pv.id as "variantId", pv.sku, p.id as "productId", 
                            p."customFieldsVendorid" as "vendorId",
                            pvp.price as "price"
                     FROM product_variant pv
                     INNER JOIN product p ON p.id = pv."productId"
                     LEFT JOIN product_variant_price pvp ON pvp."variantId" = pv.id
                     WHERE pv.id = ANY($1)
                       AND p."customFieldsVendorid" IS NOT NULL
                       ${shopFilter}`,
                    [missingIds]
                );

                const vendorIdMap = new Map<number, number>();
                for (const row of rawRows) {
                    if (row.vendorId) {
                        vendorIdMap.set(Number(row.variantId), Number(row.vendorId));
                    }
                }

                if (vendorIdMap.size > 0) {
                    const uniqueVendorIds = Array.from(new Set(vendorIdMap.values()));
                    const vendors = await this.connection.getRepository(ctx, Vendor)
                        .createQueryBuilder('vendor')
                        .leftJoinAndSelect('vendor.logo', 'logo')
                        .where('vendor.id IN (:...uniqueVendorIds)', { uniqueVendorIds })
                        .getMany();

                    const vendorById = new Map<number, Vendor>();
                    for (const vnd of vendors) {
                        vendorById.set(Number(vnd.id), vnd);
                    }

                    const variantsWithVendor = await this.connection.getRepository(ctx, ProductVariant)
                        .createQueryBuilder('variant')
                        .leftJoinAndSelect('variant.translations', 'translations')
                        .leftJoinAndSelect('variant.featuredAsset', 'variantAsset')
                        .leftJoinAndSelect('variant.options', 'options')
                        .leftJoinAndSelect('options.translations', 'optionTranslations')
                        .leftJoinAndSelect('options.group', 'optionGroup')
                        .leftJoinAndSelect('optionGroup.translations', 'optionGroupTranslations')
                        .leftJoinAndSelect('variant.product', 'product')
                        .leftJoinAndSelect('product.featuredAsset', 'productAsset')
                        .where('variant.id IN (:...missingIds)', { missingIds })
                        .getMany();

                    for (const v of variantsWithVendor) {
                        const targetVendorId = vendorIdMap.get(Number(v.id));
                        const vendor = targetVendorId ? vendorById.get(targetVendorId) : null;
                        if (vendor) {
                            const fallbackOffer = {
                                id: `fallback-${v.id}-${vendor.id}`,
                                price: (v as any).priceWithTax || (v as any).price || 0,
                                stock: (v as any).stockOnHand ?? 5,
                                sku: v.sku,
                                deliveryTimeValue: 2,
                                deliveryTimeUnit: DeliveryTimeUnit.HOURS,
                                condition: ProductCondition.NEW,
                                onPromotion: (v.customFields as any)?.onPromotion || false,
                                promotionalPrice: (v.customFields as any)?.promotionalPrice || null,
                                status: 'approved',
                                vendor,
                                productVariant: v,
                            } as any;
                            existingOffers.push(fallbackOffer);
                        }
                    }
                }
            } catch (e) {
                Logger.warn(`Fallback vendor resolution failed: ${e instanceof Error ? e.message : String(e)}`, 'SellerOfferService');
            }
        }

        if (this.offersCache.size > 500) {
            this.offersCache.clear();
        }
        this.offersCache.set(cacheKey, { timestamp: Date.now(), data: existingOffers });
        return existingOffers;
    }

    async getOffersForProduct(ctx: RequestContext, productId: string): Promise<SellerOffer[]> {
        return this.connection.getRepository(ctx, SellerOffer)
            .createQueryBuilder('offer')
            .leftJoinAndSelect('offer.vendor', 'vendor')
            .leftJoinAndSelect('vendor.logo', 'logo')
            .leftJoinAndSelect('offer.productVariant', 'variant')
            .leftJoinAndSelect('variant.translations', 'translations')
            .leftJoinAndSelect('variant.options', 'options')
            .leftJoinAndSelect('options.translations', 'optionTranslations')
            .leftJoinAndSelect('options.group', 'optionGroup')
            .leftJoinAndSelect('optionGroup.translations', 'optionGroupTranslations')
            .leftJoinAndSelect('variant.product', 'product')
            .where('offer.productVariantId IN (SELECT id FROM product_variant WHERE "productId" = :productId)', { productId: Number(productId) })
            .orderBy('offer.createdAt', 'ASC')
            .getMany();
    }

    async getOffersForVendor(ctx: RequestContext, vendorId: string): Promise<SellerOffer[]> {
        return this.connection.getRepository(ctx, SellerOffer).find({
            where: { vendor: { id: vendorId } },
            relations: ['productVariant', 'productVariant.product'],
        });
    }

    async getOfferByVendorAndVariant(ctx: RequestContext, vendorId: string, variantId: string): Promise<SellerOffer | null> {
        return this.connection.getRepository(ctx, SellerOffer).findOne({
            where: { 
                vendor: { id: vendorId },
                productVariant: { id: variantId }
            },
            relations: ['vendor', 'productVariant']
        });
    }

    async createOrUpdateOffer(
        ctx: RequestContext,
        vendor: Vendor,
        variantId: string,
        input: { 
            price: number; 
            stock: number; 
            sku?: string; 
            deliveryTimeValue?: number; 
            deliveryTimeUnit?: DeliveryTimeUnit; 
            condition?: ProductCondition;
            onPromotion?: boolean;
            promotionalPrice?: number;
            featuredAssetId?: string;
            status?: string;
            rejectionReason?: string;
        }
    ): Promise<SellerOffer> {
        const repo = this.connection.getRepository(ctx, SellerOffer);
        let offer = await repo.findOne({
            where: {
                vendor: { id: vendor.id },
                productVariant: { id: variantId }
            }
        });

        let variant = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variantId }
        });
        if (!variant) {
            variant = await this.connection.rawConnection.getRepository(ProductVariant).findOne({
                where: { id: Number(variantId) } as any
            }) as any;
        }
        if (!variant) {
            throw new Error(`ProductVariant with ID ${variantId} not found`);
        }

        // IMPORTANT: read the parent product through the SAME (transactional) context.
        // Using rawConnection hid products created in the current uncommitted transaction,
        // which made drafts/pending products look "official" and get auto-approved + published.
        // Fail-safe: if the product state cannot be read, the offer is NOT approved.
        let parentIsOfficialOrApproved = false;
        try {
            const parentRes = await this.connection.getRepository(ctx, ProductVariant).query(
                `SELECT p.id, p."customFieldsVendorid", p."customFieldsApprovalstatus"
                 FROM product p
                 INNER JOIN product_variant pv ON pv."productId" = p.id
                 WHERE pv.id = $1`,
                [Number(variantId)]
            );
            if (parentRes.length > 0) {
                const st = parentRes[0].customFieldsApprovalstatus;
                parentIsOfficialOrApproved = st === 'approved' || (parentRes[0].customFieldsVendorid == null && !['draft', 'pending', 'rejected', 'suspended'].includes(st));
            }
        } catch (err) {
            Logger.warn(`Failed to read parent product approval state for variant ${variantId}: ${err instanceof Error ? err.message : String(err)}`, 'SellerOfferService');
        }

        if (!offer) {
            const defaultStatus = parentIsOfficialOrApproved ? 'approved' : 'pending';

            offer = repo.create({
                vendor,
                productVariant: variant,
                price: input.price,
                stock: input.stock,
                sku: input.sku || variant.sku,
                deliveryTimeValue: input.deliveryTimeValue ?? 2,
                deliveryTimeUnit: input.deliveryTimeUnit ?? DeliveryTimeUnit.HOURS,
                condition: input.condition ?? ProductCondition.NEW,
                onPromotion: input.onPromotion ?? false,
                promotionalPrice: input.promotionalPrice ?? null,
                featuredAssetId: input.featuredAssetId ?? null,
                status: input.status ?? defaultStatus,
                rejectionReason: input.rejectionReason ?? null,
            });
        } else {
            const wasCorrectionRequested = offer.status === 'correction_requested' || !!offer.rejectionReason;

            offer.price = input.price;
            offer.stock = input.stock;
            if (input.sku !== undefined) offer.sku = input.sku;
            if (input.deliveryTimeValue !== undefined) offer.deliveryTimeValue = input.deliveryTimeValue;
            if (input.deliveryTimeUnit !== undefined) offer.deliveryTimeUnit = input.deliveryTimeUnit;
            if (input.condition !== undefined) offer.condition = input.condition;
            if (input.onPromotion !== undefined) {
                offer.onPromotion = input.onPromotion;
                if (!input.onPromotion) {
                    offer.promotionalPrice = null;
                }
            }
            if (input.promotionalPrice !== undefined && offer.onPromotion !== false) {
                offer.promotionalPrice = input.promotionalPrice;
            }
            if (input.featuredAssetId !== undefined) offer.featuredAssetId = input.featuredAssetId;

            // Keep product_variant promo customFields aligned when seller updates promo
            if (input.onPromotion !== undefined || input.promotionalPrice !== undefined) {
                await this.connection.rawConnection.query(
                    `UPDATE product_variant SET "customFieldsOnpromotion" = $1, "customFieldsPromotionalprice" = $2, "updatedAt" = NOW() WHERE id = $3`,
                    [Boolean(offer.onPromotion), offer.onPromotion ? (offer.promotionalPrice ?? null) : null, variant.id]
                ).catch(() => null);
            }
            
            // If explicit status is passed (e.g. from superadmin moderation), use it.
            // If superadmin previously requested a correction/commented on the offer, resubmitting sets it to 'pending' for re-validation.
            // Otherwise, normal modifications of price, stock, or conditions are auto-approved immediately without requiring superadmin validation.
            if (input.status) {
                offer.status = input.status;
            } else if (wasCorrectionRequested || !parentIsOfficialOrApproved) {
                // Offers on a not-yet-validated product are never auto-approved.
                offer.status = 'pending';
            } else {
                offer.status = 'approved';
            }

            if (input.rejectionReason !== undefined) {
                offer.rejectionReason = input.rejectionReason;
            } else if (offer.status !== 'rejected' && offer.status !== 'correction_requested') {
                offer.rejectionReason = null; // Clear previous rejection reason upon resubmission
            }
        }

        const savedOffer = await repo.save(offer);

        // Update underlying ProductVariant offerStatus and rejection reason
        if (variantId) {
            const numVariantId = Number(variantId);
            const pvRepo = this.connection.getRepository(ctx, ProductVariant);
            const approvedOffersCount = await pvRepo.query(
                `SELECT COUNT(*) as count FROM seller_offer WHERE "productVariantId" = $1 AND status = 'approved'`,
                [numVariantId]
            );
            const hasApprovedOffers = parseInt(approvedOffersCount[0]?.count || '0', 10) > 0;
            const prodRes = await pvRepo.query(
                `SELECT p.id, p."customFieldsVendorid", p."customFieldsApprovalstatus" 
                 FROM product p 
                 INNER JOIN product_variant pv ON pv."productId" = p.id 
                 WHERE pv.id = $1`,
                [numVariantId]
            );
            const isOfficialOrApproved = parentIsOfficialOrApproved;
            const shouldBeEnabled = hasApprovedOffers || isOfficialOrApproved;
            const offerStatus = (hasApprovedOffers || isOfficialOrApproved) ? 'APPROVED' : (savedOffer.status === 'rejected' ? 'REJECTED' : 'PENDING');

            await pvRepo.query(
                `UPDATE product_variant SET 
                    enabled = $1, 
                    "customFieldsOfferstatus" = $2, 
                    "customFieldsRejectionreason" = CASE WHEN $1 = true THEN NULL ELSE $3 END, 
                    "updatedAt" = NOW() 
                 WHERE id = $4`,
                [shouldBeEnabled, offerStatus, savedOffer.rejectionReason, numVariantId]
            );

            if (prodRes[0]?.id && shouldBeEnabled) {
                await pvRepo.query(
                    `UPDATE product SET enabled = true, "updatedAt" = NOW() WHERE id = $1 AND "deletedAt" IS NULL`,
                    [prodRes[0].id]
                );
            }
            try {
                await pvRepo.query(
                    `UPDATE product_variant_price SET "price" = COALESCE(
                        (SELECT MIN(price) FROM seller_offer WHERE "productVariantId" = $1 AND status = 'approved'),
                        (SELECT MIN(price) FROM seller_offer WHERE "productVariantId" = $1),
                        $2
                    ) WHERE "variantId" = $1`,
                    [numVariantId, savedOffer.price]
                );
            } catch (pErr) {
                Logger.warn(`Failed to update product_variant_price for variant ${numVariantId}: ${pErr instanceof Error ? pErr.message : String(pErr)}`, 'SellerOfferService');
            }

            if (savedOffer.featuredAssetId) {
                try {
                    const numAssetId = Number(savedOffer.featuredAssetId);
                    if (!isNaN(numAssetId)) {
                        // Only set on product_variant if it currently has no image, to avoid overwriting other vendors or official images
                        await pvRepo.query(
                            `UPDATE product_variant SET "featuredAssetId" = $1 WHERE id = $2 AND ("featuredAssetId" IS NULL OR "featuredAssetId" = 0)`,
                            [numAssetId, numVariantId]
                        );
                    }
                } catch (e) {
                    Logger.warn(`Failed to update featuredAssetId for variant ${numVariantId}: ${e instanceof Error ? e.message : String(e)}`, 'SellerOfferService');
                }
            }

            // Sync search_index_item real-time for this variant
            try {
                // 0. Ensure variant is assigned to Default Channel 1
                await pvRepo.query(`
                    INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                    VALUES ($1::integer, 1) ON CONFLICT DO NOTHING
                `, [numVariantId]).catch(() => null);

                // 1. Inherit collections from sibling variants
                await pvRepo.query(`
                    INSERT INTO collection_product_variants_product_variant ("collectionId", "productVariantId")
                    SELECT DISTINCT cpv."collectionId", $1::integer
                    FROM collection_product_variants_product_variant cpv
                    INNER JOIN product_variant pv_sibling ON pv_sibling.id = cpv."productVariantId"
                    WHERE pv_sibling."productId" = (
                        SELECT pv2."productId" FROM product_variant pv2 WHERE pv2.id = $1::integer
                    )
                    AND cpv."productVariantId" != $1::integer
                    ON CONFLICT DO NOTHING
                `, [numVariantId]).catch((err: any) => Logger.error(`step 1 error: ${err?.message || err}`, 'SellerOfferService', err?.stack));

                // 2. Full UPSERT into search_index_item for Default Channel 1
                await pvRepo.query(`
                    INSERT INTO search_index_item ("languageCode", "enabled", "productName", "productVariantName", "description", "slug", "sku", "facetIds", "facetValueIds", "collectionIds", "collectionSlugs", "channelIds", "productPreview", "productPreviewFocalPoint", "productVariantPreview", "productVariantPreviewFocalPoint", "inStock", "productInStock", "productVariantId", "channelId", "productId", "productAssetId", "productVariantAssetId", "price", "priceWithTax")
                    SELECT DISTINCT ON (pv.id)
                        'fr',
                        (CASE WHEN EXISTS (SELECT 1 FROM seller_offer so_any WHERE so_any."productVariantId" = pv.id) THEN (p.enabled AND EXISTS (SELECT 1 FROM seller_offer so_app WHERE so_app."productVariantId" = pv.id AND so_app.status = 'approved')) ELSE (p.enabled AND pv.enabled) END),
                        COALESCE(pt.name, 'Produit'),
                        COALESCE(
                            (
                                SELECT CASE
                                    WHEN string_agg(ot_init.name::text, ' - ' ORDER BY po_init.id) IS NOT NULL
                                      AND string_agg(ot_init.name::text, ' - ' ORDER BY po_init.id) != ''
                                    THEN (SELECT pt_n.name FROM product_translation pt_n WHERE pt_n."baseId" = p.id AND pt_n."languageCode" = 'fr' LIMIT 1)::text
                                         || ' - ' || string_agg(ot_init.name::text, ' - ' ORDER BY po_init.id)
                                    ELSE (SELECT pt_n.name FROM product_translation pt_n WHERE pt_n."baseId" = p.id AND pt_n."languageCode" = 'fr' LIMIT 1)::text
                                END
                                FROM product_variant_options_product_option pvo_init
                                INNER JOIN product_option po_init ON po_init.id = pvo_init."productOptionId"
                                LEFT JOIN product_option_translation ot_init ON ot_init."baseId" = po_init.id AND ot_init."languageCode" = 'fr'
                                WHERE pvo_init."productVariantId" = pv.id
                            ),
                            pt.name,
                            'Variante'
                        ),
                        COALESCE(pt.description, ''),
                        COALESCE(pt.slug, 'produit'),
                        COALESCE(pv.sku, ''),
                        '',
                        '',
                        COALESCE((SELECT string_agg(DISTINCT cpv."collectionId"::text, ',') FROM collection_product_variants_product_variant cpv WHERE cpv."productVariantId" = pv.id), ''),
                        COALESCE((SELECT string_agg(DISTINCT ct.slug, ',') FROM collection_product_variants_product_variant cpv INNER JOIN collection_translation ct ON ct."baseId" = cpv."collectionId" WHERE cpv."productVariantId" = pv.id), ''),
                        '1',
                        COALESCE(pa.preview, ''),
                        NULL,
                        COALESCE(pva.preview, pa.preview, ''),
                        NULL,
                        (CASE WHEN EXISTS (SELECT 1 FROM seller_offer so_any WHERE so_any."productVariantId" = pv.id) THEN EXISTS (SELECT 1 FROM seller_offer so_st WHERE so_st."productVariantId" = pv.id AND so_st.status = 'approved' AND so_st.stock > 0) ELSE true END),
                        (CASE WHEN EXISTS (SELECT 1 FROM seller_offer so_any2 INNER JOIN product_variant pv_any2 ON pv_any2.id = so_any2."productVariantId" WHERE pv_any2."productId" = p.id AND pv_any2."deletedAt" IS NULL) THEN EXISTS (SELECT 1 FROM seller_offer so_pst INNER JOIN product_variant pv_pst ON pv_pst.id = so_pst."productVariantId" WHERE pv_pst."productId" = p.id AND pv_pst."deletedAt" IS NULL AND so_pst.status = 'approved' AND so_pst.stock > 0) ELSE true END),
                        pv.id,
                        1,
                        p.id,
                        p."featuredAssetId",
                        pv."featuredAssetId",
                        COALESCE((SELECT MIN(so_app.price) FROM seller_offer so_app WHERE so_app."productVariantId" = pv.id AND so_app.status = 'approved'), pvp.price, 0),
                        COALESCE((SELECT MIN(so_app.price) FROM seller_offer so_app WHERE so_app."productVariantId" = pv.id AND so_app.status = 'approved'), pvp.price, 0)
                    FROM product_variant pv
                    INNER JOIN product p ON p.id = pv."productId"
                    LEFT JOIN product_translation pt ON pt."baseId" = p.id AND pt."languageCode" = 'fr'
                    LEFT JOIN product_variant_price pvp ON pvp."variantId" = pv.id
                    LEFT JOIN asset pa ON pa.id = p."featuredAssetId"
                    LEFT JOIN asset pva ON pva.id = pv."featuredAssetId"
                    WHERE pv.id = $1::integer
                    ON CONFLICT ("channelId", "languageCode", "productVariantId") DO UPDATE
                    SET "enabled" = EXCLUDED."enabled",
                        "inStock" = EXCLUDED."inStock",
                        "productInStock" = EXCLUDED."productInStock",
                        "collectionIds" = EXCLUDED."collectionIds",
                        "collectionSlugs" = EXCLUDED."collectionSlugs",
                        "productName" = EXCLUDED."productName",
                        "productVariantName" = EXCLUDED."productVariantName",
                        "slug" = EXCLUDED."slug",
                        "productPreview" = EXCLUDED."productPreview",
                        "productVariantPreview" = EXCLUDED."productVariantPreview",
                        "price" = EXCLUDED."price",
                        "priceWithTax" = EXCLUDED."priceWithTax";
                `, [numVariantId]).catch((err: any) => Logger.error(`step 2 error: ${err?.message || err}`, 'SellerOfferService', err?.stack));
            } catch (err: any) {
                Logger.error(`step 1-2 block error: ${err?.message || err}`, 'SellerOfferService', err?.stack);
            }

            // If offer is pending, touch product updatedAt and reset approval status
            if (savedOffer.status === 'pending') {
                try {
                    await pvRepo.query(
                        `UPDATE product SET "updatedAt" = NOW() WHERE id = (SELECT "productId" FROM product_variant WHERE id = $1::integer)`,
                        [numVariantId]
                    ).catch((err: any) => Logger.error(`touch updatedAt error: ${err?.message || err}`, 'SellerOfferService', err?.stack));
                    await pvRepo.query(
                        `UPDATE product SET "customFieldsRejectionreason" = NULL, "customFieldsApprovalstatus" = 'pending' 
                         WHERE id = (SELECT "productId" FROM product_variant WHERE id = $1::integer)
                         AND ("customFieldsApprovalstatus" = 'rejected' OR "customFieldsApprovalstatus" = 'correction_requested' OR "customFieldsApprovalstatus" = 'needs_information')`,
                        [numVariantId]
                    ).catch((err: any) => Logger.error(`reset approvalstatus error: ${err?.message || err}`, 'SellerOfferService', err?.stack));
                } catch (e: any) {
                    Logger.error(`touch product error: ${e?.message || e}`, 'SellerOfferService', e?.stack);
                }
            }
        }

        // Synchronize stock level with Vendure's native StockLocation for this Vendor
        try {
            const defaultChannel = await this.channelService.getDefaultChannel();
            const adminCtx = new RequestContext({
                apiType: 'admin',
                isAuthorized: true,
                authorizedAsOwnerOnly: false,
                channel: defaultChannel,
                languageCode: ctx.languageCode || 'fr',
            });
            const stockLocations = await this.stockLocationService.findAll(adminCtx);
            const vendorStockLocation = stockLocations.items.find((sl: any) => sl.name === `${vendor.name} Stock`);
            
            if (vendorStockLocation && variantId) {
                const numVariantId = Number(variantId);
                const pvRepo = this.connection.getRepository(ctx, ProductVariant);
                await pvRepo.query(`
                    INSERT INTO stock_level ("productVariantId", "stockLocationId", "stockOnHand", "stockAllocated")
                    VALUES ($1::integer, $2::integer, $3, 0)
                    ON CONFLICT ("productVariantId", "stockLocationId")
                    DO UPDATE SET "stockOnHand" = EXCLUDED."stockOnHand"
                `, [numVariantId, Number(vendorStockLocation.id), input.stock || 0]).catch((err: any) => Logger.error(`stock insert error: ${err?.message || err}`, 'SellerOfferService', err?.stack));
                Logger.debug(`Synced stock of ${input.stock} for variant ${variantId} in location ${vendorStockLocation.name}`, 'SellerOfferService');
            }
        } catch (stockErr: any) {
            Logger.error(`Failed to sync stock level with Vendure StockLocation: ${stockErr?.message || stockErr}`, 'SellerOfferService', stockErr?.stack);
        }

        this.offersCache.clear();
        return savedOffer;
    }

    /**
     * Disables (and removes from the storefront index) every given variant that has NO seller offer left.
     * Only call it with variants whose offer has just been removed.
     */
    async disableVariantsWithoutOffers(variantIds: number[]): Promise<void> {
        const ids = (variantIds || []).filter(n => Number.isFinite(n) && n > 0);
        if (ids.length === 0) return;
        try {
            const rows = await this.connection.rawConnection.query(
                `UPDATE product_variant SET enabled = false, "updatedAt" = NOW()
                 WHERE id = ANY($1::int[])
                   AND NOT EXISTS (SELECT 1 FROM seller_offer so WHERE so."productVariantId" = product_variant.id)
                 RETURNING id`,
                [ids]
            );
            const disabledRows = Array.isArray(rows?.[0]) ? rows[0] : (rows || []);
            const disabledIds: number[] = disabledRows.map((r: any) => Number(r.id)).filter(Boolean);
            if (disabledIds.length > 0) {
                await this.connection.rawConnection.query(
                    `UPDATE search_index_item SET "enabled" = false, "inStock" = false WHERE "productVariantId" = ANY($1::int[])`,
                    [disabledIds]
                ).catch(() => null);
            }
        } catch (err: any) {
            Logger.error(`disableVariantsWithoutOffers failed: ${err?.message || err}`, 'SellerOfferService', err?.stack);
        }
        this.offersCache.clear();
    }

    async deleteOffer(ctx: RequestContext, vendor: Vendor, variantId: string): Promise<boolean> {
        const repo = this.connection.getRepository(ctx, SellerOffer);
        const offer = await repo.findOne({
            where: {
                vendor: { id: vendor.id },
                productVariant: { id: variantId }
            }
        });

        if (!offer) return false;

        await repo.remove(offer);

        // The vendor's last offer is gone: the variant must not stay buyable (nor be re-enabled
        // as a "native" variant by the next search sync).
        await this.disableVariantsWithoutOffers([Number(variantId)]);

        // Reset stock level to 0 in vendor's stock location
        try {
            const defaultChannel = await this.channelService.getDefaultChannel();
            const adminCtx = new RequestContext({
                apiType: 'admin',
                isAuthorized: true,
                authorizedAsOwnerOnly: false,
                channel: defaultChannel,
                languageCode: ctx.languageCode || 'fr',
            });
            const stockLocations = await this.stockLocationService.findAll(adminCtx);
            const vendorStockLocation = stockLocations.items.find((sl: any) => sl.name === `${vendor.name} Stock`);
            
            if (vendorStockLocation) {
                const variant = await this.connection.getRepository(adminCtx, ProductVariant).findOne({ where: { id: variantId } });
                const validSku = variant?.sku && String(variant.sku).trim() !== '' ? String(variant.sku).trim() : `VND-OFFER-${variantId}`;
                await this.productVariantService.update(adminCtx, [
                    {
                        id: variantId,
                        sku: validSku,
                        stockLevels: [
                            {
                                stockLocationId: vendorStockLocation.id,
                                stockOnHand: 0,
                            }
                        ]
                    }
                ]);
            }
        } catch (err: any) {
            Logger.error(`Failed to clear stock level on delete: ${err?.message || err}`, 'SellerOfferService', err?.stack);
        }

        this.offersCache.clear();
        return true;
    }
}
