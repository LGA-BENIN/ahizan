import { OptionGroupGovernanceService } from './option-group-governance.service';
import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import {
    TransactionalConnection,
    ListQueryBuilder,
    RequestContext,
    ListQueryOptions,
    PaginatedList,
    Product,
    Order,
    OrderLine,
    EventBus,
    Asset,
    User,
    RoleService,
    PasswordCipher,
    Permission,
    NativeAuthenticationMethod,
    AssetService,
    Role,
    Channel,
    Seller,
    Administrator,
    Customer,
    UserInputError,
    EntityHydrator,
    ProductService,
    ProductVariantService,
    ProductVariant,
    ProductOption,
    ProductEvent,
    OrderService,
    ChannelService,
    SellerService,
    AdministratorService,
    StockLocationService,
    Fulfillment,
    FulfillmentStateTransitionEvent,
    Logger,
} from '@vendure/core';
import { Vendor, VendorStatus } from '../entities/vendor.entity';
import { SellerOffer, ProductCondition, DeliveryTimeUnit } from '../entities/seller-offer.entity';
import { WithdrawalRequest, WithdrawalStatus } from '../entities/withdrawal-request.entity';
import { PlatformSettings } from '../entities/platform-settings.entity';
import { VendorEvent, FundsReleasedEvent, WithdrawalEvent } from '../events/vendor-event';
import { RegistrationField } from '../../page-inscription/entities/registration-field.entity';
import { IsNull, In } from 'typeorm';
import { NotificationsService } from '../../notifications/notifications.service';
import { ReplacementEngineService } from './replacement-engine.service';

@Injectable()
export class VendorService implements OnApplicationBootstrap {
    constructor(
        private connection: TransactionalConnection,
        private listQueryBuilder: ListQueryBuilder,
        private eventBus: EventBus,
        private roleService: RoleService,
        private passwordCipher: PasswordCipher,
        private assetService: AssetService,
        private entityHydrator: EntityHydrator,
        private productService: ProductService,
        private productVariantService: ProductVariantService,
        private orderService: OrderService,
        private notificationsService: NotificationsService,
        private channelService: ChannelService,
        private sellerService: SellerService,
        private administratorService: AdministratorService,
        private stockLocationService: StockLocationService,
        private replacementEngineService: ReplacementEngineService,
        private optionGroupGovernanceService: OptionGroupGovernanceService,
    ) { }

    private vendorProductsCache = new Map<string, { products: any[]; timestamp: number }>();
    private marketCoordsCache: { data: Map<number, { lat: number; lng: number }>; expiresAt: number } | null = null;
    private zoneCoordsCache: { data: Map<number, { lat: number; lng: number }>; expiresAt: number } | null = null;

    invalidateVendorProductsCache(vendorId?: string) {
        if (vendorId) {
            this.vendorProductsCache.delete(String(vendorId));
        } else {
            this.vendorProductsCache.clear();
        }
    }

    async findAll(
        ctx: RequestContext,
        options?: ListQueryOptions<Vendor>,
        latitude?: number,
        longitude?: number,
        marketId?: string,
        locationId?: string,
        radiusKm?: number,
        search?: string,
    ): Promise<PaginatedList<Vendor>> {
        const useSpatialSorting = latitude !== undefined || longitude !== undefined || marketId !== undefined || locationId !== undefined;

        const qbOptions = { ...options };
        if (useSpatialSorting) {
            delete qbOptions.skip;
            delete qbOptions.take;
        }

        // Only load essential storefront display relations (avoid heavy KYC files rccm/ifu/idCard)
        const qb = this.listQueryBuilder.build(Vendor, qbOptions, {
            ctx,
            relations: ['logo', 'coverImage'],
        });

        if (search && search.trim().length > 0) {
            const term = `%${search.trim()}%`;
            qb.andWhere(
                '(vendor.name ILIKE :globalSearch OR vendor.email ILIKE :globalSearch OR vendor."phoneNumber" ILIKE :globalSearch OR vendor.zone ILIKE :globalSearch)',
                { globalSearch: term }
            );
        }

        const [items, totalItems] = await qb.getManyAndCount();

        if (!useSpatialSorting) {
            return { items, totalItems };
        }

        const getDistance = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
            const R = 6371e3; // meters
            const phi1 = (lat1 * Math.PI) / 180;
            const phi2 = (lat2 * Math.PI) / 180;
            const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
            const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

            const a =
                Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
                Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

            return R * c;
        };

        // Cache market and zone coordinates in memory (5 min TTL) to avoid hitting DB on every single request
        const now = Date.now();
        let marketCoordsMap = this.marketCoordsCache?.data;
        if (!marketCoordsMap || now > (this.marketCoordsCache?.expiresAt || 0)) {
            marketCoordsMap = new Map<number, { lat: number; lng: number }>();
            try {
                const rawMarkets = await this.connection.rawConnection.query(
                    `SELECT id, "centerLatitude", "centerLongitude" FROM market WHERE "centerLatitude" IS NOT NULL AND "centerLongitude" IS NOT NULL`
                );
                if (Array.isArray(rawMarkets)) {
                    for (const m of rawMarkets) {
                        marketCoordsMap.set(Number(m.id), { lat: Number(m.centerLatitude), lng: Number(m.centerLongitude) });
                    }
                }
                this.marketCoordsCache = { data: marketCoordsMap, expiresAt: now + 300000 };
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }
        }

        let zoneCoordsMap = this.zoneCoordsCache?.data;
        if (!zoneCoordsMap || now > (this.zoneCoordsCache?.expiresAt || 0)) {
            zoneCoordsMap = new Map<number, { lat: number; lng: number }>();
            try {
                const rawZones = await this.connection.rawConnection.query(
                    `SELECT id, "centerLatitude", "centerLongitude" FROM geo_zone WHERE "centerLatitude" IS NOT NULL AND "centerLongitude" IS NOT NULL`
                );
                if (Array.isArray(rawZones)) {
                    for (const z of rawZones) {
                        zoneCoordsMap.set(Number(z.id), { lat: Number(z.centerLatitude), lng: Number(z.centerLongitude) });
                    }
                }
                this.zoneCoordsCache = { data: zoneCoordsMap, expiresAt: now + 300000 };
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }
        }

        const getVendorCoords = (v: Vendor): { lat: number; lng: number } | null => {
            if (v.latitude !== null && v.longitude !== null && v.latitude !== undefined && v.longitude !== undefined && !isNaN(Number(v.latitude)) && !isNaN(Number(v.longitude))) {
                return { lat: Number(v.latitude), lng: Number(v.longitude) };
            }
            if (v.physicalMarketId && marketCoordsMap.has(Number(v.physicalMarketId))) {
                return marketCoordsMap.get(Number(v.physicalMarketId))!;
            }
            if (v.locationId && zoneCoordsMap.has(Number(v.locationId))) {
                return zoneCoordsMap.get(Number(v.locationId))!;
            }
            return null;
        };

        let filteredItems: Vendor[] = [...items];

        if (marketId) {
            filteredItems = filteredItems.filter((v: Vendor) => 
                v.physicalMarketId?.toString() === marketId.toString() ||
                (v.marketIds && Array.isArray(v.marketIds) && v.marketIds.some((id: any) => id?.toString() === marketId.toString()))
            );
        }

        let zoneLat: number | undefined = undefined;
        let zoneLng: number | undefined = undefined;
        let matchingLocationIds = new Set<string>();
        let matchingMarketIds = new Set<string>();

        if (locationId) {
            const locIdStr = locationId.toString();
            matchingLocationIds.add(locIdStr);
            try {
                const zoneRow = await this.connection.rawConnection.query(
                    `SELECT "centerLatitude", "centerLongitude" FROM geo_zone WHERE id = $1`,
                    [Number(locationId)]
                );
                if (zoneRow && zoneRow[0]) {
                    if (zoneRow[0].centerLatitude != null && zoneRow[0].centerLongitude != null) {
                        zoneLat = Number(zoneRow[0].centerLatitude);
                        zoneLng = Number(zoneRow[0].centerLongitude);
                    }
                }

                const zones = await this.connection.rawConnection.query(
                    `WITH RECURSIVE subzones AS (
                        SELECT id FROM geo_zone WHERE id = $1
                        UNION ALL
                        SELECT gz.id FROM geo_zone gz INNER JOIN subzones sz ON gz."parentId" = sz.id
                    ),
                    parentzones AS (
                        SELECT "parentId" AS id FROM geo_zone WHERE id = $1 AND "parentId" IS NOT NULL
                        UNION ALL
                        SELECT gz."parentId" AS id FROM geo_zone gz INNER JOIN parentzones pz ON gz.id = pz.id WHERE gz."parentId" IS NOT NULL
                    )
                    SELECT id FROM subzones UNION SELECT id FROM parentzones WHERE id IS NOT NULL`,
                    [Number(locationId)]
                );
                if (zones && Array.isArray(zones)) {
                    zones.forEach((z: any) => matchingLocationIds.add(z.id.toString()));
                }

                // Also find markets belonging to this zone
                const zoneMarkets = await this.connection.rawConnection.query(
                    `SELECT id FROM market WHERE "geoZoneId" = ANY($1::int[])`,
                    [Array.from(matchingLocationIds).map(Number).filter(n => !isNaN(n))]
                );
                if (zoneMarkets && Array.isArray(zoneMarkets)) {
                    zoneMarkets.forEach((m: any) => matchingMarketIds.add(m.id.toString()));
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }
        }

        const effectiveLat = latitude !== undefined ? Number(latitude) : zoneLat;
        const effectiveLng = longitude !== undefined ? Number(longitude) : zoneLng;
        const hasEffectiveGps = effectiveLat !== undefined && effectiveLng !== undefined;
        const maxDistanceMeters = (radiusKm !== undefined && Number(radiusKm) > 0 ? Number(radiusKm) : 15) * 1000;

        if (locationId) {
            // Zone / City / Neighborhood matching
            filteredItems = filteredItems.filter((v: Vendor) => {
                // 1. Direct or recursive subzone match
                if (v.locationId && matchingLocationIds.has(v.locationId.toString())) return true;
                if (v.physicalMarketId && matchingMarketIds.has(v.physicalMarketId.toString())) return true;

                // 2. Spatial proximity fallback to the zone center (within max(radiusKm, 15km))
                if (hasEffectiveGps) {
                    const coords = getVendorCoords(v);
                    if (coords) {
                        const effectiveRadius = Math.max(maxDistanceMeters, 15000);
                        const dist = getDistance(effectiveLat, effectiveLng, coords.lat, coords.lng);
                        return dist <= effectiveRadius;
                    }
                }
                return false;
            });
        } else if (hasEffectiveGps) {
            // Pure GPS mode (no specific zone/market selected): strict radius
            filteredItems = filteredItems.filter((v: Vendor) => {
                const coords = getVendorCoords(v);
                if (coords) {
                    const dist = getDistance(effectiveLat, effectiveLng, coords.lat, coords.lng);
                    return dist <= maxDistanceMeters;
                }
                return false;
            });
        }

        const sortedItems = filteredItems.sort((a: Vendor, b: Vendor) => {
            if (marketId) {
                const aIsResident = a.physicalMarketId?.toString() === marketId.toString();
                const bIsResident = b.physicalMarketId?.toString() === marketId.toString();
                if (aIsResident && !bIsResident) return -1;
                if (!aIsResident && bIsResident) return 1;
            }

            if (hasEffectiveGps) {
                const aCoords = getVendorCoords(a);
                const bCoords = getVendorCoords(b);

                if (aCoords && !bCoords) return -1;
                if (!aCoords && bCoords) return 1;

                if (aCoords && bCoords) {
                    const distA = getDistance(effectiveLat, effectiveLng, aCoords.lat, aCoords.lng);
                    const distB = getDistance(effectiveLat, effectiveLng, bCoords.lat, bCoords.lng);
                    if (distA !== distB) {
                        return distA - distB;
                    }
                }
            }

            if (marketId) {
                const aHasSecondary = a.marketIds?.some((id: any) => id?.toString() === marketId.toString());
                const bHasSecondary = b.marketIds?.some((id: any) => id?.toString() === marketId.toString());
                if (aHasSecondary && !bHasSecondary) return -1;
                if (!aHasSecondary && bHasSecondary) return 1;
            }

            return 0;
        });

        const skip = options?.skip || 0;
        const take = options?.take || 10;
        const paginatedItems = sortedItems.slice(skip, skip + take);

        return {
            items: paginatedItems,
            totalItems: sortedItems.length,
        };
    }

    findOne(ctx: RequestContext, id: string): Promise<Vendor | null> {
        return this.connection.getRepository(ctx, Vendor).findOne({
            where: { id },
            relations: ['logo', 'coverImage', 'user', 'rccmFile', 'ifuFile', 'idCardFile']
        });
    }

    async findByUserId(ctx: RequestContext, userId: string): Promise<Vendor | null> {
        const vendors = await this.connection.getRepository(ctx, Vendor).find({
            where: { user: { id: userId } },
            relations: ['logo', 'coverImage', 'user', 'rccmFile', 'ifuFile', 'idCardFile'],
            order: { createdAt: 'ASC' }
        });
        if (!vendors || vendors.length === 0) return null;
        // Prioritize APPROVED vendor profile if multiple exist
        const approved = vendors.find(v => v.status === VendorStatus.APPROVED);
        return approved || vendors[0];
    }

    /**
     * Creates a minimal "shell" Vendor record linked to an existing user account.
     * Used when a Client wants to add the Vendor role without creating a new account.
     * The vendor will be in PENDING status and must complete onboarding.
     */
    async createVendorShellForExistingUser(ctx: RequestContext, userId: string): Promise<Vendor> {
        const existing = await this.findByUserId(ctx, userId);
        if (existing) {
            Logger.info(`createVendorShellForExistingUser: Vendor profile already exists for user ${userId} (Vendor ID: ${existing.id})`, 'VendorService');
            return existing;
        }

        const adminCtx = await this.getSuperAdminContext(ctx);
        const user = await this.connection.getRepository(adminCtx, User).findOne({
            where: { id: userId },
        });
        if (!user) {
            throw new Error(`User ${userId} not found`);
        }

        const timestamp = Date.now();
        const vendor = new Vendor();
        vendor.name = `Boutique ${timestamp}`;
        vendor.email = user.identifier;
        vendor.status = VendorStatus.PENDING;
        (vendor as any).user = { id: userId };

        const saved = await this.connection.getRepository(adminCtx, Vendor).save(vendor);
        return saved;
    }

    async findOrdersForVendor(ctx: RequestContext, vendorId: string, options?: any): Promise<PaginatedList<Order>> {
        const skip = options?.skip || 0;
        const take = options?.take || 50;
        const numericVendorId = Number(vendorId);

        let orderIds: string[] = [];
        let totalItems = 0;

        const vendor = await this.findOne(ctx, vendorId);
        const vendorChannelId = vendor?.channelId || 0;

        try {
            const rawResults = await this.connection.rawConnection.query(
                `SELECT DISTINCT o.id 
                 FROM "order" o
                 LEFT JOIN order_line ol ON ol."orderId" = o.id
                 LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
                 LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
                 LEFT JOIN product p ON pv."productId" = p.id
                 LEFT JOIN order_channels_channel occ ON occ."orderId" = o.id
                 WHERE o."aggregateOrderId" IS NULL
                   AND o.state NOT IN ('Cancelled', 'Draft', 'AddingItems')
                    AND (
                      (o."customFieldsVendorid" = $1 AND COALESCE(o."customFieldsSellerstatus", '') != 'reassigned_to_other')
                      OR (
                          (
                              ol."customFieldsAssignedvendorid" = $1
                              OR (
                                  ol."customFieldsAssignedvendorid" IS NULL
                                  AND (
                                      (ol."sellerChannelId" IS NOT NULL AND ol."sellerChannelId" = $2)
                                      OR (ol."sellerChannelId" IS NULL AND (occ."channelId" = $2 OR p."customFieldsVendorid" = $1))
                                  )
                              )
                          )
                          AND COALESCE(ol."customFieldsSellerstatus", '') != 'reassigned_to_other'
                      )
                    )
                  ORDER BY o.id DESC`,
                [numericVendorId, vendorChannelId]
            );
            const allIds = rawResults.map((r: any) => String(r.id));
            totalItems = allIds.length;
            orderIds = allIds.slice(skip, skip + take);
        } catch (err) {
            Logger.error(`${'[findOrdersForVendor] Raw SQL query error:'} ${err instanceof Error ? err.message : String(err)}`, 'VendorService', err instanceof Error ? err.stack : undefined);
        }

        if (orderIds.length === 0) {
            return { items: [], totalItems: 0 };
        }

        const orders = await this.connection.getRepository(ctx, Order).find({
            where: { id: In(orderIds) },
            relations: [
                'lines', 
                'lines.productVariant', 
                'lines.productVariant.translations',
                'lines.productVariant.featuredAsset',
                'lines.productVariant.product', 
                'lines.productVariant.product.featuredAsset',
                'customer',
                'customer.user',
                'shippingLines',
                'surcharges',
                'promotions',
                'channels'
            ],
            order: { createdAt: 'DESC' }
        });

        // Ensure surcharges array is initialized for Order tax and total getters
        for (const order of orders as any[]) {
            order.surcharges = order.surcharges || [];
        }

        // Fetch exact line -> vendor assignments and seller statuses via raw SQL
        let rawLineRows: any[] = [];
        try {
            rawLineRows = await this.connection.rawConnection.query(`
                SELECT ol.id as line_id, ol."orderId" as order_id,
                       COALESCE(ol."customFieldsAssignedvendorid", vc.id, p."customFieldsVendorid") as vendor_id,
                       ol."customFieldsSellerstatus" as seller_status,
                       ol."sellerChannelId" as seller_channel_id
                FROM order_line ol
                LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
                LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
                LEFT JOIN product p ON pv."productId" = p.id
                WHERE ol."orderId" = ANY($1::int[])
            `, [orderIds.map(id => Number(id))]);
        } catch (e) {
            Logger.error(`${'[findOrdersForVendor] Raw line mapping error:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
        }

        const lineMap = new Map<string, any>();
        for (const row of rawLineRows) {
            lineMap.set(String(row.line_id), row);
        }

        // Map sellerStatus, adminStatus and isVendorPaid specifically for this vendor if recorded in vendorStatuses JSON
        const mappedOrders = orders.map((order: any) => {
            let vMap: Record<string, any> = {};
            try {
                if (order.customFields?.vendorStatuses) {
                    vMap = JSON.parse(order.customFields.vendorStatuses);
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }

            const vendorSpecific = vMap[String(vendorId)];

            // Filter lines strictly for this vendor (support main products and greffés variants)
            const vendorLines = (order.lines || []).filter((l: any) => {
                const rawLine = lineMap.get(String(l.id));
                const lineVendorId = rawLine ? rawLine.vendor_id : (l.customFields?.assignedVendor?.id || (l as any).customFieldsAssignedvendorid || l.productVariant?.product?.customFields?.vendor?.id);
                const sellerStatus = (rawLine ? rawLine.seller_status : (l.customFields?.sellerStatus || (l as any).customFieldsSellerstatus)) || 'pending';

                l.customFields = {
                    ...(l.customFields || {}),
                    sellerStatus,
                    assignedVendor: lineVendorId ? { id: String(lineVendorId) } : undefined
                };

                if (sellerStatus === 'reassigned_to_other') return false;

                const matchesVendor = lineVendorId
                    ? String(lineVendorId) === String(vendorId)
                    : (vendorChannelId && Number(rawLine?.seller_channel_id || l.sellerChannelId) === Number(vendorChannelId));

                return matchesVendor;
            });

            // Recalculate totals and vendor-specific commission strictly for this vendor's ACTIVE VALID lines only
            const isOrderAdvanced = ['Shipped', 'Delivered', 'Cancelled'].includes(order.state) ||
                ['shipped', 'delivered', 'cancelled', 'in_transit'].includes(order.customFields?.adminStatus || '') ||
                ['shipped', 'delivered', 'cancelled', 'in_transit'].includes(vendorSpecific?.adminStatus || '');

            const validVendorLines = vendorLines.filter((l: any) => {
                const s = l.customFields?.sellerStatus || (l as any).customFieldsSellerstatus || 'pending';
                if (s === 'refused' || s === 'rejected' || s === 'reassigning' || s === 'reassigned_to_other' || s === 'cancelled' || s === 'customer_cancelled') return false;
                if (isOrderAdvanced && s === 'pending') return false;
                return Number(l.quantity) > 0;
            });
            const vendorSubTotal = validVendorLines.reduce((sum: number, l: any) => sum + (l.linePrice || ((l.unitPrice || 0) * l.quantity) || 0), 0);
            const vendorTotalWithTax = validVendorLines.reduce((sum: number, l: any) => sum + (l.linePriceWithTax || ((l.unitPriceWithTax || 0) * l.quantity) || 0), 0);
            const commissionRate = (order.customFields?.commissionRate !== undefined && order.customFields?.commissionRate !== null)
                ? Number(order.customFields.commissionRate)
                : 10;
            const vendorCommissionAmount = Math.round((vendorTotalWithTax * commissionRate) / 100);

            // Populate both entity fields and customFields object with vendor-specific values
            (order as any).customFieldsCommissionamount = vendorCommissionAmount;
            (order as any).customFieldsCommissionAmount = vendorCommissionAmount;
            (order as any).customFieldsCommissionrate = commissionRate;
            (order as any).customFieldsCommissionRate = commissionRate;

            if (vendorSpecific) {
                return {
                    ...order,
                    subTotal: vendorSubTotal,
                    totalWithTax: vendorTotalWithTax,
                    total: vendorTotalWithTax,
                    lines: vendorLines,
                    customFields: {
                        ...order.customFields,
                        sellerStatus: vendorSpecific.sellerStatus || (order.customFields as any)?.sellerStatus || 'pending',
                        adminStatus: vendorSpecific.adminStatus || (order.customFields as any)?.adminStatus || 'pending',
                        isVendorPaid: vendorSpecific.isPaid !== undefined ? Boolean(vendorSpecific.isPaid) : Boolean(order.customFields?.isVendorPaid),
                        paymentStatus: vendorSpecific.paymentStatus || order.customFields?.paymentStatus || 'PENDING',
                        commissionAmount: vendorCommissionAmount,
                        commissionRate: commissionRate,
                    }
                };
            }
            return {
                ...order,
                subTotal: vendorSubTotal,
                totalWithTax: vendorTotalWithTax,
                total: vendorTotalWithTax,
                lines: vendorLines,
                customFields: {
                    ...order.customFields,
                    sellerStatus: (order.customFields as any)?.sellerStatus || 'pending',
                    adminStatus: (order.customFields as any)?.adminStatus || 'pending',
                    paymentStatus: order.customFields?.paymentStatus || 'PENDING',
                    commissionAmount: vendorCommissionAmount,
                    commissionRate: commissionRate,
                }
            };
        }).filter((o: any) => o.lines && o.lines.length > 0);

        return {
            items: mappedOrders,
            totalItems: mappedOrders.length
        };
    }

    async findOrderForVendor(ctx: RequestContext, vendorId: string, orderId: string): Promise<Order | null> {
        const numericVendorId = Number(vendorId);
        const vendor = await this.findOne(ctx, vendorId);
        const vendorChannelId = vendor?.channelId || 0;

        const order = await this.connection.getRepository(ctx, Order).findOne({
            where: { id: orderId },
            relations: [
                'lines',
                'lines.productVariant',
                'lines.productVariant.translations',
                'lines.productVariant.product',
                'lines.productVariant.product.featuredAsset',
                'lines.productVariant.featuredAsset',
                'customer',
                'customer.user',
                'shippingLines',
                'fulfillments',
                'fulfillments.lines',
                'fulfillments.lines.orderLine',
                'payments',
                'surcharges',
                'promotions',
                'channels'
            ]
        });

        if (!order) return null;

        (order as any).surcharges = order.surcharges || [];

        // Fetch exact line -> vendor assignments and seller statuses via raw SQL
        let rawLineRows: any[] = [];
        try {
            rawLineRows = await this.connection.rawConnection.query(`
                SELECT ol.id as line_id, ol."orderId" as order_id,
                       COALESCE(ol."customFieldsAssignedvendorid", vc.id, p."customFieldsVendorid") as vendor_id,
                       ol."customFieldsSellerstatus" as seller_status,
                       ol."sellerChannelId" as seller_channel_id
                FROM order_line ol
                LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
                LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
                LEFT JOIN product p ON pv."productId" = p.id
                WHERE ol."orderId" = $1::int
            `, [Number(orderId)]);
        } catch (e) {
            Logger.error(`${'[findOrderForVendor] Raw line mapping error:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
        }

        const lineMap = new Map<string, any>();
        for (const row of rawLineRows) {
            lineMap.set(String(row.line_id), row);
        }

        // Filter lines that belong strictly to this vendor and are NOT reassigned
        const vendorLines = (order.lines || []).filter((l: any) => {
            const rawLine = lineMap.get(String(l.id));
            const lineVendorId = rawLine ? rawLine.vendor_id : (l.customFields?.assignedVendor?.id || (l as any).customFieldsAssignedvendorid || l.productVariant?.product?.customFields?.vendor?.id);
            const sellerStatus = (rawLine ? rawLine.seller_status : (l.customFields?.sellerStatus || (l as any).customFieldsSellerstatus)) || 'pending';

            l.customFields = {
                ...(l.customFields || {}),
                sellerStatus,
                assignedVendor: lineVendorId ? { id: String(lineVendorId) } : undefined
            };

            if (sellerStatus === 'reassigned_to_other') return false;

            const matchesVendor = lineVendorId
                ? String(lineVendorId) === String(vendorId)
                : (vendorChannelId && Number(rawLine?.seller_channel_id || l.sellerChannelId) === Number(vendorChannelId));

            return matchesVendor;
        });

        const isOverallVendor = String((order.customFields as any)?.vendor?.id || (order as any).customFieldsVendorid) === String(vendorId)
            && ((order.customFields as any)?.sellerStatus !== 'reassigned_to_other' && (order as any).customFieldsSellerstatus !== 'reassigned_to_other');
        if (!isOverallVendor && vendorLines.length === 0) {
            return null;
        }

        let vMap: Record<string, any> = {};
        try {
            if ((order.customFields as any)?.vendorStatuses) {
                vMap = JSON.parse((order.customFields as any).vendorStatuses);
            }
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        const vendorSpecific = vMap[String(vendorId)];

        const isOrderAdvanced = ['Shipped', 'Delivered', 'Cancelled'].includes(order.state) ||
            ['shipped', 'delivered', 'cancelled', 'in_transit'].includes((order.customFields as any)?.adminStatus || '') ||
            ['shipped', 'delivered', 'cancelled', 'in_transit'].includes(vendorSpecific?.adminStatus || '');

        const validVendorLines = vendorLines.filter((l: any) => {
            const s = l.customFields?.sellerStatus || (l as any).customFieldsSellerstatus || 'pending';
            if (s === 'refused' || s === 'rejected' || s === 'reassigning' || s === 'reassigned_to_other' || s === 'cancelled' || s === 'customer_cancelled') return false;
            if (isOrderAdvanced && s === 'pending') return false;
            return Number(l.quantity) > 0;
        });
        const vendorSubTotal = validVendorLines.reduce((sum: number, l: any) => sum + (l.linePrice || ((l.unitPrice || 0) * l.quantity) || 0), 0);
        const vendorTotalWithTax = validVendorLines.reduce((sum: number, l: any) => sum + (l.linePriceWithTax || ((l.unitPriceWithTax || 0) * l.quantity) || 0), 0);
        const commissionRate = ((order.customFields as any)?.commissionRate !== undefined && (order.customFields as any)?.commissionRate !== null)
            ? Number((order.customFields as any).commissionRate)
            : 10;
        const vendorCommissionAmount = Math.round((vendorTotalWithTax * commissionRate) / 100);

        (order as any).customFieldsCommissionamount = vendorCommissionAmount;
        (order as any).customFieldsCommissionAmount = vendorCommissionAmount;
        (order as any).customFieldsCommissionrate = commissionRate;
        (order as any).customFieldsCommissionRate = commissionRate;

        return {
            ...order,
            subTotal: vendorSubTotal,
            totalWithTax: vendorTotalWithTax,
            total: vendorTotalWithTax,
            lines: vendorLines,
            customFields: {
                ...order.customFields,
                sellerStatus: vendorSpecific?.sellerStatus || (order.customFields as any)?.sellerStatus || 'pending',
                adminStatus: vendorSpecific?.adminStatus || (order.customFields as any)?.adminStatus || 'pending',
                paymentStatus: vendorSpecific?.paymentStatus || (order.customFields as any)?.paymentStatus || 'PENDING',
                commissionAmount: vendorCommissionAmount,
                commissionRate: commissionRate,
            }
        } as any;
    }

    async fulfillOrderForVendor(
        ctx: RequestContext,
        vendorId: string,
        orderId: string,
        trackingCode?: string,
        carrier?: string
    ): Promise<{ id: string; state: string; trackingCode?: string; method?: string }> {
        const order = await this.findOrderForVendor(ctx, vendorId, orderId);
        if (!order) {
            throw new Error('Commande introuvable pour ce vendeur.');
        }

        const lines = order.lines || [];
        if (lines.length === 0) {
            throw new Error('Aucune ligne de commande à expédier.');
        }

        // 1. Create fulfillment record
        const fulfillmentRepo = this.connection.getRepository(ctx, Fulfillment);
        const fulfillment = fulfillmentRepo.create({
            state: 'Shipped',
            method: carrier || 'Standard',
            trackingCode: trackingCode || '',
            orders: [order as any],
        });
        const savedFulfillment = await fulfillmentRepo.save(fulfillment);

        // 2. Update vendor status in order JSON
        await this.updateVendorOrderStatus(ctx, orderId, vendorId, 'sellerStatus', 'shipped', true);

        // 3. Update order state to Shipped if appropriate
        try {
            if (order.state === 'PaymentSettled' || order.state === 'PaymentAuthorized') {
                await this.orderService.transitionToState(ctx, orderId, 'Shipped');
            }
        } catch (e) {
            await this.connection.rawConnection.query(
                `UPDATE "order" SET state = 'Shipped', "updatedAt" = NOW() WHERE id = $1`,
                [orderId]
            );
        }

        // 4. Trigger event on EventBus so notification subscriber fires
        this.eventBus.publish(new FulfillmentStateTransitionEvent(
            'Created' as any,
            'Shipped' as any,
            ctx,
            savedFulfillment
        ));

        return {
            id: String(savedFulfillment.id),
            state: 'Shipped',
            trackingCode: trackingCode || '',
            method: carrier || 'Standard',
        };
    }

    async getVendorWalletStats(ctx: RequestContext, vendorId: string): Promise<any> {
        const numericVendorId = Number(vendorId);
        const vendor = await this.findOne(ctx, vendorId);
        const vendorChannelId = vendor?.channelId || 0;

        // Fetch platform default commission rate
        let defaultCommissionRate = 10;
        try {
            const settings = await this.connection.getRepository(ctx, PlatformSettings).findOne({ where: { id: 'platform_settings' } });
            if (settings && typeof settings.defaultCommissionRate === 'number') {
                defaultCommissionRate = settings.defaultCommissionRate;
            }
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        // Fetch all lines belonging to this vendor across valid paid/settled aggregate orders
        let lineRows: any[] = [];
        try {
            lineRows = await this.connection.rawConnection.query(`
                SELECT 
                    ol.id as line_id,
                    ol."orderId" as order_id,
                    ol."listPrice" as list_price,
                    ol.quantity as quantity,
                    (ol."listPrice" * ol.quantity) as line_gross,
                    o."customFieldsCommissionrate" as commission_rate,
                    o."customFieldsVendorstatuses" as vendor_statuses,
                    o."customFieldsPaymentstatus" as global_payment_status,
                    o.state as order_state
                FROM order_line ol
                INNER JOIN "order" o ON ol."orderId" = o.id
                INNER JOIN product_variant pv ON ol."productVariantId" = pv.id
                INNER JOIN product p ON pv."productId" = p.id
                WHERE o."aggregateOrderId" IS NULL
                  AND (
                      ol."customFieldsAssignedvendorid" = $1 
                      OR (
                          ol."customFieldsAssignedvendorid" IS NULL
                          AND (p."customFieldsVendorid" = $1 OR (p."customFieldsVendorid" IS NULL AND ol."sellerChannelId" = $2))
                      )
                  )
                  AND COALESCE(ol."customFieldsSellerstatus", 'pending') IN ('confirmed', 'approved', 'ready_for_pickup')
                  AND ol.quantity > 0
                  AND o.state IN ('PaymentSettled', 'PaymentAuthorized', 'Shipped', 'Delivered')
                ORDER BY o.id DESC
            `, [numericVendorId, vendorChannelId]);
        } catch (err: any) {
            Logger.error(`${'[getVendorWalletStats] Error querying vendor order lines:'} ${err instanceof Error ? err.message : String(err)}`, 'VendorService', err instanceof Error ? err.stack : undefined);
            lineRows = [];
        }

        let totalSales = 0;
        let platformCommission = 0;
        let netEarnings = 0;
        let retirableNetSum = 0;
        let pendingNetSum = 0;
        let paidNetSum = 0;

        for (const row of lineRows) {
            const lineGross = Number(row.line_gross || 0);
            const rate = (row.commission_rate !== null && row.commission_rate !== undefined)
                ? Number(row.commission_rate)
                : defaultCommissionRate;
            const lineComm = Math.round((lineGross * rate) / 100);
            const lineNet = Math.max(0, lineGross - lineComm);

            totalSales += lineGross;
            platformCommission += lineComm;
            netEarnings += lineNet;

            // Determine vendor-specific payment status
            let vMap: Record<string, any> = {};
            try {
                if (row.vendor_statuses) {
                    vMap = typeof row.vendor_statuses === 'string'
                        ? JSON.parse(row.vendor_statuses)
                        : row.vendor_statuses;
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }

            const vendorSpecific = vMap[String(numericVendorId)];
            const status = vendorSpecific?.paymentStatus || row.global_payment_status || 'PENDING';

            if (status === 'RETIRABLE') {
                retirableNetSum += lineNet;
            } else if (status === 'PAID') {
                paidNetSum += lineNet;
            } else {
                pendingNetSum += lineNet;
            }
        }

        // Fetch withdrawals (Approved and Pending)
        const withdrawalRows: { total_approved: string; total_pending: string }[] = await this.connection.rawConnection.query(`
            SELECT 
                COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN amount ELSE 0 END), 0) as total_approved,
                COALESCE(SUM(CASE WHEN status IN ('PENDING', 'PENDING_SECOND_APPROVAL') THEN amount ELSE 0 END), 0) as total_pending
            FROM withdrawal_request
            WHERE "vendorId" = $1
        `, [numericVendorId]);

        const rawWithdrawals = withdrawalRows[0] || { total_approved: '0', total_pending: '0' };
        const totalWithdrawn = parseInt(rawWithdrawals.total_approved, 10);
        const pendingWithdrawalAmount = parseInt(rawWithdrawals.total_pending, 10);

        // Available Balance is the retirable net sum minus pending withdrawal requests
        const availableBalance = Math.max(0, retirableNetSum - pendingWithdrawalAmount);
        const pendingBalance = pendingNetSum;

        return {
            totalSales,
            platformCommission,
            netEarnings,
            availableBalance,
            pendingBalance,
            totalWithdrawn,
            pendingWithdrawalAmount,
            currencyCode: 'XOF',
        };
    }

    async updateVendorOrderStatus(
        ctx: RequestContext,
        orderId: string,
        vendorId: string | undefined,
        statusType: 'sellerStatus' | 'adminStatus',
        newStatus: string,
        cascade: boolean = true
    ): Promise<boolean> {
        const rawOrder = await this.connection.rawConnection.query(
            `SELECT id, "customFieldsSellerstatus", "customFieldsAdminstatus", "customFieldsVendorstatuses", "customFieldsVendorid"
             FROM "order" WHERE id = $1::int LIMIT 1`,
            [Number(orderId)]
        );
        if (!rawOrder || rawOrder.length === 0) {
            throw new Error('Order not found');
        }

        let vMap: Record<string, any> = {};
        try {
            if (rawOrder[0].customFieldsVendorstatuses) {
                vMap = typeof rawOrder[0].customFieldsVendorstatuses === 'string'
                    ? JSON.parse(rawOrder[0].customFieldsVendorstatuses)
                    : rawOrder[0].customFieldsVendorstatuses;
            }
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        const currentAdminStatus = rawOrder[0].customFieldsAdminstatus || '';
        const currentNativeState = rawOrder[0].state || '';

        // Strict Status Hierarchy Lockout:
        if (statusType === 'sellerStatus') {
            if (['shipped', 'in_transit', 'delivered', 'cancelled'].includes(currentAdminStatus) || ['Shipped', 'Delivered', 'Cancelled'].includes(currentNativeState)) {
                throw new Error("Impossible de modifier le statut : cette commande est déjà expédiée, en cours de livraison ou clôturée.");
            }
            if (vendorId && vMap[String(vendorId)]?.sellerStatus === 'reassigned_to_other') {
                throw new Error("Impossible de modifier le statut : cette commande a déjà été réassignée à un autre vendeur.");
            }
        }

        // Collect all vendor IDs present in this order via reliable raw SQL
        const vendorIds = new Set<string>();
        if (rawOrder[0].customFieldsVendorid) {
            vendorIds.add(String(rawOrder[0].customFieldsVendorid));
        }

        const vendorRows = await this.connection.rawConnection.query(
            `SELECT DISTINCT COALESCE(ol."customFieldsAssignedvendorid", p."customFieldsVendorid", o."customFieldsVendorid") as v_id
             FROM order_line ol
             LEFT JOIN "order" o ON ol."orderId" = o.id
             LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
             LEFT JOIN product p ON pv."productId" = p.id
             WHERE ol."orderId" = $1::int`,
            [Number(orderId)]
        );

        for (const r of vendorRows) {
            if (r.v_id) {
                vendorIds.add(String(r.v_id));
            }
        }

        if (vendorId) {
            vendorIds.add(String(vendorId));
            vMap[String(vendorId)] = {
                ...(vMap[String(vendorId)] || {}),
                [statusType]: newStatus,
                updatedAt: new Date().toISOString()
            };
        } else {
            const vIdList = Array.from(vendorIds);
            for (const vId of vIdList) {
                vMap[vId] = {
                    ...(vMap[vId] || {}),
                    [statusType]: newStatus,
                    updatedAt: new Date().toISOString()
                };
            }
        }

        const vIdList = Array.from(vendorIds);
        
        let aggregateSellerStatus = rawOrder[0].customFieldsSellerstatus || 'pending';
        let aggregateAdminStatus = rawOrder[0].customFieldsAdminstatus || 'pending';

        if (vIdList.length > 0) {
            // Only consider ACTIVE vendors (exclude vendors whose items were reassigned to others)
            const activeVendorIds = vIdList.filter(id => vMap[id]?.sellerStatus !== 'reassigned_to_other');
            
            if (activeVendorIds.length > 0) {
                const activeSellerStatuses = activeVendorIds.map(id => vMap[id]?.sellerStatus || 'pending');
                if (activeSellerStatuses.every(s => s === 'ready_for_pickup')) {
                    aggregateSellerStatus = 'ready_for_pickup';
                } else if (activeSellerStatuses.every(s => s === 'confirmed' || s === 'approved' || s === 'ready_for_pickup')) {
                    aggregateSellerStatus = 'confirmed';
                } else if (activeSellerStatuses.some(s => s === 'reassigning' || s === 'refused')) {
                    aggregateSellerStatus = 'reassigning';
                } else {
                    aggregateSellerStatus = 'pending';
                }

                const adminStatuses = activeVendorIds.map(id => vMap[id]?.adminStatus || 'pending');
                if (adminStatuses.every(s => s === 'delivered')) {
                    aggregateAdminStatus = 'delivered';
                } else if (adminStatuses.every(s => s === 'cancelled')) {
                    aggregateAdminStatus = 'cancelled';
                } else if (adminStatuses.some(s => s === 'in_transit')) {
                    aggregateAdminStatus = 'in_transit';
                } else if (adminStatuses.some(s => s === 'shipped')) {
                    aggregateAdminStatus = 'shipped';
                } else {
                    aggregateAdminStatus = 'pending';
                }
            } else {
                aggregateSellerStatus = 'cancelled';
                aggregateAdminStatus = 'cancelled';
            }
        } else {
            if (statusType === 'sellerStatus') aggregateSellerStatus = newStatus;
            if (statusType === 'adminStatus') aggregateAdminStatus = newStatus;
        }

        // Direct SQL update to ensure customFields columns in PostgreSQL are persisted
        try {
            await this.connection.rawConnection.query(
                `UPDATE "order" 
                 SET "customFieldsSellerstatus" = $1,
                     "customFieldsAdminstatus" = $2,
                     "customFieldsVendorstatuses" = $3
                 WHERE id = $4::int`,
                [aggregateSellerStatus, aggregateAdminStatus, JSON.stringify(vMap), Number(orderId)]
            );
        } catch (e) {
            Logger.error(`${'[updateVendorOrderStatus] Failed to update order customFields:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
        }

        // Cascade the status down to the vendor's lines if requested (only when vendorId is specified)
        if (statusType === 'sellerStatus' && cascade) {
            try {
                if (vendorId) {
                    if (newStatus === 'confirmed' || newStatus === 'approved') {
                        await this.connection.rawConnection.query(
                            `UPDATE order_line ol
                             SET "customFieldsSellerstatus" = $1
                             FROM product_variant pv
                             LEFT JOIN product p ON pv."productId" = p.id
                             LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
                             WHERE ol."orderId" = $2::int 
                             AND ol."productVariantId" = pv.id 
                             AND COALESCE(ol."customFieldsAssignedvendorid", vc.id, p."customFieldsVendorid") = $3::int
                             AND COALESCE(ol."customFieldsSellerstatus", '') NOT IN ('refused', 'reassigned_to_other', 'reassigning')`,
                            ['confirmed', Number(orderId), Number(vendorId)]
                        );
                    } else if (newStatus === 'refused') {
                        await this.connection.rawConnection.query(
                            `UPDATE order_line ol
                             SET "customFieldsSellerstatus" = $1
                             FROM product_variant pv
                             LEFT JOIN product p ON pv."productId" = p.id
                             LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
                             WHERE ol."orderId" = $2::int 
                             AND ol."productVariantId" = pv.id 
                             AND COALESCE(ol."customFieldsAssignedvendorid", vc.id, p."customFieldsVendorid") = $3::int
                             AND COALESCE(ol."customFieldsSellerstatus", '') != 'reassigned_to_other'`,
                            ['reassigning', Number(orderId), Number(vendorId)]
                        );
                    }
                }
            } catch (err3) {
                Logger.error(`${'[updateVendorOrderStatus] Failed to cascade sellerStatus to lines:'} ${err3 instanceof Error ? err3.message : String(err3)}`, 'VendorService', err3 instanceof Error ? err3.stack : undefined);
            }
        }

        // Dispatch notifications for ready_for_pickup
        if (statusType === 'sellerStatus' && (newStatus === 'ready_for_pickup' || newStatus === 'shipped')) {
            try {
                const orderRows = await this.connection.rawConnection.query(
                    `SELECT o.code, c."userId" as customer_user_id, v.name as vendor_name 
                     FROM "order" o 
                     LEFT JOIN customer c ON o."customerId" = c.id
                     LEFT JOIN vendor v ON v.id = $2::int
                     WHERE o.id = $1::int LIMIT 1`,
                    [Number(orderId), Number(vendorId || 0)]
                );
                if (orderRows && orderRows.length > 0) {
                    const info = orderRows[0];
                    const vName = info.vendor_name || 'Boutique Vendeur';
                    const oCode = info.code || orderId;

                    // 1. Alert SuperAdmins via in-app & push
                    await this.notificationsService.notifySuperAdmins(ctx, {
                        eventType: 'ORDER_READY_FOR_PICKUP',
                        title: '📦 Colis prêt pour ramassage',
                        body: `Le vendeur "${vName}" a préparé la commande #${oCode}. Le colis est prêt pour collecte logistique.`,
                        actionUrl: `/admin/orders`,
                        channels: ['IN_APP', 'PUSH']
                    });

                    // 2. Alert Customer
                    if (info.customer_user_id) {
                        await this.notificationsService.notify(ctx, {
                            userId: String(info.customer_user_id),
                            eventType: 'ORDER_PREPARED',
                            title: '📦 Colis prêt chez le vendeur !',
                            body: `Votre article chez "${vName}" (Commande #${oCode}) est prêt et en attente de collecte par nos livreurs.`,
                            actionUrl: `/account/orders/${oCode}`,
                            targetRole: 'CUSTOMER',
                            channels: ['IN_APP', 'PUSH']
                        });
                    }
                }
            } catch (notifErr) {
                Logger.error(`${'[updateVendorOrderStatus] Failed to send ready_for_pickup notification:'} ${notifErr instanceof Error ? notifErr.message : String(notifErr)}`, 'VendorService', notifErr instanceof Error ? notifErr.stack : undefined);
            }
        }

        // Trigger native Vendure order transitions if appropriate
        try {
            if (aggregateAdminStatus === 'shipped') {
                await this.orderService.transitionToState(ctx, orderId, 'Shipped').catch(() => null);
            } else if (aggregateAdminStatus === 'delivered') {
                await this.orderService.transitionToState(ctx, orderId, 'Delivered').catch(() => null);
            } else if (aggregateAdminStatus === 'cancelled') {
                await this.orderService.transitionToState(ctx, orderId, 'Cancelled').catch(() => null);
            }
        } catch (stateErr) {
            Logger.error(`${'[updateVendorOrderStatus] Native transition error:'} ${stateErr instanceof Error ? stateErr.message : String(stateErr)}`, 'VendorService', stateErr instanceof Error ? stateErr.stack : undefined);
        }

        return true;
    }

    async updateVendorOrderLineStatus(
        ctx: RequestContext,
        lineId: string,
        vendorId: string,
        newStatus: string
    ): Promise<boolean> {
        // 1. Fetch the OrderLine
        const rawLines = await this.connection.rawConnection.query(
            `SELECT ol.id, ol."orderId", COALESCE(ol."customFieldsAssignedvendorid", vc.id, p."customFieldsVendorid", o."customFieldsVendorid") as vendor_id
             FROM order_line ol
             LEFT JOIN "order" o ON ol."orderId" = o.id
             LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
             LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
             LEFT JOIN product p ON pv."productId" = p.id
             WHERE ol.id = $1::int LIMIT 1`,
            [Number(lineId)]
        );

        if (!rawLines || rawLines.length === 0) {
            throw new Error('Order line not found');
        }

        const line = rawLines[0];

        // 2. Verify ownership
        if (line.vendor_id && String(line.vendor_id) !== String(vendorId)) {
            // Check if vendor has access to this order
            const orderVendorCheck = await this.connection.rawConnection.query(
                `SELECT id FROM "order" WHERE id = $1::int AND "customFieldsVendorid" = $2::int LIMIT 1`,
                [Number(line.orderId), Number(vendorId)]
            );
            if (!orderVendorCheck || orderVendorCheck.length === 0) {
                throw new Error('You do not have permission to update this order line');
            }
        }

        // 3. Update the OrderLine custom field — column is 'customFieldsSellerstatus'
        let resolvedStatus = newStatus;
        if (newStatus === 'refused' || newStatus === 'rejected') {
            resolvedStatus = 'reassigning';
        }

        await this.connection.rawConnection.query(
            `UPDATE order_line SET "customFieldsSellerstatus" = $1 WHERE id = $2::int`,
            [resolvedStatus, Number(lineId)]
        );

        // 4. Send real-time notification to the customer about this line decision
        try {
            const lineInfo = await this.connection.rawConnection.query(
                `SELECT o.code, c."userId" as customer_user_id, pt.name as product_name, v.name as vendor_name
                 FROM order_line ol
                 INNER JOIN "order" o ON ol."orderId" = o.id
                 LEFT JOIN customer c ON o."customerId" = c.id
                 LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
                 LEFT JOIN product p ON pv."productId" = p.id
                 LEFT JOIN product_translation pt ON pt."baseId" = p.id AND pt."languageCode" = 'fr'
                 LEFT JOIN vendor v ON v.id = $2::int
                 WHERE ol.id = $1::int LIMIT 1`,
                [Number(lineId), Number(vendorId || 0)]
            );

            if (lineInfo && lineInfo.length > 0) {
                const info = lineInfo[0];
                const custUserId = info.customer_user_id ? String(info.customer_user_id) : null;
                const prodName = info.product_name || 'Votre article';
                const vName = info.vendor_name || 'Le vendeur partenaire';
                const oCode = info.code || '';

                if (custUserId) {
                    if (newStatus === 'confirmed' || newStatus === 'approved') {
                        await this.notificationsService.notify(ctx, {
                            userId: custUserId,
                            eventType: 'ORDER_LINE_CONFIRMED',
                            title: '✅ Article confirmé',
                            body: `Votre article "${prodName}" a été validé par ${vName} et est en cours de préparation (Commande #${oCode}).`,
                            actionUrl: `/account/orders/${oCode}`,
                            targetRole: 'CUSTOMER',
                            channels: ['IN_APP', 'PUSH']
                        });
                    } else if (newStatus === 'refused' || newStatus === 'rejected') {
                        await this.notificationsService.notify(ctx, {
                            userId: custUserId,
                            eventType: 'ORDER_LINE_REASSIGNING',
                            title: '🔄 Réassignation en cours',
                            body: `L'article "${prodName}" est pris en charge par nos équipes pour réassignation auprès d'un vendeur partenaire (Commande #${oCode}).`,
                            actionUrl: `/account/orders/${oCode}`,
                            targetRole: 'CUSTOMER',
                            channels: ['IN_APP', 'PUSH']
                        });
                    }
                }
            }
        } catch (lineNotifErr) {
            Logger.error(`${'[updateVendorOrderLineStatus] Line notification error:'} ${lineNotifErr instanceof Error ? lineNotifErr.message : String(lineNotifErr)}`, 'VendorService', lineNotifErr instanceof Error ? lineNotifErr.stack : undefined);
        }

        // 5. Check all lines for this vendor in the order to aggregate the vendor suborder status
        const allVendorLines = await this.connection.rawConnection.query(
            `SELECT ol.id, ol."customFieldsSellerstatus"
             FROM order_line ol
             LEFT JOIN "order" o ON ol."orderId" = o.id
             LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
             LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
             LEFT JOIN product p ON pv."productId" = p.id
             WHERE ol."orderId" = $1::int AND COALESCE(ol."customFieldsAssignedvendorid", vc.id, p."customFieldsVendorid", o."customFieldsVendorid") = $2::int`,
            [Number(line.orderId), Number(vendorId)]
        );

        let allConfirmed = true;
        let allRefused = true;
        let allReassigned = true;
        let someRefusedOrReassigning = false;

        for (const l of allVendorLines) {
            const status = l.customFieldsSellerstatus || 'pending';
            if (status !== 'confirmed' && status !== 'approved') allConfirmed = false;
            if (status !== 'refused') allRefused = false;
            if (status !== 'reassigned_to_other') allReassigned = false;
            if (status === 'refused' || status === 'reassigning') someRefusedOrReassigning = true;
        }

        let newVendorStatus = 'pending';
        if (allConfirmed && allVendorLines.length > 0) {
            newVendorStatus = 'confirmed';
        } else if (allRefused && allVendorLines.length > 0) {
            newVendorStatus = 'refused';
        } else if (allReassigned && allVendorLines.length > 0) {
            newVendorStatus = 'reassigned_to_other';
        } else if (someRefusedOrReassigning) {
            newVendorStatus = 'reassigning';
        }

        // 6. Update the vendor suborder status by calling existing method (without cascading)
        await this.updateVendorOrderStatus(ctx, line.orderId, vendorId, 'sellerStatus', newVendorStatus, false);

        return true;
    }

    /**
     * Client accepts order after a vendor cancellation: Removes cancelled vendor's items from order,
     * updates vendorStatuses, and recalculates order total & shipping.
     */
    async acceptOrderWithoutCancelledVendor(ctx: RequestContext, orderId: string, cancelledVendorId: string): Promise<boolean> {
        try {
            const rawOrder = await this.connection.rawConnection.query(
                `SELECT * FROM "order" WHERE id = $1 LIMIT 1`,
                [orderId]
            );
            if (!rawOrder || !rawOrder[0]) throw new Error('Order not found');

            const order = rawOrder[0];

            // 1. Remove order lines belonging to cancelledVendorId
            const rawLines = await this.connection.rawConnection.query(
                `SELECT ol.id, p."customFieldsVendorid" as vendor_id
                 FROM order_line ol
                 JOIN product_variant pv ON ol."productVariantId" = pv.id
                 JOIN product p ON pv."productId" = p.id
                 WHERE ol."orderId" = $1`,
                [orderId]
            );

            const linesToRemove = rawLines.filter((l: any) => String(l.vendor_id) === String(cancelledVendorId));
            for (const line of linesToRemove) {
                await this.connection.rawConnection.query(`DELETE FROM order_line WHERE id = $1`, [line.id]);
            }

            // 2. Update vendorStatuses JSON
            let vMap: Record<string, any> = {};
            try {
                const vsStr = order.customFieldsVendorstatuses || order.customFieldsVendorStatuses || order.customFields?.vendorStatuses;
                if (vsStr) {
                    vMap = typeof vsStr === 'string' ? JSON.parse(vsStr) : vsStr;
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }

            delete vMap[String(cancelledVendorId)];

            // Recalculate aggregate statuses
            const vIdList = Object.keys(vMap);
            let aggregateSellerStatus = 'confirmed';
            let aggregateAdminStatus = 'pending';
            if (vIdList.length > 0) {
                const sellerStatuses = vIdList.map(id => vMap[id]?.sellerStatus || 'pending');
                if (sellerStatuses.every(s => s === 'confirmed')) aggregateSellerStatus = 'confirmed';
                else if (sellerStatuses.every(s => s === 'refused')) aggregateSellerStatus = 'refused';
                else aggregateSellerStatus = 'pending';
            }

            // 3. Recalculate order total from remaining lines
            const remainingLines = await this.connection.rawConnection.query(
                `SELECT SUM("listPrice" * "quantity") as subtotal FROM order_line WHERE "orderId" = $1`,
                [orderId]
            );
            const newSubtotal = Number(remainingLines[0]?.subtotal || 0);
            const shippingFee = Number(order.shippingWithTax || order.shipping || 500);
            const newTotal = newSubtotal + shippingFee;

            try {
                await this.connection.rawConnection.query(
                    `UPDATE "order" 
                     SET "subTotalWithTax" = $1,
                         "subTotal" = $1,
                         "shippingWithTax" = $2,
                         "shipping" = $2,
                         "customFieldsSellerstatus" = $3,
                         "customFieldsAdminstatus" = $4,
                         "customFieldsVendorstatuses" = $5
                     WHERE id = $6`,
                    [newSubtotal, shippingFee, aggregateSellerStatus, aggregateAdminStatus, JSON.stringify(vMap), orderId]
                );
            } catch (err2) {
                Logger.error(`${'[acceptOrderWithoutCancelledVendor] Error updating order:'} ${err2 instanceof Error ? err2.message : String(err2)}`, 'VendorService', err2 instanceof Error ? err2.stack : undefined);
            }

            return true;
        } catch (e) {
            Logger.error(`${'[acceptOrderWithoutCancelledVendor] Error:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
            throw e;
        }
    }

    /**
     * Client accepts order after rejecting items: Removes all items in 'reassigning' state,
     * updates vendorStatuses, and recalculates order total & shipping using geo-engine.
     */
    async continueOrderWithoutReassignedItems(ctx: RequestContext, orderId: string, targetLineId?: string): Promise<boolean> {
        try {
            const rawOrder = await this.connection.rawConnection.query(
                `SELECT * FROM "order" WHERE id = $1 LIMIT 1`,
                [orderId]
            );
            if (!rawOrder || !rawOrder[0]) throw new Error('Order not found');

            const order = rawOrder[0];

            // 1. Fetch vendorStatuses JSON map to identify refused vendors
            let vMap: Record<string, any> = {};
            try {
                const vsStr = order.customFieldsVendorstatuses || order.customFieldsVendorStatuses || order.customFields?.vendorStatuses;
                if (vsStr) {
                    vMap = typeof vsStr === 'string' ? JSON.parse(vsStr) : vsStr;
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }

            const refusedVendorIds = Object.keys(vMap).filter(id => vMap[id]?.sellerStatus === 'refused' || vMap[id]?.sellerStatus === 'reassigning');

            // 2. Remove order lines that are in 'reassigning'/'refused' status or belong to a refused vendor
            const rawLines = await this.connection.rawConnection.query(
                `SELECT ol.id, 
                        COALESCE(ol."customFieldsAssignedvendorid", p."customFieldsVendorid", v.id) as vendor_id, 
                        ol."customFieldsSellerstatus", 
                        ol."sellerChannelId"
                 FROM order_line ol
                 JOIN product_variant pv ON ol."productVariantId" = pv.id
                 JOIN product p ON pv."productId" = p.id
                 LEFT JOIN vendor v ON v."channelId" = ol."sellerChannelId"
                 WHERE ol."orderId" = $1`,
                [orderId]
            );

            const linesToDelete = rawLines.filter((l: any) => {
                if (targetLineId) {
                    return String(l.id) === String(targetLineId);
                }
                return (
                    l.customFieldsSellerstatus === 'reassigning' || 
                    l.customFieldsSellerstatus === 'refused' ||
                    (l.vendor_id && refusedVendorIds.includes(String(l.vendor_id)))
                );
            });

            for (const line of linesToDelete) {
                try {
                    await this.connection.rawConnection.query(`UPDATE stock_movement SET "orderLineId" = NULL WHERE "orderLineId" = $1`, [line.id]);
                } catch (se) {
                    Logger.warn(`Non-fatal error: ${se instanceof Error ? se.message : String(se)}`, 'VendorService');
                }
                await this.connection.rawConnection.query(
                    `UPDATE order_line 
                     SET "customFieldsSellerstatus" = 'cancelled', 
                         "quantity" = 0, 
                         "orderPlacedQuantity" = 0, 
                         "listPrice" = 0,
                         "initialListPrice" = 0
                     WHERE id = $1`, 
                    [line.id]
                );
            }

            // 3. Fetch remaining lines to update order totals and vendor map
            const remainingLines = await this.connection.rawConnection.query(
                `SELECT ol.id, 
                        COALESCE(ol."customFieldsAssignedvendorid", p."customFieldsVendorid", v.id) as vendor_id,
                        ol."customFieldsSellerstatus" as seller_status,
                        ol.quantity,
                        COALESCE(ol."proratedLinePriceWithTax", ol."listPrice" * ol."quantity", 0) as line_total
                 FROM order_line ol
                 JOIN product_variant pv ON ol."productVariantId" = pv.id
                 JOIN product p ON pv."productId" = p.id
                 LEFT JOIN vendor v ON v."channelId" = ol."sellerChannelId"
                 WHERE ol."orderId" = $1 AND ol.quantity > 0 AND COALESCE(ol."customFieldsSellerstatus", '') != 'cancelled'`,
                [orderId]
            );

            // If 0 lines remain, cancel the entire order via native transition
            if (!remainingLines || remainingLines.length === 0) {
                await this.orderService.transitionToState(ctx, orderId, 'Cancelled').catch(err => {
                    Logger.warn(`${'[continueOrderWithoutReassignedItems] Cancel transition warning:'} ${err?.message || err instanceof Error ? err?.message || err.message : String(err?.message || err)}`, 'VendorService');
                });
                await this.connection.rawConnection.query(
                    `UPDATE "order" 
                     SET "customFieldsSellerstatus" = 'refused', 
                         "customFieldsAdminstatus" = 'cancelled', 
                         "totalWithTax" = 0, 
                         "total" = 0, 
                         "subTotalWithTax" = 0, 
                         "subTotal" = 0,
                         "totalQuantity" = 0 
                     WHERE id = $1`,
                    [orderId]
                );
                return true;
            }

            const remainingVendorMap: Record<string, string[]> = {};
            let newSubtotal = 0;
            let newTotalQuantity = 0;
            for (const line of remainingLines) {
                const vId = String(line.vendor_id || 'default');
                if (!remainingVendorMap[vId]) remainingVendorMap[vId] = [];
                remainingVendorMap[vId].push(line.seller_status || 'pending');
                newSubtotal += Number(line.line_total || 0);
                newTotalQuantity += Number(line.quantity || 0);
            }

            // 4. Update vendorStatuses JSON map: update status per remaining vendor, delete dropped vendors
            for (const key of Object.keys(vMap)) {
                if (!remainingVendorMap[key] || remainingVendorMap[key].length === 0) {
                    delete vMap[key];
                }
            }

            for (const key of Object.keys(remainingVendorMap)) {
                if (!vMap[key]) {
                    vMap[key] = { sellerStatus: 'pending', adminStatus: 'pending' };
                }
                const lineStatuses = remainingVendorMap[key];
                if (lineStatuses.every(s => s === 'confirmed')) {
                    vMap[key].sellerStatus = 'confirmed';
                } else if (lineStatuses.some(s => s === 'refused' || s === 'reassigning')) {
                    vMap[key].sellerStatus = 'reassigning';
                } else {
                    vMap[key].sellerStatus = 'pending';
                }
            }

            // Recalculate aggregate statuses
            const vIdList = Object.keys(vMap);
            let aggregateSellerStatus = 'confirmed';
            let aggregateAdminStatus = 'pending';
            if (vIdList.length > 0) {
                const sellerStatuses = vIdList.map(id => vMap[id]?.sellerStatus || 'pending');
                if (sellerStatuses.every(s => s === 'confirmed')) aggregateSellerStatus = 'confirmed';
                else if (sellerStatuses.some(s => s === 'refused' || s === 'reassigning')) aggregateSellerStatus = 'reassigning';
                else aggregateSellerStatus = 'pending';
            }

            // 4. Recalculate Shipping Fee
            const fullOrder = await this.connection.getRepository(ctx, Order).findOne({
                where: { id: orderId as any },
                relations: ['lines', 'lines.productVariant', 'lines.productVariant.product']
            });
            
            let shippingFee = 500;
            if (fullOrder) {
                if (!fullOrder.shippingAddress) {
                    try {
                        const addrDataStr = order.shippingAddress;
                        fullOrder.shippingAddress = typeof addrDataStr === 'string' ? JSON.parse(addrDataStr) : addrDataStr;
                    } catch (e) {
                        Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
                    }
                }
                const geoEngineShippingCalculator = require('../../geo-engine/shipping/geo-engine-shipping.calculator').geoEngineShippingCalculator;
                try {
                    const result = await geoEngineShippingCalculator.calculate(ctx, fullOrder, []);
                    if (result && typeof result.priceWithTax === 'number') {
                        shippingFee = result.priceWithTax;
                    }
                } catch (calcErr) {
                    Logger.error(`${'[continueOrderWithoutReassignedItems] Geo shipping calc failed, fallback to 500:'} ${calcErr instanceof Error ? calcErr.message : String(calcErr)}`, 'VendorService', calcErr instanceof Error ? calcErr.stack : undefined);
                }
            }

            const newTotal = newSubtotal + shippingFee;

            // 5. Update the Order
            try {
                await this.connection.rawConnection.query(
                    `UPDATE "order" 
                     SET "subTotalWithTax" = $1,
                         "subTotal" = $1,
                         "shippingWithTax" = $2,
                         "shipping" = $2,
                         "totalWithTax" = $3,
                         "total" = $3,
                         "totalQuantity" = $4,
                         "customFieldsSellerstatus" = $5,
                         "customFieldsAdminstatus" = $6,
                         "customFieldsVendorstatuses" = $7
                     WHERE id = $8`,
                    [newSubtotal, shippingFee, newTotal, newTotalQuantity, aggregateSellerStatus, aggregateAdminStatus, JSON.stringify(vMap), orderId]
                );
            } catch (err2) {
                Logger.error(`${'[continueOrderWithoutReassignedItems] Error updating order:'} ${err2 instanceof Error ? err2.message : String(err2)}`, 'VendorService', err2 instanceof Error ? err2.stack : undefined);
            }

            // 6. Notify Super Admins
            try {
                const custRows = await this.connection.rawConnection.query(
                    `SELECT c."firstName", c."lastName", c."emailAddress" FROM customer c WHERE c.id = $1 LIMIT 1`,
                    [order.customerId]
                );
                const custName = custRows && custRows[0] ? `${custRows[0].firstName || ''} ${custRows[0].lastName || ''}`.trim() || custRows[0].emailAddress : 'Le client';
                await this.notificationsService.notifySuperAdmins(ctx, {
                    eventType: 'ORDER_LINE_CANCELLED_BY_CUSTOMER',
                    title: '🚫 Article annulé par le client',
                    body: `${custName} a choisi de continuer la commande #${order.code} sans l'article refusé. L'article est retiré de la commande.`,
                    actionUrl: `/admin/orders`,
                    channels: ['IN_APP', 'PUSH']
                });
            } catch (notifErr) {
                Logger.warn(`${'[continueOrderWithoutReassignedItems] Admin notification error:'} ${notifErr instanceof Error ? notifErr.message : String(notifErr)}`, 'VendorService');
            }

            return true;
        } catch (e) {
            Logger.error(`${'[continueOrderWithoutReassignedItems] Error:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
            throw e;
        }
    }

    async reassignVendorSubOrder(ctx: RequestContext, orderId: string, oldVendorId: string, newVendorId: string): Promise<boolean> {
        try {
            const oldVendor = await this.findOne(ctx, oldVendorId);
            const oldVendorChannelId = oldVendor?.channelId;

            // 1. Find all order lines belonging to oldVendorId
            const rawLines = await this.connection.rawConnection.query(
                `SELECT ol.id, pv.id as variant_id, ol.quantity, ol.unit_price_with_tax as unit_price,
                        p."customFieldsVendorid" as vendor_id, ol."customFieldsAssignedvendorid" as assigned_vendor_id, ol."sellerChannelId"
                 FROM order_line ol
                 JOIN product_variant pv ON ol."productVariantId" = pv.id
                 JOIN product p ON pv."productId" = p.id
                 WHERE ol."orderId" = $1 AND ol.quantity > 0`,
                [orderId]
            );

            const targetLines = rawLines.filter((l: any) => {
                return (l.assigned_vendor_id && String(l.assigned_vendor_id) === String(oldVendorId)) ||
                       (l.vendor_id && String(l.vendor_id) === String(oldVendorId)) ||
                       (oldVendorChannelId && String(l.sellerChannelId) === String(oldVendorChannelId));
            });

            // 2. Reassign each line individually (this clones the product to the new vendor)
            for (const line of targetLines) {
                // Pass unit price (not line total) to preserve per-unit pricing after reassignment
                await this.reassignOrderLineToProduct(ctx, orderId, line.id, Number(line.unit_price), newVendorId);
            }

            // 3. Fetch the updated order to manipulate statuses and totals
            const rawOrder = await this.connection.rawConnection.query(
                `SELECT * FROM "order" WHERE id = $1 LIMIT 1`,
                [orderId]
            );
            if (!rawOrder || !rawOrder[0]) throw new Error('Order not found after reassignment');
            const order = rawOrder[0];

            let vMap: Record<string, any> = {};
            try {
                const vsStr = order.customFieldsVendorstatuses || order.customFieldsVendorStatuses || order.customFields?.vendorStatuses;
                if (vsStr) {
                    vMap = typeof vsStr === 'string' ? JSON.parse(vsStr) : vsStr;
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }

            // Update vendor specific statuses
            if (vMap[String(oldVendorId)]) {
                vMap[String(oldVendorId)].sellerStatus = 'reassigned_to_other';
            } else {
                vMap[String(oldVendorId)] = { sellerStatus: 'reassigned_to_other', adminStatus: 'cancelled' };
            }

            vMap[String(newVendorId)] = {
                sellerStatus: 'pending',
                adminStatus: 'pending',
                isPaid: false,
                paymentStatus: 'PENDING'
            };

            // Aggregate status logic
            const vIdList = Object.keys(vMap).filter(id => vMap[id].sellerStatus !== 'reassigned_to_other');
            let aggregateSellerStatus = 'pending';
            if (vIdList.length > 0) {
                const sellerStatuses = vIdList.map(id => vMap[id]?.sellerStatus || 'pending');
                if (sellerStatuses.every(s => s === 'confirmed')) aggregateSellerStatus = 'confirmed';
            }

            // 4. Recalculate Shipping Fee
            const fullOrder = await this.connection.getRepository(ctx, Order).findOne({
                where: { id: orderId as any },
                relations: ['lines', 'lines.productVariant', 'lines.productVariant.product']
            });
            
            let shippingFee = 500;
            if (fullOrder) {
                if (!fullOrder.shippingAddress) {
                    try {
                        const addrDataStr = order.shippingAddress;
                        fullOrder.shippingAddress = typeof addrDataStr === 'string' ? JSON.parse(addrDataStr) : addrDataStr;
                    } catch (e) {
                        Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
                    }
                }
                const geoEngineShippingCalculator = require('../../geo-engine/shipping/geo-engine-shipping.calculator').geoEngineShippingCalculator;
                try {
                    const result = await geoEngineShippingCalculator.calculate(ctx, fullOrder, {});
                    if (result && typeof result.priceWithTax === 'number') {
                        shippingFee = result.priceWithTax;
                    }
                } catch (calcErr) {
                    Logger.error(`${'[reassignVendorSubOrder] Geo shipping calc failed:'} ${calcErr instanceof Error ? calcErr.message : String(calcErr)}`, 'VendorService', calcErr instanceof Error ? calcErr.stack : undefined);
                }
            }

            const newSubtotal = Number(order.subTotalWithTax || order.subTotal || 0);
            const newTotal = newSubtotal + shippingFee;

            // 5. Update Order in DB
            try {
                await this.connection.rawConnection.query(
                    `UPDATE "order" 
                     SET "shippingWithTax" = $1,
                         "shipping" = $1,
                         "customFieldsSellerstatus" = $2,
                         "customFieldsVendorstatuses" = $3
                     WHERE id = $4`,
                    [shippingFee, aggregateSellerStatus, JSON.stringify(vMap), orderId]
                );
            } catch (err2) {
                Logger.error(`${'[reassignVendorSubOrder] Error updating order:'} ${err2 instanceof Error ? err2.message : String(err2)}`, 'VendorService', err2 instanceof Error ? err2.stack : undefined);
            }

            // 6. Notify the new vendor
            try {
                const newVendorRows = await this.connection.rawConnection.query(
                    `SELECT id, "userId", email, name FROM vendor WHERE id = $1 LIMIT 1`,
                    [newVendorId]
                );
                if (newVendorRows && newVendorRows[0] && newVendorRows[0].userId) {
                    await this.notificationsService.notify(ctx, {
                        userId: newVendorRows[0].userId.toString(),
                        eventType: 'VENDOR_EVENT',
                        title: 'Nouvelle Vente (Réassignation) !',
                        body: `Félicitations ! Une commande #${order.code} vous a été réassignée.`,
                        actionUrl: `/dashboard/orders/${order.id}`,
                        channels: ['IN_APP', 'PUSH'],
                        targetRole: 'VENDOR'
                    });
                }
            } catch (notifErr: any) {
                Logger.error(`${'[reassignVendorSubOrder] Failed to send notification to new vendor:'} ${notifErr?.message || notifErr instanceof Error ? notifErr?.message || notifErr.message : String(notifErr?.message || notifErr)}`, 'VendorService', notifErr?.message || notifErr instanceof Error ? notifErr?.message || notifErr.stack : undefined);
            }

            return true;
        } catch (e) {
            Logger.error(`${'[reassignVendorSubOrder] Error:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
            throw e;
        }
    }

    /**
     * Superadmin moves/re-grafts a ProductVariant from one parent Product to another parent Product.
     */
    async reassignVariantToProduct(
        ctx: RequestContext,
        variantId: string,
        targetProductId: string,
        approveOffer?: boolean,
    ): Promise<ProductVariant> {
        // 1. Verify variant and target product existence
        const variant = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variantId },
            relations: ['product', 'options', 'options.group', 'channels']
        });
        if (!variant) {
            throw new Error(`Déclinaison #${variantId} introuvable.`);
        }

        const targetProduct = await this.productService.findOne(ctx, targetProductId, ['channels', 'optionGroups']);
        if (!targetProduct) {
            throw new Error(`Produit cible #${targetProductId} introuvable.`);
        }

        const isApproved = approveOffer === true;

        // 2. Update parent product and approval/enabled status in database
        await this.connection.rawConnection.query(
            `UPDATE product_variant SET "productId" = $1, enabled = $2, "customFieldsOfferstatus" = $3, "updatedAt" = NOW() WHERE id = $4`,
            [targetProductId, isApproved, isApproved ? 'APPROVED' : 'PENDING', variantId]
        );

        await this.connection.rawConnection.query(
            `UPDATE seller_offer SET status = $1, "updatedAt" = NOW() WHERE "productVariantId" = $2`,
            [isApproved ? 'approved' : 'pending', variantId]
        );

        // 3. Ensure target product option groups encompass the variant's option groups if any
        if (variant.options && variant.options.length > 0) {
            for (const opt of variant.options) {
                if (opt.group) {
                    const hasGroup = targetProduct.optionGroups?.some(og => String(og.id) === String(opt.group.id));
                    if (!hasGroup) {
                        try {
                            await this.connection.rawConnection.query(
                                `INSERT INTO product_option_groups_product_option_group ("productId", "productOptionGroupId") 
                                 VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                                [targetProductId, opt.group.id]
                            );
                        } catch (err: any) {
                            Logger.warn(`${'[reassignVariantToProduct] Option group attachment note:'} ${err?.message || err instanceof Error ? err?.message || err.message : String(err?.message || err)}`, 'VendorService');
                        }
                    }
                }
            }
        }

        // 4. Ensure variant inherits any channel assignments of target product and Channel 1
        if (targetProduct.channels && targetProduct.channels.length > 0) {
            for (const chan of targetProduct.channels) {
                try {
                    await this.connection.rawConnection.query(
                        `INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                        [variantId, chan.id]
                    );
                } catch (err) {
                    Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
                }
            }
        }
        try {
            await this.connection.rawConnection.query(
                `INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                 VALUES ($1, 1) ON CONFLICT DO NOTHING`,
                [variantId]
            );
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        // Inherit all parent product collection associations
        try {
            await this.connection.rawConnection.query(
                `INSERT INTO collection_product_variants_product_variant ("collectionId", "productVariantId")
                 SELECT DISTINCT cpv."collectionId", $1
                 FROM collection_product_variants_product_variant cpv
                 INNER JOIN product_variant pv_other ON pv_other.id = cpv."productVariantId"
                 WHERE pv_other."productId" = $2
                 ON CONFLICT DO NOTHING`,
                [variantId, targetProductId]
            );
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        // Sync search_index_item real-time for this variant
        try {
            await this.connection.rawConnection.query(`
                -- Hériter les collections des AUTRES variants du même produit
                -- (La table product_collections_collection n'existe pas dans Vendure ;
                --  toutes les collections sont stockées par variant dans
                --  collection_product_variants_product_variant).
                INSERT INTO collection_product_variants_product_variant ("collectionId", "productVariantId")
                SELECT DISTINCT cpv."collectionId", $1
                FROM collection_product_variants_product_variant cpv
                INNER JOIN product_variant pv_sibling ON pv_sibling.id = cpv."productVariantId"
                WHERE pv_sibling."productId" = (
                    SELECT pv2."productId" FROM product_variant pv2 WHERE pv2.id = $1
                )
                AND cpv."productVariantId" != $1
                ON CONFLICT DO NOTHING;

                UPDATE search_index_item sii
                SET "collectionIds" = COALESCE((
                    SELECT string_agg(DISTINCT cpv."collectionId"::text, ',')
                    FROM collection_product_variants_product_variant cpv
                    WHERE cpv."productVariantId" = sii."productVariantId"
                ), ''),
                "collectionSlugs" = COALESCE((
                    SELECT string_agg(DISTINCT ct.slug, ',')
                    FROM collection_product_variants_product_variant cpv
                    INNER JOIN collection_translation ct ON ct."baseId" = cpv."collectionId"
                    WHERE cpv."productVariantId" = sii."productVariantId"
                ), ''),
                -- RÈGLE UNIQUE DE VISIBILITÉ:
                -- Une variante est visible dans la collection si et seulement si
                -- son produit maître est actif (p.enabled = true) AND elle possède AU MOINS UNE offre vendeur approuvée (status = 'approved').
                -- Pour les variantes sans aucune offre (produits natifs de la plateforme sans vendorId),
                -- on conserve l'état enabled natif de la variante.
                "enabled" = (
                    CASE
                        WHEN EXISTS (
                            SELECT 1 FROM seller_offer so_any
                            WHERE so_any."productVariantId" = pv.id
                        )
                        -- Produit marketplace : visible seulement si p.enabled = true et une offre est approuvée
                        THEN (p.enabled AND EXISTS (
                            SELECT 1 FROM seller_offer so_app
                            WHERE so_app."productVariantId" = pv.id
                              AND so_app.status = 'approved'
                        ))
                        -- Produit natif (aucune offre) : conserver la visibilité native
                        ELSE (p.enabled AND pv.enabled)
                    END
                ),
                "price" = COALESCE(
                    (
                        SELECT MIN(so_app.price) 
                        FROM seller_offer so_app 
                        WHERE so_app."productVariantId" = pv.id AND so_app.status = 'approved'
                    ),
                    pvp.price,
                    0
                ),
                "priceWithTax" = COALESCE(
                    (
                        SELECT MIN(so_app.price) 
                        FROM seller_offer so_app 
                        WHERE so_app."productVariantId" = pv.id AND so_app.status = 'approved'
                    ),
                    pvp.price,
                    0
                ),
                "productVariantName" = COALESCE((
                    SELECT CASE 
                        WHEN string_agg(ot.name::text, ' / ') IS NOT NULL AND string_agg(ot.name::text, ' / ') != ''
                        THEN pt.name::text || ' (' || string_agg(ot.name::text, ' / ') || ')'
                        ELSE pt.name::text
                    END
                    FROM product_variant pv_inner
                    INNER JOIN product p_inner ON p_inner.id = pv_inner."productId"
                    LEFT JOIN product_translation pt ON pt."baseId" = p_inner.id AND pt."languageCode" = sii."languageCode"
                    LEFT JOIN product_variant_options_product_option pvo ON pvo."productVariantId" = pv_inner.id
                    LEFT JOIN product_option po ON po.id = pvo."productOptionId"
                    LEFT JOIN product_option_translation ot ON ot."baseId" = po.id AND ot."languageCode" = sii."languageCode"
                    WHERE pv_inner.id = sii."productVariantId"
                    GROUP BY pt.name
                ), sii."productName"::text),
                "productAssetId" = COALESCE(
                    (
                        SELECT CASE WHEN so_app."featuredAssetId" ~ '^[0-9]+$' THEN so_app."featuredAssetId"::integer ELSE NULL END
                        FROM seller_offer so_app 
                        WHERE so_app."productVariantId" = pv.id 
                          AND so_app.status = 'approved' 
                          AND so_app."featuredAssetId" IS NOT NULL 
                          AND so_app."featuredAssetId" != '' 
                        ORDER BY so_app.price ASC 
                        LIMIT 1
                    ),
                    pv."featuredAssetId",
                    p."featuredAssetId"
                )
                FROM product_variant pv
                INNER JOIN product p ON pv."productId" = p.id
                LEFT JOIN product_variant_price pvp ON pvp."variantId" = pv.id
                WHERE sii."productVariantId" = $1;
            `, [variantId]);
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        // 5. Deactivate or soft-delete source vendor draft product if applicable
        const oldProductId = (variant.product as any)?.id;
        if (oldProductId && String(oldProductId) !== String(targetProductId)) {
            const remainingCountRes = await this.connection.rawConnection.query(
                `SELECT count(*) as cnt FROM product_variant WHERE "productId" = $1 AND "deletedAt" IS NULL`,
                [oldProductId]
            );
            const remainingCount = parseInt(remainingCountRes[0]?.cnt || '0', 10);
            if (remainingCount === 0) {
                await this.connection.rawConnection.query(
                    `UPDATE product SET enabled = false, "deletedAt" = NOW(), "updatedAt" = NOW() WHERE id = $1 AND "customFieldsVendorid" IS NOT NULL`,
                    [oldProductId]
                );
            } else {
                await this.connection.rawConnection.query(
                    `UPDATE product SET enabled = false, "updatedAt" = NOW() WHERE id = $1 AND "customFieldsVendorid" IS NOT NULL`,
                    [oldProductId]
                );
            }
        }

        // 6. Automatically harmonize and sync variant names with the new parent product
        await this.synchronizeAllVariantNamesForProduct(ctx, String(targetProductId));
        if (oldProductId && String(oldProductId) !== String(targetProductId)) {
            await this.synchronizeAllVariantNamesForProduct(ctx, String(oldProductId));
        }

        // 7. Hydrate and publish product updated event for search reindexing
        const updatedVariant = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variantId },
            relations: ['product', 'options', 'options.group', 'channels']
        });

        Logger.info(`[reassignVariantToProduct] Successfully moved variant #${variantId} (${variant.sku}) from Product #${variant.productId} to Product #${targetProductId} (${targetProduct.name})`, 'VendorService');

        return updatedVariant || variant;
    }

    /**
     * Superadmin permanently deletes a product proposal or marketplace product and clears all related offers and variant constraints cleanly.
     */
    async adminDeleteProduct(ctx: RequestContext, productId: string): Promise<{ result: string; message?: string }> {
        const adminCtx = await this.getSuperAdminContext(ctx);
        try {
            // 1. Get all variant IDs for this product
            const variants = await this.connection.rawConnection.query(
                `SELECT id FROM product_variant WHERE "productId" = $1`,
                [productId]
            );
            const variantIds = variants.map((v: any) => v.id);

            if (variantIds.length > 0) {
                // Remove seller_offers
                await this.connection.rawConnection.query(
                    `DELETE FROM seller_offer WHERE "productVariantId" = ANY($1)`,
                    [variantIds]
                );

                // Remove from collections
                await this.connection.rawConnection.query(
                    `DELETE FROM collection_product_variants_product_variant WHERE "productVariantId" = ANY($1)`,
                    [variantIds]
                );

                // Remove from variant channels
                await this.connection.rawConnection.query(
                    `DELETE FROM product_variant_channels_channel WHERE "productVariantId" = ANY($1)`,
                    [variantIds]
                );

                // Remove from option relations
                await this.connection.rawConnection.query(
                    `DELETE FROM product_variant_options_product_option WHERE "productVariantId" = ANY($1)`,
                    [variantIds]
                );

                // Remove from search index
                await this.connection.rawConnection.query(
                    `DELETE FROM search_index_item WHERE "productVariantId" = ANY($1)`,
                    [variantIds]
                );

                // Remove prices
                await this.connection.rawConnection.query(
                    `DELETE FROM product_variant_price WHERE "variantId" = ANY($1)`,
                    [variantIds]
                );

                // Soft-delete product_variants
                await this.connection.rawConnection.query(
                    `UPDATE product_variant SET "deletedAt" = NOW(), enabled = false WHERE "productId" = $1`,
                    [productId]
                );
            }

            // Remove product option groups
            await this.connection.rawConnection.query(
                `DELETE FROM product_option_groups_product_option_group WHERE "productId" = $1`,
                [productId]
            );

            // Remove product channels
            await this.connection.rawConnection.query(
                `DELETE FROM product_channels_channel WHERE "productId" = $1`,
                [productId]
            );

            // Remove product collections
            try {
                await this.connection.rawConnection.query(
                    `DELETE FROM product_collections_collection WHERE "productId" = $1`,
                    [productId]
                );
            } catch (err) {
                Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
            }

            // Try standard productService.softDelete or fallback to direct SQL soft-delete
            try {
                const res = await this.productService.softDelete(adminCtx, productId);
                if (res.result === 'DELETED') {
                    return { result: 'DELETED', message: 'Produit supprimé avec succès' };
                }
            } catch (delErr: any) {
                Logger.warn(`${'[adminDeleteProduct] Native productService.softDelete note:'} ${delErr?.message instanceof Error ? delErr?.message.message : String(delErr?.message)}`, 'VendorService');
            }

            // Fallback soft-delete
            await this.connection.rawConnection.query(
                `UPDATE product SET "deletedAt" = NOW(), enabled = false, "updatedAt" = NOW() WHERE id = $1`,
                [productId]
            );

            return { result: 'DELETED', message: 'Produit supprimé avec succès' };
        } catch (error: any) {
            Logger.error(`${'[adminDeleteProduct] Error deleting product:'} ${error instanceof Error ? error.message : String(error)}`, 'VendorService', error instanceof Error ? error.stack : undefined);
            return { result: 'NOT_DELETED', message: error?.message || 'Erreur lors de la suppression' };
        }
    }

    async adminDeleteSellerOffer(ctx: RequestContext, offerId: string): Promise<boolean> {
        try {
            const offerRepo = this.connection.getRepository(ctx, SellerOffer);
            const offer = await offerRepo.findOne({
                where: { id: offerId },
                relations: ['vendor', 'productVariant', 'productVariant.product']
            });
            if (!offer) {
                throw new Error(`Offre vendeur #${offerId} introuvable.`);
            }

            const variantId = offer.productVariant?.id || (offer as any).productVariantId;

            // Remove the offer
            await offerRepo.remove(offer);

            // Recompute pricing & visibility on variant
            if (variantId) {
                const minPriceRes = await this.connection.rawConnection.query(
                    `SELECT MIN(price) as min_price FROM seller_offer WHERE "productVariantId" = $1 AND status = 'approved'`,
                    [variantId]
                );
                const minPrice = minPriceRes[0]?.min_price;

                if (minPrice != null) {
                    await this.connection.rawConnection.query(
                        `UPDATE search_index_item SET price = $1, "priceWithTax" = $1 WHERE "productVariantId" = $2`,
                        [minPrice, variantId]
                    );
                } else {
                    const anyApprovedRes = await this.connection.rawConnection.query(
                        `SELECT count(*) as cnt FROM seller_offer WHERE "productVariantId" = $1 AND status = 'approved'`,
                        [variantId]
                    );
                    const anyApproved = parseInt(anyApprovedRes[0]?.cnt || '0', 10) > 0;
                    await this.connection.rawConnection.query(
                        `UPDATE search_index_item sii
                         SET enabled = (p.enabled AND $1)
                         FROM product_variant pv
                         INNER JOIN product p ON pv."productId" = p.id
                         WHERE sii."productVariantId" = $2 AND pv.id = $2`,
                        [anyApproved, variantId]
                    );
                }
            }

            Logger.info(`[adminDeleteSellerOffer] Successfully deleted offer #${offerId}`, 'VendorService');
            return true;
        } catch (error: any) {
            Logger.error(`${'[adminDeleteSellerOffer] Error deleting seller offer:'} ${error instanceof Error ? error.message : String(error)}`, 'VendorService', error instanceof Error ? error.stack : undefined);
            throw error;
        }
    }

    async adminDeleteProductVariant(ctx: RequestContext, variantId: string): Promise<{ result: string; message?: string }> {
        const adminCtx = await this.getSuperAdminContext(ctx);
        try {
            // 0. Safeguard: Block deletion if active seller offers exist on this variant!
            const activeOffers = await this.connection.rawConnection.query(
                `SELECT id FROM seller_offer WHERE "productVariantId" = $1`,
                [variantId]
            );
            if (activeOffers && activeOffers.length > 0) {
                return {
                    result: 'HAS_OFFERS',
                    message: `Impossible de supprimer cette déclinaison : elle est liée à ${activeOffers.length} offre(s) vendeur active(s). Veuillez d'abord supprimer ou transférer ces offres.`
                };
            }

            // 0. Safeguard: Block deletion if it is the last remaining variant of the product!
            const variantRow = await this.connection.rawConnection.query(
                `SELECT "productId" FROM product_variant WHERE id = $1`,
                [variantId]
            );
            if (variantRow && variantRow[0]?.productId) {
                const siblingVariants = await this.connection.rawConnection.query(
                    `SELECT id FROM product_variant WHERE "productId" = $1 AND "deletedAt" IS NULL`,
                    [variantRow[0].productId]
                );
                if (siblingVariants && siblingVariants.length <= 1) {
                    return {
                        result: 'LAST_VARIANT',
                        message: `Impossible de supprimer la dernière déclinaison d'un produit. Pour retirer ce produit du catalogue, supprimez directement la fiche produit mère.`
                    };
                }
            }

            // 2. Remove collection associations
            await this.connection.rawConnection.query(
                `DELETE FROM collection_product_variants_product_variant WHERE "productVariantId" = $1`,
                [variantId]
            );

            // 3. Remove variant channels
            await this.connection.rawConnection.query(
                `DELETE FROM product_variant_channels_channel WHERE "productVariantId" = $1`,
                [variantId]
            );

            // 4. Remove option relations
            await this.connection.rawConnection.query(
                `DELETE FROM product_variant_options_product_option WHERE "productVariantId" = $1`,
                [variantId]
            );

            // 5. Remove search index
            await this.connection.rawConnection.query(
                `DELETE FROM search_index_item WHERE "productVariantId" = $1`,
                [variantId]
            );

            // 6. Remove prices
            await this.connection.rawConnection.query(
                `DELETE FROM product_variant_price WHERE "variantId" = $1`,
                [variantId]
            );

            // 7. Soft-delete the variant
            await this.connection.rawConnection.query(
                `UPDATE product_variant SET "deletedAt" = NOW(), enabled = false, "updatedAt" = NOW() WHERE id = $1`,
                [variantId]
            );

            // Try native softDelete if available
            try {
                await this.productVariantService.softDelete(adminCtx, variantId);
            } catch (err) {
                Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
            }

            Logger.info(`[adminDeleteProductVariant] Successfully deleted variant #${variantId}`, 'VendorService');
            return { result: 'DELETED', message: 'Déclinaison supprimée avec succès' };
        } catch (error: any) {
            Logger.error(`${'[adminDeleteProductVariant] Error deleting variant:'} ${error instanceof Error ? error.message : String(error)}`, 'VendorService', error instanceof Error ? error.stack : undefined);
            return { result: 'NOT_DELETED', message: error?.message || 'Erreur lors de la suppression' };
        }
    }

    /**
     * Creates a brand new official Ahizan product and attaches the given variant directly to it.
     */
    async createOfficialProductFromVariant(
        ctx: RequestContext,
        input: {
            variantId: string;
            name: string;
            slug?: string;
            shortDescription?: string;
            description?: string;
            officialSku?: string;
            ean?: string;
            collectionIds?: string[];
            facetValueIds?: string[];
            approveOffer?: boolean;
        }
    ): Promise<Product> {
        const variantRepo = this.connection.getRepository(ctx, ProductVariant);
        const variant = await variantRepo.findOne({
            where: { id: input.variantId },
            relations: ['product', 'options', 'options.group', 'channels', 'featuredAsset', 'assets']
        });
        if (!variant) {
            throw new Error(`Déclinaison #${input.variantId} introuvable.`);
        }

        const oldProductId = (variant.product as any)?.id;
        const slug = input.slug?.trim() || input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

        // 1. Create the new official product
        const newProduct = await this.productService.create(ctx, {
            translations: [{
                languageCode: ctx.languageCode,
                name: input.name.trim(),
                slug,
                description: input.description?.trim() || '',
                customFields: {
                    shortDescription: input.shortDescription?.trim() || '',
                }
            }],
            enabled: true,
            featuredAssetId: variant.featuredAsset?.id,
            assetIds: variant.assets?.map(a => a.id) || (variant.featuredAsset?.id ? [variant.featuredAsset.id] : []),
            facetValueIds: input.facetValueIds && input.facetValueIds.length > 0 ? input.facetValueIds : undefined,
            customFields: {
                approvalStatus: 'approved',
                shortDescription: input.shortDescription?.trim() || '',
            }
        });

        // 2. Reassign the variant to this new product
        const isApproved = input.approveOffer !== false;
        await this.connection.rawConnection.query(
            `UPDATE product_variant SET "productId" = $1, enabled = $2, "customFieldsOfferstatus" = $3, sku = COALESCE($4, sku), "customFieldsEan" = COALESCE($5, "customFieldsEan"), "updatedAt" = NOW() WHERE id = $6`,
            [newProduct.id, isApproved, isApproved ? 'APPROVED' : 'PENDING', input.officialSku?.trim() || null, input.ean?.trim() || null, input.variantId]
        );

        // 3. Update or create SellerOffer
        const offerRepo = this.connection.getRepository(ctx, SellerOffer);
        let offer = await offerRepo.findOne({
            where: { productVariant: { id: input.variantId } },
            relations: ['vendor']
        });
        if (offer) {
            offer.status = isApproved ? 'approved' : 'pending';
            await offerRepo.save(offer);
        }

        // 4. Assign collections if provided
        if (input.collectionIds && input.collectionIds.length > 0) {
            await this.connection.rawConnection.query(
                `DELETE FROM collection_product_variants_product_variant WHERE "productVariantId" = $1`,
                [input.variantId]
            );
            for (const colId of input.collectionIds) {
                try {
                    await this.connection.rawConnection.query(
                        `INSERT INTO collection_product_variants_product_variant ("collectionId", "productVariantId")
                         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                        [colId, input.variantId]
                    );
                } catch (colErr: any) {
                    Logger.warn(`${`[createOfficialProductFromVariant] Collection assign note:`} ${colErr?.message || colErr instanceof Error ? colErr?.message || colErr.message : String(colErr?.message || colErr)}`, 'VendorService');
                }
            }
        }

        // 5. If option groups exist on variant, copy them to new product
        if (variant.options && variant.options.length > 0) {
            for (const opt of variant.options) {
                if (opt.group) {
                    try {
                        await this.connection.rawConnection.query(
                            `INSERT INTO product_option_groups_product_option_group ("productId", "productOptionGroupId") 
                             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                            [newProduct.id, opt.group.id]
                        );
                    } catch (err) {
                        Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
                    }
                }
            }
        }

        // 6. Inherit channels and link to default channel 1
        if (variant.channels && variant.channels.length > 0) {
            for (const chan of variant.channels) {
                try {
                    await this.connection.rawConnection.query(
                        `INSERT INTO product_channels_channel ("productId", "channelId") VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                        [newProduct.id, chan.id]
                    );
                } catch (err) {
                    Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
                }
            }
        }
        await this.connection.rawConnection.query(
            `INSERT INTO product_channels_channel ("productId", "channelId") VALUES ($1, 1) ON CONFLICT DO NOTHING;
             INSERT INTO product_variant_channels_channel ("productVariantId", "channelId") VALUES ($2, 1) ON CONFLICT DO NOTHING;`,
            [newProduct.id, input.variantId]
        );

        // 7. Update variant translation with new official product name
        const optionNamesRes = await this.connection.rawConnection.query(
            `SELECT COALESCE(pot.name, po.code) as name 
             FROM product_variant_options_product_option pvo
             JOIN product_option po ON po.id = pvo."productOptionId"
             LEFT JOIN product_option_translation pot ON pot."baseId" = po.id
             WHERE pvo."productVariantId" = $1
             ORDER BY po.id ASC`,
            [input.variantId]
        );
        const optList = Array.from(new Set(optionNamesRes.map((r: any) => r.name).filter(Boolean)));
        const newVariantName = optList.length > 0 ? `${input.name.trim()} – ${optList.join(' - ')}` : input.name.trim();

        for (const lang of ['fr', 'en']) {
            await this.connection.rawConnection.query(`
                INSERT INTO product_variant_translation ("baseId", "languageCode", name, "createdAt", "updatedAt")
                VALUES ($1, $2, $3, NOW(), NOW())
                ON CONFLICT ("baseId", "languageCode") DO UPDATE
                SET name = EXCLUDED.name, "updatedAt" = NOW()
            `, [input.variantId, lang, newVariantName]);
        }

        // 8. Direct update of search_index_item for real-time storefront synchronization
        await this.connection.rawConnection.query(`
            UPDATE search_index_item
            SET "productId" = $1,
                "productName" = $2,
                "productVariantName" = $3,
                "slug" = $4,
                "enabled" = true,
                "collectionIds" = COALESCE((SELECT string_agg(DISTINCT cpv."collectionId"::text, ',') FROM collection_product_variants_product_variant cpv WHERE cpv."productVariantId" = $5), ''),
                "collectionSlugs" = COALESCE((SELECT string_agg(DISTINCT ct.slug, ',') FROM collection_product_variants_product_variant cpv INNER JOIN collection_translation ct ON ct."baseId" = cpv."collectionId" WHERE cpv."productVariantId" = $5), '')
            WHERE "productVariantId" = $5
        `, [newProduct.id, input.name.trim(), newVariantName, slug, input.variantId]);

        // 9. If old product was a vendor proposition, ensure it is disabled or cleaned up
        if (oldProductId && String(oldProductId) !== String(newProduct.id)) {
            await this.connection.rawConnection.query(
                `UPDATE product SET enabled = false, "updatedAt" = NOW() WHERE id = $1 AND "customFieldsVendorid" IS NOT NULL`,
                [oldProductId]
            );
            const remainingCount = await this.connection.rawConnection.query(
                `SELECT count(*) as cnt FROM product_variant WHERE "productId" = $1`,
                [oldProductId]
            );
            if (parseInt(remainingCount[0]?.cnt || '0', 10) === 0) {
                const oldProd = await this.connection.rawConnection.query(
                    `SELECT "customFieldsVendorid" FROM product WHERE id = $1`,
                    [oldProductId]
                );
                if (oldProd[0]?.customFieldsVendorid) {
                    await this.connection.rawConnection.query(`DELETE FROM product WHERE id = $1`, [oldProductId]);
                }
            }
        }

        // 10. Automatically harmonize and sync variant names for new and old product
        await this.synchronizeAllVariantNamesForProduct(ctx, String(newProduct.id));
        if (oldProductId && String(oldProductId) !== String(newProduct.id)) {
            await this.synchronizeAllVariantNamesForProduct(ctx, String(oldProductId));
        }

        try {
            const finalProduct = await this.productService.findOne(ctx, newProduct.id);
            if (finalProduct) {
                this.eventBus.publish(new ProductEvent(ctx, finalProduct, 'created', { id: newProduct.id }));
            }
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        return newProduct;
    }

    /**
     * Superadmin reassigns a specific SellerOffer to a target ProductVariant
     * (e.g. to merge duplicate variants submitted by sellers onto official variants).
     */
    async reassignOfferToTargetVariant(
        ctx: RequestContext,
        sourceOfferId: string,
        targetVariantId: string,
        deleteSourceVariantIfEmpty: boolean = true
    ): Promise<SellerOffer> {
        const offerRepo = this.connection.getRepository(ctx, SellerOffer);
        const offer = await offerRepo.findOne({
            where: { id: sourceOfferId },
            relations: ['vendor', 'productVariant', 'productVariant.product']
        });
        if (!offer) {
            throw new Error(`Offre vendeur #${sourceOfferId} introuvable.`);
        }

        const targetVariant = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: targetVariantId },
            relations: ['product', 'channels']
        });
        if (!targetVariant) {
            throw new Error(`Déclinaison cible #${targetVariantId} introuvable.`);
        }

        const oldVariantId = offer.productVariant?.id;
        const oldProductId = offer.productVariant?.productId || (offer.productVariant?.product as any)?.id;

        // 1. Point the offer to target variant
        offer.productVariant = targetVariant;
        offer.status = 'approved';
        const savedOffer = await offerRepo.save(offer);

        // 2. Ensure target variant is assigned to vendor channel and channel 1
        if (offer.vendor?.channelId) {
            try {
                await this.connection.rawConnection.query(
                    `INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                     VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                    [targetVariantId, offer.vendor.channelId]
                );
            } catch (err) {
                Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
            }
        }
        try {
            await this.connection.rawConnection.query(
                `INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                 VALUES ($1, 1) ON CONFLICT DO NOTHING`,
                [targetVariantId]
            );
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        // 3. Update target variant approval and enabled status
        await this.connection.rawConnection.query(
            `UPDATE product_variant SET enabled = true, "customFieldsOfferstatus" = 'APPROVED', "updatedAt" = NOW() WHERE id = $1`,
            [targetVariantId]
        );

        // 4. Clean up source variant if it has no more offers
        if (deleteSourceVariantIfEmpty && oldVariantId && String(oldVariantId) !== String(targetVariantId)) {
            const remainingOffers = await this.connection.rawConnection.query(
                `SELECT count(*) as cnt FROM seller_offer WHERE "productVariantId" = $1`,
                [oldVariantId]
            );
            const remainingCount = parseInt(remainingOffers[0]?.cnt || '0', 10);
            if (remainingCount === 0) {
                // Soft-delete old variant
                await this.connection.rawConnection.query(
                    `UPDATE product_variant SET enabled = false, "deletedAt" = NOW(), "updatedAt" = NOW() WHERE id = $1`,
                    [oldVariantId]
                );

                // Remove from search index
                await this.connection.rawConnection.query(
                    `DELETE FROM search_index_item WHERE "productVariantId" = $1`,
                    [oldVariantId]
                );

                // Check if old product has any active variants left
                if (oldProductId) {
                    const remainingVariants = await this.connection.rawConnection.query(
                        `SELECT count(*) as cnt FROM product_variant WHERE "productId" = $1 AND "deletedAt" IS NULL`,
                        [oldProductId]
                    );
                    const remVarCount = parseInt(remainingVariants[0]?.cnt || '0', 10);
                    if (remVarCount === 0) {
                        await this.connection.rawConnection.query(
                            `UPDATE product SET enabled = false, "deletedAt" = NOW(), "updatedAt" = NOW() WHERE id = $1 AND "customFieldsVendorid" IS NOT NULL`,
                            [oldProductId]
                        );
                    }
                }
            }
        }

        Logger.info(`[reassignOfferToTargetVariant] Successfully reassigned Offer #${sourceOfferId} to Variant #${targetVariantId}`, 'VendorService');
        return savedOffer;
    }

    /**
     * Merges a source variant (duplicate/vendor proposal) directly into a target official variant.
     * All seller offers are moved to the target variant, the source variant is deleted,
     * and the source product is cleaned up if empty.
     */
    async mergeVariantIntoTargetVariant(
        ctx: RequestContext,
        sourceVariantId: string,
        targetVariantId: string
    ): Promise<ProductVariant> {
        const variantRepo = this.connection.getRepository(ctx, ProductVariant);
        const sourceVariant = await variantRepo.findOne({
            where: { id: sourceVariantId },
            relations: ['product', 'channels']
        });
        if (!sourceVariant) {
            throw new Error(`Déclinaison source #${sourceVariantId} introuvable.`);
        }

        const targetVariant = await variantRepo.findOne({
            where: { id: targetVariantId },
            relations: ['product', 'channels']
        });
        if (!targetVariant) {
            throw new Error(`Déclinaison cible #${targetVariantId} introuvable.`);
        }

        const sourceProductId = sourceVariant.productId || (sourceVariant.product as any)?.id;
        const targetProductId = targetVariant.productId || (targetVariant.product as any)?.id;

        // 1. Move or create SellerOffer records
        const offerRepo = this.connection.getRepository(ctx, SellerOffer);
        const sourceOffers = await offerRepo.find({
            where: { productVariant: { id: sourceVariantId } },
            relations: ['vendor']
        });

        if (sourceOffers.length > 0) {
            for (const offer of sourceOffers) {
                offer.productVariant = targetVariant;
                offer.status = 'approved';
                offer.rejectionReason = null;
                await offerRepo.save(offer);

                if (offer.vendor?.channelId) {
                    try {
                        await this.connection.rawConnection.query(
                            `INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                            [targetVariantId, offer.vendor.channelId]
                        );
                    } catch (err) {
                        Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
                    }
                }
            }
        } else {
            // Check if source variant's product was owned by a vendor
            const vendorIdRes = await this.connection.rawConnection.query(
                `SELECT "customFieldsVendorid" as "vendorId" FROM product WHERE id = $1`,
                [sourceProductId]
            );
            const vendorId = vendorIdRes[0]?.vendorId;
            if (vendorId) {
                const vendor = await this.connection.getRepository(ctx, Vendor).findOne({
                    where: { id: vendorId }
                });
                if (vendor) {
                    const newOffer = offerRepo.create({
                        vendor,
                        productVariant: targetVariant,
                        price: sourceVariant.price || 0,
                        stock: ((sourceVariant as any).stockOnHand || (sourceVariant as any).stockLevel || 5),
                        sku: sourceVariant.sku || null,
                        status: 'approved',
                        rejectionReason: null,
                        condition: ProductCondition.NEW,
                        deliveryTimeUnit: DeliveryTimeUnit.HOURS,
                        deliveryTimeValue: 2,
                    });
                    await offerRepo.save(newOffer);

                    if (vendor.channelId) {
                        try {
                            await this.connection.rawConnection.query(
                                `INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                                 VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                                [targetVariantId, vendor.channelId]
                            );
                        } catch (err) {
                            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
                        }
                    }
                }
            }
        }

        // 2. Ensure target variant is assigned to Default Channel (Channel 1)
        try {
            await this.connection.rawConnection.query(
                `INSERT INTO product_variant_channels_channel ("productVariantId", "channelId")
                 VALUES ($1, 1) ON CONFLICT DO NOTHING`,
                [targetVariantId]
            );
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        // 3. Mark target variant enabled and approved
        await this.connection.rawConnection.query(
            `UPDATE product_variant SET enabled = true, "customFieldsOfferstatus" = 'APPROVED', "updatedAt" = NOW() WHERE id = $1`,
            [targetVariantId]
        );

        // 4. Soft-delete the source variant and clean search index
        await this.connection.rawConnection.query(
            `UPDATE product_variant SET enabled = false, "deletedAt" = NOW(), "updatedAt" = NOW() WHERE id = $1`,
            [sourceVariantId]
        );
        await this.connection.rawConnection.query(
            `DELETE FROM search_index_item WHERE "productVariantId" = $1`,
            [sourceVariantId]
        );

        // 5. If source product has no remaining active variants, soft-delete it
        if (sourceProductId && String(sourceProductId) !== String(targetProductId)) {
            const remCountRes = await this.connection.rawConnection.query(
                `SELECT count(*) as cnt FROM product_variant WHERE "productId" = $1 AND "deletedAt" IS NULL`,
                [sourceProductId]
            );
            const remCount = parseInt(remCountRes[0]?.cnt || '0', 10);
            if (remCount === 0) {
                await this.connection.rawConnection.query(
                    `UPDATE product SET enabled = false, "deletedAt" = NOW(), "updatedAt" = NOW() WHERE id = $1`,
                    [sourceProductId]
                );
            }
        }

        Logger.info(`[mergeVariantIntoTargetVariant] Successfully merged variant #${sourceVariantId} into official variant #${targetVariantId}`, 'VendorService');

        const updatedTargetVariant = await variantRepo.findOne({
            where: { id: targetVariantId },
            relations: ['product', 'options', 'options.group', 'channels']
        });

        return updatedTargetVariant || targetVariant;
    }

    /**
     * Admin updates/normalizes the ProductOptions associated with a ProductVariant.
     */
    async adminUpdateVariantOptions(
        ctx: RequestContext,
        variantId: string,
        optionIds: string[]
    ): Promise<ProductVariant> {
        const variant = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variantId },
            relations: ['product', 'options', 'options.group']
        });
        if (!variant) {
            throw new Error(`Déclinaison #${variantId} introuvable.`);
        }

        // 1. Clear old option associations for this variant
        await this.connection.rawConnection.query(
            `DELETE FROM product_variant_options_product_option WHERE "productVariantId" = $1`,
            [variantId]
        );

        // 2. Insert new option associations
        for (const optId of optionIds) {
            await this.connection.rawConnection.query(
                `INSERT INTO product_variant_options_product_option ("productVariantId", "productOptionId")
                 VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                [variantId, optId]
            );

            // Ensure the product has the option's group
            const opt = await this.connection.getRepository(ctx, ProductOption).findOne({
                where: { id: optId },
                relations: ['group']
            });
            if (opt?.group && variant.productId) {
                await this.connection.rawConnection.query(
                    `INSERT INTO product_option_groups_product_option_group ("productId", "productOptionGroupId")
                     VALUES ($1, $2) ON CONFLICT DO NOTHING`,
                    [variant.productId, opt.group.id]
                );
            }
        }

        // 3. Update variant translation name
        const optionNamesRes = await this.connection.rawConnection.query(
            `SELECT pot.name 
             FROM product_variant_options_product_option pvo
             JOIN product_option_translation pot ON pot."baseId" = pvo."productOptionId" AND pot."languageCode" = 'fr'
             WHERE pvo."productVariantId" = $1`,
            [variantId]
        );
        const optionNames = optionNamesRes.map((r: any) => r.name).filter(Boolean);
        const prodTranslation = await this.connection.rawConnection.query(
            `SELECT name FROM product_translation WHERE "baseId" = $1 AND "languageCode" = 'fr' LIMIT 1`,
            [variant.productId]
        );
        const prodName = prodTranslation[0]?.name || 'Produit';
        const newVariantName = optionNames.length > 0 ? `${prodName} - ${optionNames.join(' - ')}` : prodName;

        await this.connection.rawConnection.query(
            `UPDATE product_variant_translation SET name = $1 WHERE "baseId" = $2 AND "languageCode" = 'fr'`,
            [newVariantName, variantId]
        );

        const updated = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variantId },
            relations: ['product', 'options', 'options.group', 'translations']
        });
        return updated || variant;
    }

    /**
     * Superadmin configures/replaces option groups and values for a specific ProductVariant dynamically.
     */
    async adminConfigureVariantOptions(
        ctx: RequestContext,
        variantId: string,
        options: Array<{ groupName: string; valueName: string }>
    ): Promise<ProductVariant> {
        const variant = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variantId },
            relations: ['product', 'options', 'options.group']
        });
        if (!variant) {
            throw new Error(`Déclinaison #${variantId} introuvable.`);
        }

        const resolvedOptionIds: string[] = [];

        for (const optConfig of options || []) {
            if (!optConfig.groupName?.trim() || !optConfig.valueName?.trim()) continue;
            const gName = optConfig.groupName.trim();
            const vName = optConfig.valueName.trim();
            const productVendorId = (variant.product as any)?.customFields?.vendor?.id
                ?? (variant.product as any)?.customFieldsVendorid
                ?? null;

            // Vendure-native resolution: reuse existing group/option (normalized name or alias),
            // otherwise create a scoped one. No raw SQL, no duplicates.
            const group = await this.optionGroupGovernanceService.resolveOrCreateGroup(ctx, {
                name: gName,
                requestedScope: 'PRODUCT',
                vendorId: productVendorId,
                productId: variant.productId,
                channelId: '1',
            });
            if (variant.productId) {
                await this.productService.addOptionGroupToProduct(ctx, variant.productId, group.id).catch(() => null);
            }
            const option = await this.optionGroupGovernanceService.resolveOrCreateOption(ctx, {
                group,
                name: vName,
                requestedScope: 'PRODUCT',
                vendorId: productVendorId,
                productId: variant.productId,
                channelId: '1',
            });
            const optionId = String(option.id);

            resolvedOptionIds.push(optionId);
        }

        // Delegate to adminUpdateVariantOptions with resolved option IDs
        const res = await this.adminUpdateVariantOptions(ctx, variantId, resolvedOptionIds);
        if (variant.productId) {
            await this.synchronizeAllVariantNamesForProduct(ctx, String(variant.productId));
        }
        return res;
    }

    /**
     * Crée une nouvelle déclinaison officielle directement rattachée au produit maître (fiche centrale).
     * Les options spécifiées sont configurées automatiquement (groupes & valeurs créés si besoin).
     */
    async createOfficialVariant(
        ctx: RequestContext,
        input: {
            productId: string;
            name?: string;
            sku?: string;
            price?: number;
            options?: Array<{ groupName: string; valueName: string }>;
            featuredAssetId?: string;
        }
    ): Promise<ProductVariant> {
        const product = await this.connection.getRepository(ctx, Product).findOne({
            where: { id: input.productId },
            relations: ['translations', 'featuredAsset']
        });
        if (!product) {
            throw new Error(`Produit #${input.productId} introuvable.`);
        }

        const prodName = product.translations?.[0]?.name || 'Produit';
        const optNames = (input.options || []).map(o => o.valueName).filter(Boolean);
        const variantName = input.name || (optNames.length > 0 ? `${prodName} - ${optNames.join(' / ')}` : prodName);
        const sku = input.sku || `AHZ-${prodName.substring(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, '')}-${optNames.map(v => v.substring(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, '')).join('-')}-${Date.now().toString(36).toUpperCase()}`;

        const createdVariants = await this.productVariantService.create(ctx, [{
            productId: input.productId,
            sku,
            // XOF is a zero-decimal currency: prices are stored in whole FCFA (no x100).
            price: input.price ? Math.round(input.price) : 0,
            stockOnHand: 0,
            featuredAssetId: input.featuredAssetId,
            translations: [{
                languageCode: ctx.languageCode,
                name: variantName,
            }],
        }]);

        const variant = createdVariants[0];
        if (!variant) {
            throw new Error(`Échec de la création de la déclinaison pour le produit #${input.productId}`);
        }

        if (input.options && input.options.length > 0) {
            await this.adminConfigureVariantOptions(ctx, String(variant.id), input.options);
        }

        const fresh = await this.connection.getRepository(ctx, ProductVariant).findOne({
            where: { id: variant.id },
            relations: ['product', 'options', 'options.group', 'featuredAsset', 'assets']
        });
        return fresh || variant;
    }

    /**
     * Synchronise et harmonise intelligemment les noms de toutes les déclinaisons rattachées à un produit maître.
     * Si une déclinaison portait un ancien préfixe erroné (ex: 'nokia a touche' au lieu de 'Apple iPhone 8'),
     * son nom est immédiatement recalculé : `${prodName} – ${options}`.
     */
    async synchronizeAllVariantNamesForProduct(ctx: RequestContext, productId: string): Promise<boolean> {
        try {
            const prodTranslation = await this.connection.rawConnection.query(
                `SELECT name FROM product_translation WHERE "baseId" = $1 ORDER BY CASE WHEN "languageCode" = 'fr' THEN 1 ELSE 2 END LIMIT 1`,
                [productId]
            );
            const prodName = (prodTranslation[0]?.name || '').trim() || 'Produit';

            const variants = await this.connection.rawConnection.query(
                `SELECT id, sku FROM product_variant WHERE "productId" = $1`,
                [productId]
            );

            await Promise.all(variants.map(async (v: any) => {
                const optionNamesRes = await this.connection.rawConnection.query(
                    `SELECT COALESCE(pot.name, po.code) as name 
                     FROM product_variant_options_product_option pvo
                     JOIN product_option po ON po.id = pvo."productOptionId"
                     LEFT JOIN product_option_translation pot ON pot."baseId" = po.id
                     WHERE pvo."productVariantId" = $1
                     ORDER BY po.id ASC`,
                    [v.id]
                );
                const optionNames = Array.from(new Set(optionNamesRes.map((r: any) => r.name).filter(Boolean)));
                
                let newVariantName = prodName;
                if (optionNames.length > 0) {
                    newVariantName = `${prodName} – ${optionNames.join(' - ')}`;
                } else {
                    newVariantName = prodName;
                }

                for (const lang of ['fr', 'en']) {
                    await this.connection.rawConnection.query(`
                        INSERT INTO product_variant_translation ("baseId", "languageCode", name, "createdAt", "updatedAt")
                        VALUES ($1, $2, $3, NOW(), NOW())
                        ON CONFLICT ("baseId", "languageCode") DO UPDATE
                        SET name = EXCLUDED.name, "updatedAt" = NOW()
                    `, [v.id, lang, newVariantName]);
                }

                try {
                    await this.connection.rawConnection.query(
                        `UPDATE search_index_item SET "productVariantName" = $1, "productName" = $2, "productId" = $3 WHERE "productVariantId" = $4`,
                        [newVariantName, prodName, productId, v.id]
                    );
                } catch (err) {
                    Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
                }
            }));
            return true;
        } catch (err) {
            Logger.error(`${'[synchronizeAllVariantNamesForProduct] Error:'} ${err instanceof Error ? err.message : String(err)}`, 'VendorService', err instanceof Error ? err.stack : undefined);
            return false;
        }
    }

    /**
     * Superadmin reassigns a specific line to a new product & new vendor with custom price.
     */
    async reassignOrderLineToProduct(
        ctx: RequestContext, 
        orderId: string, 
        lineId: string, 
        newPrice: number, 
        newVendorId: string,
        newProductId?: string,
        newProductName?: string
    ): Promise<boolean> {
        try {
            let variantId: string;
            const priceInCents = Math.round(newPrice);

            const originalVariants = await this.connection.rawConnection.query(
                `SELECT pv.id as "variantId", pv."taxCategoryId", p.id as "productId", p."featuredAssetId", p."customFieldsVendorid" as "originalVendorId", ol."customFieldsAssignedvendorid", ol.quantity, ol."sellerChannelId"
                 FROM order_line ol
                 JOIN product_variant pv ON ol."productVariantId" = pv.id
                 JOIN product p ON pv."productId" = p.id
                 WHERE ol.id = $1 LIMIT 1`,
                [lineId]
            );
            if (!originalVariants || !originalVariants[0]) throw new Error('Original product not found');
            const orig = originalVariants[0];

            let targetVendor = await this.findOne(ctx, newVendorId);
            if (!targetVendor) throw new Error('Target vendor not found');

            if (!targetVendor.channelId || !targetVendor.sellerId) {
                targetVendor = await this.ensureNativeSellerAndChannel(ctx, targetVendor);
            }
            const newSellerChannelId = targetVendor.channelId || orig.sellerChannelId;

            if (newProductId) {
                const targetProduct = await this.productService.findOne(ctx, newProductId, ['variants']);
                if (!targetProduct || !targetProduct.variants || targetProduct.variants.length === 0) {
                    throw new Error('Target product variant not found');
                }
                variantId = String(targetProduct.variants[0].id);
            } else {
                const origProduct = await this.productService.findOne(ctx, orig.productId, ['translations']);
                const origTranslation = origProduct?.translations.find(t => t.languageCode === ctx.languageCode) || origProduct?.translations[0];
                const finalName = newProductName || origTranslation?.name || 'Reassigned Product';
                const finalSlug = (newProductName ? newProductName.toLowerCase().replace(/[^a-z0-9]+/g, '-') : (origTranslation?.slug || 'product')) + '-' + Date.now();

                const createdProduct = await this.productService.create(ctx, {
                    translations: [{
                        languageCode: ctx.languageCode,
                        name: finalName,
                        slug: finalSlug,
                        description: origTranslation?.description || '',
                    }],
                    enabled: true,
                    featuredAssetId: orig.featuredAssetId || undefined,
                    customFields: {
                        vendorId: targetVendor.id,
                        approvalStatus: 'approved',
                    } as any
                });

                // Ensure raw SQL customFieldsVendorid is directly updated
                try {
                    await this.connection.rawConnection.query(
                        `UPDATE product SET "customFieldsVendorid" = $1, "customFieldsApprovalstatus" = 'approved' WHERE id = $2`,
                        [targetVendor.id, createdProduct.id]
                    );
                } catch (err) {
                    Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
                }

                const vendorPrefix = (targetVendor.name || 'VND').substring(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, 'V');
                const createdVariants = await this.productVariantService.create(ctx, [{
                    productId: createdProduct.id,
                    sku: `${vendorPrefix}-${Date.now()}`,
                    price: priceInCents,
                    stockOnHand: 100,
                    translations: [{
                        languageCode: ctx.languageCode,
                        name: finalName,
                    }]
                }]);
                const createdVariant = createdVariants[0];
                variantId = String(createdVariant.id);

                if (targetVendor.channelId) {
                    try {
                        await this.channelService.assignToChannels(ctx, Product, createdProduct.id, [targetVendor.channelId]);
                        await this.channelService.assignToChannels(ctx, ProductVariant, createdVariant.id, [targetVendor.channelId]);
                        // Ensure channel price record exists
                        await this.connection.rawConnection.query(
                            `INSERT INTO product_variant_price ("createdAt", "updatedAt", "price", "channelId", "variantId")
                             VALUES (CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $1, $2, $3)
                             ON CONFLICT DO NOTHING`,
                            [priceInCents, targetVendor.channelId, createdVariant.id]
                        ).catch(() => null);
                    } catch (chanErr) {
                        Logger.error(`${'[reassignOrderLineToProduct] Channel assignment error:'} ${chanErr instanceof Error ? chanErr.message : String(chanErr)}`, 'VendorService', chanErr instanceof Error ? chanErr.stack : undefined);
                    }
                }

                // Copy option group assignments and variant option associations to preserve size/color/etc.
                try {
                    await this.connection.rawConnection.query(`
                        INSERT INTO product_option_groups_product_product ("productId", "productOptionGroupId")
                        SELECT $1, "productOptionGroupId"
                        FROM product_option_groups_product_product
                        WHERE "productId" = $2
                        ON CONFLICT DO NOTHING
                    `, [createdProduct.id, orig.productId]).catch(() => null);

                    await this.connection.rawConnection.query(`
                        INSERT INTO product_variant_options_product_option ("productVariantId", "productOptionId")
                        SELECT $1, "productOptionId"
                        FROM product_variant_options_product_option
                        WHERE "productVariantId" = $2
                        ON CONFLICT DO NOTHING
                    `, [createdVariant.id, orig.variantId]).catch(() => null);
                } catch (optErr) {
                    Logger.warn(`${'[reassignOrderLineToProduct] Option copy note:'} ${optErr instanceof Error ? optErr.message : String(optErr)}`, 'VendorService');
                }

                this.eventBus.publish(new ProductEvent(ctx, createdProduct, 'created', { id: createdProduct.id }));
            }

            const originalVendorId = orig.customFieldsAssignedvendorid || orig.originalVendorId;
            const origQuantity = orig.quantity || 1;

            // Use transactional repository on ctx so new ProductVariant and OrderLine share the same transaction
            const orderLineRepo = this.connection.getRepository(ctx, OrderLine);
            const origOrderLine = await orderLineRepo.findOne({
                where: { id: lineId },
                relations: ['taxCategory', 'shippingLine', 'featuredAsset']
            });

            if (origOrderLine) {
                origOrderLine.quantity = 0;
                origOrderLine.orderPlacedQuantity = 0;
                (origOrderLine.customFields as any) = {
                    ...(origOrderLine.customFields || {}),
                    sellerStatus: 'reassigned_to_other',
                    assignedVendorId: originalVendorId
                };
                await orderLineRepo.save(origOrderLine);

                const clonedLine = new OrderLine({
                    quantity: origQuantity,
                    orderPlacedQuantity: origQuantity,
                    listPrice: priceInCents,
                    initialListPrice: priceInCents,
                    listPriceIncludesTax: origOrderLine.listPriceIncludesTax,
                    adjustments: origOrderLine.adjustments,
                    taxLines: origOrderLine.taxLines,
                    sellerChannelId: newSellerChannelId,
                    shippingLine: origOrderLine.shippingLine,
                    productVariant: { id: variantId } as any,
                    taxCategory: origOrderLine.taxCategory,
                    featuredAsset: origOrderLine.featuredAsset,
                    order: { id: orderId } as any,
                    customFields: {
                        sellerStatus: 'pending',
                        assignedVendorId: newVendorId
                    } as any
                });
                await orderLineRepo.save(clonedLine);
            } else {
                // Raw fallback
                await this.connection.rawConnection.query(
                    `UPDATE order_line 
                     SET "customFieldsSellerstatus" = 'reassigned_to_other', "quantity" = 0, "orderPlacedQuantity" = 0, "customFieldsAssignedvendorid" = $1
                     WHERE id = $2`,
                    [originalVendorId, lineId]
                );
            }

            const rawOrder = await this.connection.rawConnection.query(
                `SELECT * FROM "order" WHERE id = $1 LIMIT 1`,
                [orderId]
            );
            if (rawOrder && rawOrder[0]) {
                const order = rawOrder[0];
                let vMap: Record<string, any> = {};
                try {
                    const vsStr = order.customFieldsVendorstatuses || order.customFieldsVendorStatuses || order.customFields?.vendorStatuses;
                    if (vsStr) {
                        vMap = typeof vsStr === 'string' ? JSON.parse(vsStr) : vsStr;
                    }
                } catch (e) {
                    Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
                }

                const activeLinesForOldVendor = await this.connection.rawConnection.query(
                    `SELECT COUNT(*)::int as count 
                     FROM order_line ol
                     JOIN product_variant pv ON ol."productVariantId" = pv.id
                     JOIN product p ON pv."productId" = p.id
                     WHERE ol."orderId" = $1 
                       AND ol.id != $2 
                       AND ol.quantity > 0 
                       AND (p."customFieldsVendorid" = $3 OR ol."customFieldsAssignedvendorid" = $3)`,
                    [orderId, lineId, originalVendorId]
                );
                
                const hasActiveLines = activeLinesForOldVendor[0]?.count > 0;
                if (!hasActiveLines) {
                    if (vMap[String(originalVendorId)]) {
                        vMap[String(originalVendorId)].sellerStatus = 'reassigned_to_other';
                        vMap[String(originalVendorId)].adminStatus = 'cancelled';
                    } else {
                        vMap[String(originalVendorId)] = { sellerStatus: 'reassigned_to_other', adminStatus: 'cancelled' };
                    }
                }

                vMap[String(newVendorId)] = {
                    sellerStatus: 'pending',
                    adminStatus: 'pending',
                    isPaid: false,
                    paymentStatus: 'PENDING'
                };

                const remainingLines = await this.connection.rawConnection.query(
                    `SELECT SUM("listPrice" * "quantity") as subtotal FROM order_line WHERE "orderId" = $1`,
                    [orderId]
                );
                const newSubtotal = Number(remainingLines[0]?.subtotal || 0);
                const shippingFee = Number(order.shippingWithTax || order.shipping || 500);
                const newTotal = newSubtotal + shippingFee;

                try {
                    await this.connection.rawConnection.query(
                        `UPDATE "order" 
                         SET "subTotalWithTax" = $1,
                             "subTotal" = $1,
                             "customFieldsSellerstatus" = 'pending',
                             "customFieldsVendorstatuses" = $2
                         WHERE id = $3`,
                        [newSubtotal, JSON.stringify(vMap), orderId]
                    );
                } catch (err2) {
                    Logger.error(`${'[reassignOrderLineToProduct] Error updating order:'} ${err2 instanceof Error ? err2.message : String(err2)}`, 'VendorService', err2 instanceof Error ? err2.stack : undefined);
                }

                // Notify new vendor
                try {
                    const newVendorRows = await this.connection.rawConnection.query(
                        `SELECT id, "userId", email, name FROM vendor WHERE id = $1 LIMIT 1`,
                        [newVendorId]
                    );
                    if (newVendorRows && newVendorRows[0] && newVendorRows[0].userId) {
                        await this.notificationsService.notify(ctx, {
                            userId: newVendorRows[0].userId.toString(),
                            eventType: 'VENDOR_EVENT',
                            title: 'Nouvelle Vente (Réassignation) !',
                            body: `Félicitations ! Une commande #${order.code} vous a été réassignée.`,
                            actionUrl: `/dashboard/orders/${order.id}`,
                            channels: ['IN_APP', 'PUSH'],
                            targetRole: 'VENDOR'
                        });
                    }
                } catch (notifErr: any) {
                    Logger.error(`${'[reassignOrderLineToProduct] Failed to send notification to new vendor:'} ${notifErr?.message || notifErr instanceof Error ? notifErr?.message || notifErr.message : String(notifErr?.message || notifErr)}`, 'VendorService', notifErr?.message || notifErr instanceof Error ? notifErr?.message || notifErr.stack : undefined);
                }
            }

            return true;
        } catch (e) {
            Logger.error(`${'[reassignOrderLineToProduct] Error:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
            throw e;
        }
    }

    async handleCustomerOrderCancellation(ctx: RequestContext, orderId: string): Promise<boolean> {
        try {
            const order = await this.connection.getRepository(ctx, Order).findOne({
                where: { id: orderId },
                relations: [
                    'lines',
                    'lines.productVariant',
                    'lines.productVariant.product',
                    'customer'
                ]
            });
            if (!order) {
                throw new Error('Order not found');
            }

            // 0. If the order is already delivered, customer cannot cancel
            const isAdminDelivered = (order.customFields as any)?.adminStatus === 'delivered' || (order.customFields as any)?.adminstatus === 'delivered';
            if (order.state === 'Delivered' || isAdminDelivered) {
                throw new Error('Une commande déjà livrée ne peut plus être annulée.');
            }

            // 1. Trigger Vendure native order cancellation state machine (releases inventory allocations)
            try {
                await this.orderService.transitionToState(ctx, orderId, 'Cancelled');
            } catch (err: any) {
                Logger.warn(`${'[handleCustomerOrderCancellation] Native transition warning:'} ${err?.message || err instanceof Error ? err?.message || err.message : String(err?.message || err)}`, 'VendorService');
            }

            // 2. Load existing vendor statuses map
            let vMap: Record<string, any> = {};
            try {
                if ((order.customFields as any)?.vendorStatuses) {
                    vMap = typeof (order.customFields as any).vendorStatuses === 'string'
                        ? JSON.parse((order.customFields as any).vendorStatuses)
                        : (order.customFields as any).vendorStatuses;
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }

            // Find all unique vendors involved in this order and their previous seller status
            const vendorLinesQuery = await this.connection.rawConnection.query(`
                SELECT 
                    ol.id as line_id,
                    ol."customFieldsSellerstatus" as line_seller_status,
                    COALESCE(ol."customFieldsAssignedvendorid", vc.id, p."customFieldsVendorid", o."customFieldsVendorid") as vendor_id
                FROM order_line ol
                INNER JOIN "order" o ON ol."orderId" = o.id
                LEFT JOIN vendor vc ON vc."channelId" = ol."sellerChannelId"
                LEFT JOIN product_variant pv ON ol."productVariantId" = pv.id
                LEFT JOIN product p ON pv."productId" = p.id
                WHERE ol."orderId" = $1
            `, [orderId]);

            const vendorMapWithStatus: Map<string, { wasReadyOrConfirmed: boolean }> = new Map();
            for (const row of vendorLinesQuery) {
                if (row.vendor_id) {
                    const vIdStr = String(row.vendor_id);
                    const lineStatus = row.line_seller_status || 'pending';
                    const isReady = lineStatus === 'ready_for_pickup' || lineStatus === 'confirmed' || lineStatus === 'approved';
                    const current = vendorMapWithStatus.get(vIdStr) || { wasReadyOrConfirmed: false };
                    if (isReady) current.wasReadyOrConfirmed = true;
                    vendorMapWithStatus.set(vIdStr, current);
                }
            }

            for (const [vId, vData] of Object.entries(vMap)) {
                if (vId && vId !== 'default') {
                    const isReady = (vData as any)?.sellerStatus === 'ready_for_pickup' || (vData as any)?.sellerStatus === 'confirmed';
                    const current = vendorMapWithStatus.get(vId) || { wasReadyOrConfirmed: false };
                    if (isReady) current.wasReadyOrConfirmed = true;
                    vendorMapWithStatus.set(vId, current);
                }
            }

            // Mark each vendor in vMap as cancelled & payment cancelled
            for (const vId of vendorMapWithStatus.keys()) {
                vMap[vId] = {
                    ...(vMap[vId] || {}),
                    sellerStatus: 'cancelled',
                    adminStatus: 'cancelled',
                    paymentStatus: 'CANCELLED',
                    isPaid: false,
                    cancelledAt: new Date().toISOString()
                };
            }

            // 3. Update main order table custom fields
            await this.connection.rawConnection.query(`
                UPDATE "order"
                SET state = 'Cancelled',
                    "customFieldsSellerstatus" = 'refused',
                    "customFieldsAdminstatus" = 'cancelled',
                    "customFieldsPaymentstatus" = 'CANCELLED',
                    "customFieldsIsvendorpaid" = false,
                    "customFieldsVendorstatuses" = $1
                WHERE id = $2
            `, [JSON.stringify(vMap), orderId]).catch(async () => {
                await this.connection.rawConnection.query(`
                    UPDATE "order"
                    SET state = 'Cancelled',
                        "customFieldsSellerStatus" = 'refused',
                        "customFieldsAdminStatus" = 'cancelled',
                        "customFieldsPaymentStatus" = 'CANCELLED',
                        "customFieldsIsVendorPaid" = false,
                        "customFieldsVendorStatuses" = $1
                    WHERE id = $2
                `, [JSON.stringify(vMap), orderId]);
            });

            // 4. Update all order lines to cancelled
            await this.connection.rawConnection.query(`
                UPDATE order_line
                SET "customFieldsSellerstatus" = 'cancelled'
                WHERE "orderId" = $1
            `, [orderId]).catch(async () => {
                await this.connection.rawConnection.query(`
                    UPDATE order_line
                    SET "customFieldsSellerStatus" = 'cancelled'
                    WHERE "orderId" = $1
                `, [orderId]);
            });

            // 5. Update sub-orders (aggregateOrderId)
            await this.connection.rawConnection.query(`
                UPDATE "order"
                SET state = 'Cancelled',
                    "customFieldsSellerstatus" = 'refused',
                    "customFieldsAdminstatus" = 'cancelled',
                    "customFieldsPaymentstatus" = 'CANCELLED',
                    "customFieldsIsvendorpaid" = false
                WHERE "aggregateOrderId" = $1
            `, [orderId]).catch(async () => {
                await this.connection.rawConnection.query(`
                    UPDATE "order"
                    SET state = 'Cancelled',
                        "customFieldsSellerStatus" = 'refused',
                        "customFieldsAdminStatus" = 'cancelled',
                        "customFieldsPaymentStatus" = 'CANCELLED',
                        "customFieldsIsVendorPaid" = false
                    WHERE "aggregateOrderId" = $1
                `, [orderId]);
            });

            // 6. Send notifications to all vendors involved
            for (const [vId, info] of vendorMapWithStatus.entries()) {
                try {
                    const vendorRows = await this.connection.rawConnection.query(`
                        SELECT id, "userId", email, name FROM vendor WHERE id = $1 LIMIT 1
                    `, [Number(vId)]);
                    const vRow = vendorRows[0];
                    if (vRow && vRow.userId) {
                        const isReadyOrPrepared = info.wasReadyOrConfirmed;
                        const notifTitle = isReadyOrPrepared
                            ? `⚠️ Commande #${order.code} Annulée (Colis Prêt)`
                            : `Commande #${order.code} Annulée`;
                        const notifBody = isReadyOrPrepared
                            ? `Le client a annulé la commande #${order.code}. Si votre colis a déjà été récupéré par le livreur, il vous sera retourné dans quelques instants. Sinon, ne l'expédiez pas et conservez votre marchandise.`
                            : `Le client a annulé la commande #${order.code}. Aucune action n'est requise de votre part.`;

                        await this.notificationsService.notify(ctx, {
                            userId: vRow.userId.toString(),
                            eventType: 'VENDOR_EVENT',
                            title: notifTitle,
                            body: notifBody,
                            actionUrl: `/dashboard/orders/${order.id}`,
                            channels: ['IN_APP', 'PUSH'],
                            targetRole: 'VENDOR'
                        });
                    }
                } catch (notifErr: any) {
                    Logger.error(`${`[handleCustomerOrderCancellation] Failed to notify vendor ${vId}:`} ${notifErr?.message || notifErr instanceof Error ? notifErr?.message || notifErr.message : String(notifErr?.message || notifErr)}`, 'VendorService', notifErr?.message || notifErr instanceof Error ? notifErr?.message || notifErr.stack : undefined);
                }
            }

            Logger.info(`[handleCustomerOrderCancellation] Successfully processed cancellation for order #${order.code} (ID: ${orderId})`, 'VendorService');
            return true;
        } catch (e: any) {
            Logger.error(`${'[handleCustomerOrderCancellation] Error:'} ${e?.message || e instanceof Error ? e?.message || e.message : String(e?.message || e)}`, 'VendorService', e?.message || e instanceof Error ? e?.message || e.stack : undefined);
            throw e;
        }
    }

    async deleteVendorOrder(ctx: RequestContext, orderId: string): Promise<boolean> {
        try {
            // First, find and delete any child/sub-orders if this is a parent order
            const childOrders: { id: string | number }[] = await this.connection.rawConnection.query(
                `SELECT id FROM "order" WHERE "aggregateOrderId" = $1`,
                [orderId]
            );
            for (const child of childOrders) {
                if (child?.id) {
                    await this.deleteVendorOrder(ctx, child.id.toString());
                }
            }

            await this.connection.rawConnection.query(`DELETE FROM refund WHERE "paymentId" IN (SELECT id FROM payment WHERE "orderId" = $1)`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM order_modification WHERE "paymentId" IN (SELECT id FROM payment WHERE "orderId" = $1) OR "orderId" = $1`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM payment WHERE "orderId" = $1`, [orderId]);
            
            await this.connection.rawConnection.query(`DELETE FROM stock_movement WHERE "orderLineId" IN (SELECT id FROM order_line WHERE "orderId" = $1)`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM order_line_reference WHERE "orderLineId" IN (SELECT id FROM order_line WHERE "orderId" = $1)`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM order_line WHERE "orderId" = $1`, [orderId]);
            
            await this.connection.rawConnection.query(`DELETE FROM shipping_line WHERE "orderId" = $1`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM surcharge WHERE "orderId" = $1`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM history_entry WHERE "orderId" = $1`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM order_promotions_promotion WHERE "orderId" = $1`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM order_channels_channel WHERE "orderId" = $1`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM order_fulfillments_fulfillment WHERE "orderId" = $1`, [orderId]);
            
            await this.connection.rawConnection.query(`UPDATE session SET "activeOrderId" = NULL WHERE "activeOrderId" = $1`, [orderId]);
            await this.connection.rawConnection.query(`DELETE FROM "order" WHERE id = $1`, [orderId]);
            return true;
        } catch (e) {
            Logger.error(`${'[deleteVendorOrder] Error deleting order:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
            throw e;
        }
    }

    async findAllProductsForVendor(ctx: RequestContext, vendorId: string): Promise<Product[]> {
        // Fast-path in-memory cache check (TTL: 60 seconds)
        const cached = this.vendorProductsCache.get(vendorId);
        const now = Date.now();
        if (cached && (now - cached.timestamp < 60000)) {
            return cached.products;
        }

        // 1. Get all product IDs created by vendor OR tagged via SellerOffers
        let productIds: string[] = [];
        let rawOffers: any[] = [];
        try {
            const rawRes = await this.connection.rawConnection.query(`
                SELECT DISTINCT p.id 
                FROM product p 
                WHERE p."deletedAt" IS NULL 
                  AND (
                    p.id IN (
                      SELECT pv."productId" 
                      FROM seller_offer so 
                      INNER JOIN product_variant pv ON so."productVariantId" = pv.id 
                      WHERE so."vendorId" = $1 AND pv."deletedAt" IS NULL
                    )
                    OR (p."customFieldsVendorid" = $1 AND EXISTS (
                      SELECT 1 FROM product_variant pv WHERE pv."productId" = p.id AND pv."deletedAt" IS NULL
                    ))
                  )
            `, [vendorId]);

            productIds = (rawRes || []).map((r: any) => String(r.id));
            if (productIds.length === 0) {
                this.vendorProductsCache.set(vendorId, { products: [], timestamp: now });
                return [];
            }

            rawOffers = await this.connection.rawConnection.query(`
                SELECT id, "productVariantId", price, stock, sku, "onPromotion", "promotionalPrice", status, "rejectionReason", "featuredAssetId"
                FROM seller_offer
                WHERE "vendorId" = $1
            `, [vendorId]);
        } catch (err: any) {
            Logger.error(`${'[findAllProductsForVendor] Direct query failed:'} ${err.message instanceof Error ? err.message.message : String(err.message)}`, 'VendorService', err.message instanceof Error ? err.message.stack : undefined);
            return [];
        }

        // 2. Load products with essential relations (avoid massive cartesian joins)
        let products: Product[] = [];
        const offerAssetMap = new Map<string, any>();
        try {
            const adminCtx = await this.getSuperAdminContext(ctx);
            
            // Load offer featured assets if any
            const offerAssetIds = Array.from(new Set((rawOffers || []).map((o: any) => o.featuredAssetId).filter(Boolean)));
            if (offerAssetIds.length > 0) {
                const assets = await this.connection.getRepository(adminCtx, Asset).findByIds(offerAssetIds);
                for (const a of assets) {
                    offerAssetMap.set(String(a.id), a);
                }
            }

            products = await this.connection.getRepository(adminCtx, Product)
                .createQueryBuilder('product')
                .leftJoinAndSelect('product.translations', 'translations')
                .leftJoinAndSelect('product.featuredAsset', 'featuredAsset')
                .leftJoinAndSelect('product.variants', 'variants')
                .leftJoinAndSelect('variants.featuredAsset', 'variantFeaturedAsset')
                .leftJoinAndSelect('variants.productVariantPrices', 'prices')
                .leftJoinAndSelect('variants.options', 'options')
                .leftJoinAndSelect('options.group', 'group')
                .where('product.id IN (:...productIds)', { productIds })
                .andWhere('product.deletedAt IS NULL')
                .orderBy('product.createdAt', 'DESC')
                .getMany();
        } catch (err: any) {
            Logger.error(`${'[findAllProductsForVendor] Products QueryBuilder failed:'} ${err.message instanceof Error ? err.message.message : String(err.message)}`, 'VendorService', err.message instanceof Error ? err.message.stack : undefined);
            return [];
        }

        // 3. Map offers by variantId for rapid lookup
        const offerMap = new Map<string, any>();
        for (const offer of rawOffers || []) {
            offerMap.set(String(offer.productVariantId), offer);
        }

        // 4. Overlay seller-specific offer values on each product variant
        const resultProducts: Product[] = [];
        for (const origP of products) {
            const isOwner = String((origP.customFields as any)?.vendorId || (origP.customFields as any)?.vendor?.id || (origP as any)?.customFieldsVendorid || '') === String(vendorId);

            if (!origP.variants || origP.variants.length === 0) {
                continue; // Skip product entirely if it has 0 variants
            }

            // Clone product instance to prevent cross-vendor contamination
            const p: any = Object.create(Product.prototype);
            for (const key of Object.keys(origP)) {
                p[key] = (origP as any)[key];
            }
            p.name = origP.translations?.[0]?.name || origP.name || (origP as any).name || 'Produit';
            p.slug = origP.translations?.[0]?.slug || origP.slug || (origP as any).slug || String(origP.id);
            p.description = origP.translations?.[0]?.description || origP.description || '';

            const prodCollections = new Map<string, any>();
            for (const vr of origP.variants || []) {
                for (const col of (vr as any).collections || []) {
                    prodCollections.set(String(col.id), col);
                }
            }
            p.collections = Array.from(prodCollections.values());

            p.variants = origP.variants.map((origV: ProductVariant) => {
                const v: any = Object.create(ProductVariant.prototype);
                for (const key of Object.keys(origV)) {
                    if (key === 'price' || key === 'priceWithTax') continue;
                    v[key] = (origV as any)[key];
                }
                v.customFields = { ...(origV.customFields || {}) };
                v.productVariantPrices = origV.productVariantPrices ? origV.productVariantPrices.map((pr: any) => ({ ...pr })) : [];
                return v as ProductVariant;
            });

            // If not owner (grafted offers), strictly filter to the variants where this vendor has an offer
            if (!isOwner) {
                p.variants = p.variants.filter((v: ProductVariant) => !v.deletedAt && offerMap.has(String(v.id)));
            } else {
                p.variants = p.variants.filter((v: ProductVariant) => !v.deletedAt && (offerMap.has(String(v.id)) || !offerMap.size));
            }

            if (p.variants.length === 0) {
                continue; // Skip product entirely if vendor has no active variants / offers
            }

            for (const v of p.variants) {
                const variantIdStr = String(v.id);
                const offer = offerMap.get(variantIdStr);

                // Ensure human-friendly name (Product name + option values)
                const optNames = (v.options || []).map((o: any) => o.translations?.[0]?.name || o.name || o.code).filter(Boolean).join(' ');
                const baseProdName = p.translations?.[0]?.name || p.name || 'Produit';
                const currentName = v.translations?.[0]?.name || (v as any).name || '';
                if (!currentName || currentName.includes('Option ') || currentName.includes('Option 2') || currentName.startsWith('Option')) {
                    const friendlyName = optNames ? `${baseProdName} ${optNames}` : baseProdName;
                    if (v.translations?.[0]) v.translations[0].name = friendlyName;
                    (v as any).name = friendlyName;
                }

                if (offer) {
                    const offerPrice = Number(offer.price);
                    const offerStock = Number(offer.stock);
                    v.productVariantPrices = [
                        {
                            id: 'offer-' + v.id,
                            price: offerPrice,
                            channelId: ctx.channelId,
                            currencyCode: ((ctx.channel as any)?.currencyCode || (ctx.channel as any)?.defaultCurrencyCode || 'XOF') as any,
                        } as any,
                    ];
                    (v as any).listPrice = offerPrice;
                    Object.defineProperty(v, 'price', { value: offerPrice, writable: true, configurable: true, enumerable: true });
                    Object.defineProperty(v, 'priceWithTax', { value: offerPrice, writable: true, configurable: true, enumerable: true });
                    (v as any).stockOnHand = offerStock;
                    if (offer.sku) v.sku = offer.sku;

                    if (offer.featuredAssetId && offerAssetMap.has(String(offer.featuredAssetId))) {
                        const offerAsset = offerAssetMap.get(String(offer.featuredAssetId));
                        v.featuredAsset = offerAsset;
                        (v as any).featuredAssetId = String(offer.featuredAssetId);
                    }
                    
                    const offerPromoActive = Boolean(offer.onPromotion && offer.promotionalPrice != null && offer.promotionalPrice > 0);
                    const variantPromoActive = Boolean((v.customFields as any)?.onPromotion && (v.customFields as any)?.promotionalPrice > 0);
                    v.customFields = {
                        ...(v.customFields || {}),
                        onPromotion: offerPromoActive || variantPromoActive,
                        promotionalPrice: offerPromoActive
                            ? offer.promotionalPrice
                            : (variantPromoActive ? (v.customFields as any).promotionalPrice : null),
                        offerStatus: offer.status,
                        rejectionReason: offer.rejectionReason,
                    } as any;
                } else if ((v as any).listPrice || (v as any).price) {
                    const fallbackPrice = Number((v as any).listPrice || (v as any).price);
                    (v as any).listPrice = fallbackPrice;
                    Object.defineProperty(v, 'price', { value: fallbackPrice, writable: true, configurable: true, enumerable: true });
                    Object.defineProperty(v, 'priceWithTax', { value: fallbackPrice, writable: true, configurable: true, enumerable: true });
                }
            }

            // For non-owners, if the first variant has a custom offer photo, make it the product thumbnail on vendor view
            if (!isOwner && p.variants.length > 0 && p.variants[0].featuredAsset) {
                p.featuredAsset = p.variants[0].featuredAsset;
            }

            resultProducts.push(p);
        }

        this.vendorProductsCache.set(vendorId, { products: resultProducts, timestamp: Date.now() });
        return resultProducts;
    }

    async create(ctx: RequestContext, input: {
        name?: string;
        firstName?: string;
        lastName?: string;
        email?: string;
        phoneNumber?: string;
        address?: string;
        description?: string;
        logoId?: string;
        logo?: any; // Upload
        coverImageId?: string;
        coverImage?: any; // Upload
        zone?: string;
        deliveryInfo?: string;
        returnPolicy?: string;
        rating?: number;
        ratingCount?: number;
        type?: string;
        commissionRate?: number;

        rccmNumber?: string;
        rccmFile?: any; // Upload
        ifuNumber?: string;
        ifuFile?: any; // Upload
        idCardNumber?: string;
        idCardFile?: any; // Upload
        website?: string;
        facebook?: string;
        instagram?: string;

        dynamicDetails?: any;

        userId?: string;
        password?: string;

        // Geolocation Inputs
        latitude?: number;
        longitude?: number;
        locationId?: string | number;
        physicalMarketId?: string | number;
        marketIds?: string[] | number[];
    }): Promise<Vendor> {
        // Generate defaults if missing
        const timestamp = new Date().getTime();
        const finalName = input.name || `Vendor ${timestamp}`;
        const finalEmail = input.email || `no-email-${timestamp}@ahizan.com`; // Placeholder email

        // Create SuperAdmin Context for the entire operation
        const adminCtx = await this.getSuperAdminContext(ctx);
        Logger.info('VendorService.create: Starting with SuperAdmin context', 'VendorService');

        // --- EMAIL & PASSWORD VALIDATIONS ---
        if (!input.email || input.email.trim() === '') {
            throw new UserInputError("L'adresse email est obligatoire.");
        }

        if (!input.userId) {
            if (!input.password || input.password.trim() === '') {
                throw new UserInputError("Le mot de passe est obligatoire.");
            }
            
            // Check if user with same identifier already exists
            const existingUser = await this.connection.getRepository(ctx, User).findOne({
                where: { identifier: input.email }
            });
            if (existingUser) {
                throw new UserInputError(`L'adresse email "${input.email}" est déjà utilisée par un autre compte.`);
            }
        }

        // Check if vendor profile already exists for userId or email before creating
        if (input.userId) {
            const existingByUserId = await this.findByUserId(ctx, input.userId);
            if (existingByUserId) {
                Logger.info(`VendorService.create: Vendor profile already exists for user ${input.userId} (ID: ${existingByUserId.id}). Updating.`, 'VendorService');
                return this.update(ctx, existingByUserId.id.toString(), input as any);
            }
        } else if (input.email && !input.email.startsWith('no-email-')) {
            const existingByEmail = await this.connection.getRepository(ctx, Vendor).findOne({
                where: { email: input.email },
                relations: ['logo', 'coverImage', 'user']
            });
            if (existingByEmail) {
                Logger.info(`VendorService.create: Vendor profile already exists for email ${input.email} (ID: ${existingByEmail.id}). Updating.`, 'VendorService');
                return this.update(ctx, existingByEmail.id.toString(), input as any);
            }
        }

        // Ensure dynamicDetails is initialized
        if (!input.dynamicDetails) {
            input.dynamicDetails = {};
        }

        // Map firstName and lastName to dynamicDetails if present (so they are saved)
        if (input.firstName) input.dynamicDetails['firstName'] = input.firstName;
        if (input.lastName) input.dynamicDetails['lastName'] = input.lastName;
        // Also map implicitly if they are passed as top-level args but validation expects them
        // (This step handles the mapping before validation loop)

        // --- VALIDATION OF DYNAMIC FIELDS (Server-Side - Shop API Only) ---
        if (ctx.apiType === 'shop') {
            const registrationFields = await this.connection.getRepository(ctx, RegistrationField).find({
                where: { enabled: true }
            });

            for (const field of registrationFields) {
                if (field.required) {
                    let isPresent = false;
                    const fieldName = field.name;

                    // Check standard fields mapped in input
                    if (fieldName === 'name') isPresent = !!input.name;
                    else if (fieldName === 'firstName') isPresent = !!input.firstName || !!input.dynamicDetails['firstName'];
                    else if (fieldName === 'lastName') isPresent = !!input.lastName || !!input.dynamicDetails['lastName'];
                    else if (fieldName === 'email') isPresent = !!input.email;
                    else if (fieldName === 'phoneNumber') isPresent = !!input.phoneNumber;
                    else if (fieldName === 'address') isPresent = !!input.address;
                    else if (fieldName === 'description') isPresent = !!input.description;
                    else if (fieldName === 'zone') isPresent = !!input.zone;
                    else if (fieldName === 'deliveryInfo') isPresent = !!input.deliveryInfo;
                    else if (fieldName === 'returnPolicy') isPresent = !!input.returnPolicy;
                    else if (fieldName === 'type') isPresent = !!input.type;
                    else if (fieldName === 'website') isPresent = !!input.website;
                    else if (fieldName === 'facebook') isPresent = !!input.facebook;
                    else if (fieldName === 'instagram') isPresent = !!input.instagram;
                    else if (fieldName === 'rccmNumber') isPresent = !!input.rccmNumber;
                    else if (fieldName === 'ifuNumber') isPresent = !!input.ifuNumber;
                    else if (fieldName === 'idCardNumber') isPresent = !!input.idCardNumber;
                    else if (fieldName === 'locationId') isPresent = !!input.locationId;

                    // Check file fields
                    else if (fieldName === 'rccmFile') isPresent = !!input.rccmFile && input.rccmFile.size > 0;
                    else if (fieldName === 'ifuFile') isPresent = !!input.ifuFile && input.ifuFile.size > 0;
                    else if (fieldName === 'idCardFile') isPresent = !!input.idCardFile && input.idCardFile.size > 0;
                    else if (fieldName === 'logo') isPresent = !!input.logoId; // Or check input.logo if handled differently
                    else if (fieldName === 'coverImage') isPresent = !!input.coverImageId;

                    // Check dynamicDetails for other fields
                    else {
                        isPresent = input.dynamicDetails && input.dynamicDetails[fieldName] !== undefined && input.dynamicDetails[fieldName] !== null && input.dynamicDetails[fieldName] !== '';
                    }

                    if (!isPresent) {
                        throw new UserInputError(`Le champ "${field.label}" est obligatoire.`);
                    }
                }
            }
        }
        // --------------------------------------------------

        const vendor = new Vendor({
            name: finalName,
            email: finalEmail,
            phoneNumber: input.phoneNumber,
            address: input.address,
            description: input.description,
            zone: input.zone,
            deliveryInfo: input.deliveryInfo,
            returnPolicy: input.returnPolicy,
            rating: input.rating || 0,
            ratingCount: input.ratingCount || 0,
            type: input.type as any || 'INDIVIDUAL',
            status: VendorStatus.PENDING,
            commissionRate: input.commissionRate !== undefined ? Number(input.commissionRate) : 10,

            rccmNumber: input.rccmNumber,
            ifuNumber: input.ifuNumber,
            idCardNumber: input.idCardNumber,
            website: input.website,
            facebook: input.facebook,
            instagram: input.instagram,

            paymentMethod: (input as any).paymentMethod,
            mobileMoneyProvider: (input as any).mobileMoneyProvider,
            mobileMoneyNumber: (input as any).mobileMoneyNumber,
            bankName: (input as any).bankName,
            bankAccountNumber: (input as any).bankAccountNumber,
            latitude: input.latitude,
            longitude: input.longitude,
            locationId: input.locationId ? Number(input.locationId) : undefined,
            physicalMarketId: input.physicalMarketId ? Number(input.physicalMarketId) : undefined,
            marketIds: input.marketIds ? input.marketIds.map(id => Number(id)) : [],

            dynamicDetails: input.dynamicDetails,
        });

        if (input.logoId) {
            vendor.logo = await this.connection.getEntityOrThrow(adminCtx, Asset, input.logoId);
        }

        if (input.coverImageId) {
            vendor.coverImage = await this.connection.getEntityOrThrow(adminCtx, Asset, input.coverImageId);
        }

        // Handle File Uploads
        if (input.logo) {
            // Check if file is a GIF - if so, skip Sharp processing to preserve animation
            const isGif = input.logo.mimetype === 'image/gif' || input.logo.filename?.toLowerCase().endsWith('.gif');

            if (isGif) {
                // For GIFs, we need to save the file directly without processing
                const fs = require('fs');
                const path = require('path');
                const assetsDir = path.join(__dirname, '../../../static/assets');
                const uniqueName = `${Date.now()}-${input.logo.filename}`;
                const filePath = path.join(assetsDir, uniqueName);

                // Ensure directory exists
                if (!fs.existsSync(assetsDir)) {
                    fs.mkdirSync(assetsDir, { recursive: true });
                }

                // Write file directly
                const buffer = await input.logo.buffer;
                fs.writeFileSync(filePath, buffer);

                // Create asset record manually
                const asset = new Asset();
                asset.name = input.logo.filename;
                asset.type = 'IMAGE' as any;
                asset.mimeType = 'image/gif';
                asset.source = `/assets/${uniqueName}`;
                asset.preview = `/assets/${uniqueName}`;
                asset.fileSize = buffer.length;
                asset.width = 0;
                asset.height = 0;
                asset.focalPoint = { x: 0.5, y: 0.5 };

                const savedAsset = await this.connection.getRepository(adminCtx, Asset).save(asset);
                if (!(savedAsset as any).errorCode) {
                    vendor.logo = savedAsset as Asset;
                }
            } else {
                const asset = await this.assetService.create(adminCtx, { file: input.logo, tags: ['vendor-logo'] });
                if (!(asset as any).errorCode) {
                    vendor.logo = asset as Asset;
                }
            }
        }
        if (input.coverImage) {
            // Check if file is a GIF - if so, skip Sharp processing to preserve animation
            const isGif = input.coverImage.mimetype === 'image/gif' || input.coverImage.filename?.toLowerCase().endsWith('.gif');

            if (isGif) {
                // For GIFs, we need to save the file directly without processing
                const fs = require('fs');
                const path = require('path');
                const assetsDir = path.join(__dirname, '../../../static/assets');
                const uniqueName = `${Date.now()}-${input.coverImage.filename}`;
                const filePath = path.join(assetsDir, uniqueName);

                // Ensure directory exists
                if (!fs.existsSync(assetsDir)) {
                    fs.mkdirSync(assetsDir, { recursive: true });
                }

                // Write file directly
                const buffer = await input.coverImage.buffer;
                fs.writeFileSync(filePath, buffer);

                // Create asset record manually
                const asset = new Asset();
                asset.name = input.coverImage.filename;
                asset.type = 'IMAGE' as any;
                asset.mimeType = 'image/gif';
                asset.source = `/assets/${uniqueName}`;
                asset.preview = `/assets/${uniqueName}`;
                asset.fileSize = buffer.length;
                asset.width = 0;
                asset.height = 0;
                asset.focalPoint = { x: 0.5, y: 0.5 };

                const savedAsset = await this.connection.getRepository(adminCtx, Asset).save(asset);
                if (!(savedAsset as any).errorCode) {
                    vendor.coverImage = savedAsset as Asset;
                }
            } else {
                const asset = await this.assetService.create(adminCtx, { file: input.coverImage, tags: ['vendor-cover'] });
                if (!(asset as any).errorCode) {
                    vendor.coverImage = asset as Asset;
                }
            }
        }
        if (input.rccmFile) {
            const asset = await this.assetService.create(adminCtx, { file: input.rccmFile, tags: ['vendor-doc', 'rccm'] });
            if (!(asset as any).errorCode) {
                vendor.rccmFile = asset as Asset;
            }
        }
        if (input.ifuFile) {
            const asset = await this.assetService.create(adminCtx, { file: input.ifuFile, tags: ['vendor-doc', 'ifu'] });
            if (!(asset as any).errorCode) {
                vendor.ifuFile = asset as Asset;
            }
        }
        if (input.idCardFile) {
            const asset = await this.assetService.create(adminCtx, { file: input.idCardFile, tags: ['vendor-doc', 'id-card'] });
            if (!(asset as any).errorCode) {
                vendor.idCardFile = asset as Asset;
            }
        }

        // Link to user if userId provided (for authenticated users)
        if (input.userId) {
            vendor.user = await this.connection.getEntityOrThrow(adminCtx, User, input.userId);
        } else if (input.password) {
            // Create a new user account for the vendor
            const passwordHash = await this.passwordCipher.hash(input.password);

            const newUser = await this.connection.getRepository(adminCtx, User).save(
                new User({
                    identifier: finalEmail,
                    verified: true,
                })
            );

            await this.connection.getRepository(adminCtx, NativeAuthenticationMethod).save(
                new NativeAuthenticationMethod({
                    identifier: finalEmail,
                    passwordHash,
                    user: newUser
                })
            );

            // Assign Vendor Role (this also creates an Administrator if not present)
            await this.assignVendorRole(adminCtx, newUser.id.toString());



            // Create Customer for Shop Access (if not already exists)
            const existingCustomer = await this.connection.getRepository(adminCtx, Customer).findOne({
                where: { user: { id: newUser.id } }
            });
            if (!existingCustomer) {
                Logger.info('VendorService.create: Creating Customer entity for user...', 'VendorService');
                await this.connection.getRepository(adminCtx, Customer).save(
                    new Customer({
                        emailAddress: finalEmail,
                        firstName: finalName.split(' ')[0] || 'Vendor',
                        lastName: finalName.split(' ')[1] || 'Customer',
                        user: newUser,
                    })
                );
                Logger.info('VendorService.create: Customer entity created.', 'VendorService');
            }


            vendor.user = newUser;
        }

        // Save Geolocation & Markets
        if (input.latitude !== undefined) {
            vendor.latitude = input.latitude;
        }
        if (input.longitude !== undefined) {
            vendor.longitude = input.longitude;
        }
        if (input.locationId) {
            vendor.locationId = Number(input.locationId);
        }
        if (input.physicalMarketId) {
            vendor.physicalMarketId = Number(input.physicalMarketId);
        }
        if (input.marketIds && input.marketIds.length > 0) {
            vendor.marketIds = input.marketIds.map(id => Number(id));
        }

        const newVendor = await this.connection.getRepository(adminCtx, Vendor).save(vendor);
        this.eventBus.publish(new VendorEvent(adminCtx, newVendor, 'created', input));
        Logger.info('VendorService.create: Registration completed successfully', 'VendorService');
        return newVendor;
    }

    async update(ctx: RequestContext, id: string, input: Partial<Vendor> & { 
        logoId?: string; 
        logo?: any; 
        coverImageId?: string; 
        coverImage?: any; 
        rejectionReason?: string; 
        dynamicDetails?: any; 
        latitude?: number; 
        longitude?: number; 
        locationId?: string | number; 
        physicalMarketId?: string | number; 
        marketIds?: string[] | number[];
        rccmFile?: any;
        ifuFile?: any;
        idCardFile?: any;
        rccmFileId?: string;
        ifuFileId?: string;
        idCardFileId?: string;
    }): Promise<Vendor> {
        const vendor = await this.findOne(ctx, id);
        if (!vendor) {
            throw new Error(`Vendor with id ${id} not found`);
        }

        const oldStatus = vendor.status;
        const previousName = vendor.name;

        // Logic for Rejection / Suspension Reason
        if (input.status === VendorStatus.REJECTED && input.rejectionReason) {
            vendor.rejectionReason = input.rejectionReason;
        } else if (input.status === VendorStatus.SUSPENDED) {
            if ((input as any).suspensionReason || (input as any).reason) {
                vendor.suspensionReason = (input as any).suspensionReason || (input as any).reason;
            }
        } else if (input.status === VendorStatus.APPROVED) {
            vendor.rejectionReason = ''; // Clear reason on approval
            vendor.suspensionReason = '';
        }

        // Logic for Re-submission (if REJECTED and updating details)
        if (vendor.status === VendorStatus.REJECTED && !input.status && Object.keys(input).length > 0) {
            // Vendor is updating profile, reset to PENDING
            vendor.status = VendorStatus.PENDING;
            vendor.rejectionReason = '';
        }

        const updated = Object.assign(vendor, input);

        if (input.logoId) {
            updated.logo = await this.connection.getEntityOrThrow(ctx, Asset, input.logoId);
        }
        if (input.rccmFileId) {
            updated.rccmFile = await this.connection.getEntityOrThrow(ctx, Asset, input.rccmFileId);
        }
        if (input.rccmFile) {
            const asset = await this.assetService.create(ctx, { file: input.rccmFile, tags: ['vendor-doc', 'rccm'] });
            if (!(asset as any).errorCode) {
                updated.rccmFile = asset as Asset;
            }
        }
        if (input.ifuFileId) {
            updated.ifuFile = await this.connection.getEntityOrThrow(ctx, Asset, input.ifuFileId);
        }
        if (input.ifuFile) {
            const asset = await this.assetService.create(ctx, { file: input.ifuFile, tags: ['vendor-doc', 'ifu'] });
            if (!(asset as any).errorCode) {
                updated.ifuFile = asset as Asset;
            }
        }
        if (input.idCardFileId) {
            updated.idCardFile = await this.connection.getEntityOrThrow(ctx, Asset, input.idCardFileId);
        }
        if (input.idCardFile) {
            const asset = await this.assetService.create(ctx, { file: input.idCardFile, tags: ['vendor-doc', 'idcard'] });
            if (!(asset as any).errorCode) {
                updated.idCardFile = asset as Asset;
            }
        }
        if (input.logo) {
            // Check if file is a GIF - if so, skip Sharp processing to preserve animation
            const isGif = input.logo.mimetype === 'image/gif' || input.logo.filename?.toLowerCase().endsWith('.gif');

            if (isGif) {
                // For GIFs, we need to save the file directly without processing
                const fs = require('fs');
                const path = require('path');
                const assetsDir = path.join(__dirname, '../../../static/assets');
                const uniqueName = `${Date.now()}-${input.logo.filename}`;
                const filePath = path.join(assetsDir, uniqueName);

                // Ensure directory exists
                if (!fs.existsSync(assetsDir)) {
                    fs.mkdirSync(assetsDir, { recursive: true });
                }

                // Write file directly
                const buffer = await input.logo.buffer;
                fs.writeFileSync(filePath, buffer);

                // Create asset record manually
                const asset = new Asset();
                asset.name = input.logo.filename;
                asset.type = 'IMAGE' as any;
                asset.mimeType = 'image/gif';
                asset.source = `/assets/${uniqueName}`;
                asset.preview = `/assets/${uniqueName}`;
                asset.fileSize = buffer.length;
                asset.width = 0;
                asset.height = 0;
                asset.focalPoint = { x: 0.5, y: 0.5 };

                const savedAsset = await this.connection.getRepository(ctx, Asset).save(asset);
                if (!(savedAsset as any).errorCode) {
                    updated.logo = savedAsset as Asset;
                }
            } else {
                const asset = await this.assetService.create(ctx, { file: input.logo, tags: ['vendor-logo'] });
                if (!(asset as any).errorCode) {
                    updated.logo = asset as Asset;
                }
            }
        }
        if (input.coverImageId) {
            updated.coverImage = await this.connection.getEntityOrThrow(ctx, Asset, input.coverImageId);
        }
        if (input.coverImage) {
            // Check if file is a GIF - if so, skip Sharp processing to preserve animation
            const isGif = input.coverImage.mimetype === 'image/gif' || input.coverImage.filename?.toLowerCase().endsWith('.gif');

            if (isGif) {
                // For GIFs, we need to save the file directly without processing
                const fs = require('fs');
                const path = require('path');
                const assetsDir = path.join(__dirname, '../../../static/assets');
                const uniqueName = `${Date.now()}-${input.coverImage.filename}`;
                const filePath = path.join(assetsDir, uniqueName);

                // Ensure directory exists
                if (!fs.existsSync(assetsDir)) {
                    fs.mkdirSync(assetsDir, { recursive: true });
                }

                // Write file directly
                const buffer = await input.coverImage.buffer;
                fs.writeFileSync(filePath, buffer);

                // Create asset record manually
                const asset = new Asset();
                asset.name = input.coverImage.filename;
                asset.type = 'IMAGE' as any;
                asset.mimeType = 'image/gif';
                asset.source = `/assets/${uniqueName}`;
                asset.preview = `/assets/${uniqueName}`;
                asset.fileSize = buffer.length;
                asset.width = 0;
                asset.height = 0;
                asset.focalPoint = { x: 0.5, y: 0.5 };

                const savedAsset = await this.connection.getRepository(ctx, Asset).save(asset);
                if (!(savedAsset as any).errorCode) {
                    updated.coverImage = savedAsset as Asset;
                }
            } else {
                const asset = await this.assetService.create(ctx, { file: input.coverImage, tags: ['vendor-cover'] });
                if (!(asset as any).errorCode) {
                    updated.coverImage = asset as Asset;
                }
            }
        }

        // Save Geolocation & Markets
        if (input.latitude !== undefined) {
            updated.latitude = input.latitude;
        }
        if (input.longitude !== undefined) {
            updated.longitude = input.longitude;
        }
        if (input.locationId !== undefined) {
            updated.locationId = input.locationId ? Number(input.locationId) : null as any;
        }
        if (input.physicalMarketId !== undefined) {
            updated.physicalMarketId = input.physicalMarketId ? Number(input.physicalMarketId) : null as any;
        }
        if (input.marketIds !== undefined) {
            updated.marketIds = input.marketIds ? input.marketIds.map(id => Number(id)) : [];
        }

        const savedVendor = await this.connection.getRepository(ctx, Vendor).save(updated);
        this.eventBus.publish(new VendorEvent(ctx, savedVendor, 'updated', input));

        if (input.latitude !== undefined || input.longitude !== undefined) {
            await this.syncPrimaryStockLocationGps(ctx, savedVendor, previousName);
        }

        // Handle status change
        if (input.status && input.status !== oldStatus) {
            this.eventBus.publish(new VendorEvent(ctx, savedVendor, 'statusChanged', input));

            // Automatically create Seller, Channel, and channel-scoped Role & Admin when approved
            if (input.status === VendorStatus.APPROVED) {
                try {
                    const syncedVendor = await this.ensureNativeSellerAndChannel(ctx, savedVendor);
                    return syncedVendor;
                } catch (syncErr) {
                    Logger.error(`${'[VendorService] Error ensuring native Seller/Channel on approval:'} ${syncErr instanceof Error ? syncErr.message : String(syncErr)}`, 'VendorService', syncErr instanceof Error ? syncErr.stack : undefined);
                }
            }
        }

        return savedVendor;
    }

    async getVendorByProductId(ctx: RequestContext, productId: string): Promise<Vendor | undefined> {
        const product = await this.connection.getEntityOrThrow(ctx, Product, productId, {
            relations: ['customFields.vendor'],
        });
        return (product.customFields as any).vendor;
    }

    async validateOrderForVendor(ctx: RequestContext, orderId: string, newVendorId: string): Promise<boolean> {
        const order = await this.connection.getEntityOrThrow(ctx, Order, orderId, {
            relations: ['lines', 'lines.productVariant', 'lines.productVariant.product', 'lines.productVariant.product.customFields.vendor'],
        });

        if (order.lines.length === 0) {
            return true;
        }

        const existingVendorId = (order.customFields as any).vendor?.id;

        if (existingVendorId && existingVendorId.toString() !== newVendorId) {
            return false;
        }

        for (const line of order.lines) {
            const lineVendor = (line.productVariant.product.customFields as any).vendor;
            if (lineVendor && lineVendor.id.toString() !== newVendorId) {
                return false;
            }
        }

        return true;
    }

    // -----------------------------------------------
    // WALLET MANAGEMENT
    // -----------------------------------------------

    /**
     * Credit (add funds) to a vendor's wallet.
     * Called by Super-Admin after receiving real payment (Mobile Money, bank transfer, etc.)
     */
    async creditWallet(ctx: RequestContext, vendorId: string, amount: number): Promise<Vendor> {
        const vendor = await this.findOne(ctx, vendorId);
        if (!vendor) throw new Error(`Vendor ${vendorId} not found`);
        vendor.walletBalance = (vendor.walletBalance || 0) + amount;
        return this.connection.getRepository(ctx, Vendor).save(vendor);
    }

    /**
     * Debit (remove funds) from a vendor's wallet.
     * Called internally when a commission is due, or manually by Super-Admin.
     */
    async debitWallet(ctx: RequestContext, vendorId: string, amount: number): Promise<Vendor> {
        const vendor = await this.findOne(ctx, vendorId);
        if (!vendor) throw new Error(`Vendor ${vendorId} not found`);
        vendor.walletBalance = (vendor.walletBalance || 0) - amount;
        return this.connection.getRepository(ctx, Vendor).save(vendor);
    }

    /**
     * Toggle whether a vendor is allowed to have a negative wallet balance (i.e. still accept orders).
     */
    async setAllowNegativeBalance(ctx: RequestContext, vendorId: string, allow: boolean): Promise<Vendor> {
        const vendor = await this.findOne(ctx, vendorId);
        if (!vendor) throw new Error(`Vendor ${vendorId} not found`);
        vendor.allowNegativeBalance = allow;
        return this.connection.getRepository(ctx, Vendor).save(vendor);
    }

    /**
     * Check if a vendor can accept a new order given a commission amount.
     * Returns true if:
     *   - allowNegativeBalance is enabled (no restriction), OR
     *   - walletBalance >= commission amount
     */
    canAcceptOrder(vendor: Vendor, commissionAmount: number): boolean {
        if (vendor.allowNegativeBalance) return true;
        return (vendor.walletBalance || 0) >= commissionAmount;
    }

    async setOrderVendor(ctx: RequestContext, orderId: string, vendorId: string) {
        await this.connection.getRepository(ctx, Order).update(orderId, {
            customFields: {
                vendor: { id: vendorId }
            }
        });
    }

    async setOrderCommission(ctx: RequestContext, orderId: string, commission: number, rate: number) {
        try {
            await this.connection.rawConnection.query(
                `UPDATE "order" 
                 SET "customFieldsCommissionamount" = $1,
                     "customFieldsCommissionrate" = $2
                 WHERE id = $3`,
                [commission, rate, orderId]
            );
        } catch (e) {
            Logger.error(`${'[setOrderCommission] Direct SQL failed, trying alternative casing...'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
            try {
                await this.connection.rawConnection.query(
                    `UPDATE "order" 
                     SET "customFieldsCommissionAmount" = $1,
                         "customFieldsCommissionRate" = $2
                     WHERE id = $3`,
                    [commission, rate, orderId]
                );
            } catch (err2) {
                Logger.error(`${'[setOrderCommission] All direct SQL updates failed:'} ${err2 instanceof Error ? err2.message : String(err2)}`, 'VendorService', err2 instanceof Error ? err2.stack : undefined);
            }
        }
    }

    /**
     * Get or create the Vendor role with appropriate permissions
     */
    /**
     * Get or create the Vendor role with appropriate permissions
     */
    private async getOrCreateVendorRole(ctx: RequestContext) {
        Logger.info('getOrCreateVendorRole: Checking for existing role...', 'VendorService');
        let role = await this.connection.getRepository(ctx, Role).findOne({
            where: { code: 'vendor' }
        });

        const permissions = [
            Permission.Authenticated,
            Permission.ReadCatalog,
            Permission.CreateCatalog,
            Permission.UpdateCatalog,
            Permission.DeleteCatalog,
            // NOTE: ReadOrder and UpdateOrder are intentionally excluded here.
            // Including them causes Vendure's shop API auth guard to set
            // authorizedAsOwnerOnly=false for vendor users, which breaks
            // shop mutations like addPaymentToOrder (returns NoActiveOrderError).
            // Vendor order management uses custom resolvers instead.
            Permission.ReadAsset,
            Permission.CreateAsset,
            Permission.ReadCountry,
            Permission.ReadZone,
            Permission.ReadTaxCategory,
            Permission.ReadTaxRate,
            Permission.ReadPaymentMethod,
            Permission.ReadShippingMethod,
            Permission.ReadCustomer,
            Permission.ReadFacet,
            Permission.ReadAdministrator,
            Permission.ReadChannel,

            'Vendor' as Permission, // Custom permission defined in MultivendorPlugin
        ];

        if (role) {
            Logger.info('getOrCreateVendorRole: Role found. Updating permissions to ensure correctness...', 'VendorService');
            role.permissions = permissions;
            role.description = 'Vendor role for managing own products and orders';
            role = await this.connection.getRepository(ctx, Role).save(role);
            Logger.info('getOrCreateVendorRole: Role permissions updated.', 'VendorService');
            return role;
        }

        Logger.info('getOrCreateVendorRole: Role not found, creating new one...', 'VendorService');
        role = await this.roleService.create(ctx, {
            code: 'vendor',
            description: 'Vendor role for managing own products and orders',
            permissions: permissions,
        });
        Logger.info('getOrCreateVendorRole: Role created.', 'VendorService');
        return role;
    }

    private async ensureFineGrainedRoles(ctx: RequestContext) {
        const rolesToCreate = [
            {
                code: 'catalogue-manager',
                description: 'Catalogue Manager - Gestion complète du catalogue',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadCatalog,
                    Permission.CreateCatalog,
                    Permission.UpdateCatalog,
                    Permission.DeleteCatalog,
                    Permission.ReadAsset,
                    Permission.CreateAsset,
                    Permission.UpdateAsset,
                    Permission.DeleteAsset,
                    Permission.ReadFacet,
                    Permission.CreateFacet,
                    Permission.UpdateFacet,
                    Permission.DeleteFacet,
                ]
            },
            {
                code: 'catalogue-operator',
                description: 'Catalogue Operator - Saisie et correction du catalogue',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadCatalog,
                    Permission.CreateCatalog,
                    Permission.UpdateCatalog,
                    Permission.ReadAsset,
                    Permission.CreateAsset,
                    Permission.UpdateAsset,
                    Permission.ReadFacet,
                ]
            },
            {
                code: 'seller-manager',
                description: 'Seller Manager - Gestion et modération des vendeurs',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadCustomer,
                    Permission.UpdateCustomer,
                    Permission.ReadCatalog,
                    Permission.UpdateCatalog,
                ]
            },
            {
                code: 'order-manager',
                description: 'Order Manager - Gestion des commandes',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadOrder,
                    Permission.UpdateOrder,
                ]
            },
            {
                code: 'customer-support',
                description: 'Customer Support - Service client',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadOrder,
                    Permission.ReadCustomer,
                    Permission.ReadCatalog,
                ]
            },
            {
                code: 'logistics-manager',
                description: 'Logistics Manager - Gestion logistique et expéditions',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadOrder,
                    Permission.UpdateOrder,
                    Permission.ReadShippingMethod,
                    Permission.UpdateShippingMethod,
                ]
            },
            {
                code: 'hub-operator',
                description: 'Hub Operator - Gestion des opérations de hub logistique',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadOrder,
                    Permission.UpdateOrder,
                ]
            },
            {
                code: 'finance-manager',
                description: 'Finance Manager - Gestion financière et validations payouts',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadOrder,
                    Permission.UpdateOrder,
                    Permission.ReadPaymentMethod,
                    Permission.UpdatePaymentMethod,
                ]
            },
            {
                code: 'finance-operator',
                description: 'Finance Operator - Opérations financières quotidiennes',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadOrder,
                    Permission.ReadPaymentMethod,
                ]
            },
            {
                code: 'quality-manager',
                description: 'Quality Manager - Contrôle qualité et validation produit',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadCatalog,
                    Permission.UpdateCatalog,
                ]
            },
            {
                code: 'analyst',
                description: 'Analyst - Reporting et statistiques',
                permissions: [
                    Permission.Authenticated,
                    Permission.ReadOrder,
                    Permission.ReadCatalog,
                    Permission.ReadCustomer,
                ]
            }
        ];

        for (const r of rolesToCreate) {
            try {
                let existingRole = await this.connection.getRepository(ctx, Role).findOne({
                    where: { code: r.code }
                });
                if (existingRole) {
                    existingRole.permissions = r.permissions;
                    existingRole.description = r.description;
                    await this.connection.getRepository(ctx, Role).save(existingRole);
                    Logger.info(`[Role Bootstrap] Updated role: ${r.code}`, 'VendorService');
                } else {
                    await this.roleService.create(ctx, {
                        code: r.code,
                        description: r.description,
                        permissions: r.permissions,
                    });
                    Logger.info(`[Role Bootstrap] Created role: ${r.code}`, 'VendorService');
                }
            } catch (e: any) {
                Logger.error(`${`[Role Bootstrap] Failed for ${r.code}:`} ${e.message instanceof Error ? e.message.message : String(e.message)}`, 'VendorService', e.message instanceof Error ? e.message.stack : undefined);
            }
        }
    }

    /**
     * Ensure that an approved Vendor has a native Vendure Seller, dedicated Channel,
     * Channel-scoped Role, and Administrator account.
     */
    async ensureNativeSellerAndChannel(ctx: RequestContext, vendor: Vendor): Promise<Vendor> {
        const adminCtx = await this.getSuperAdminContext(ctx);
        const hydratedVendor = await this.connection.getEntityOrThrow(adminCtx, Vendor, vendor.id, {
            relations: ['user', 'seller', 'channel', 'logo'],
        });

        if (hydratedVendor.seller && hydratedVendor.channel && hydratedVendor.channelToken) {
            Logger.info(`[VendorService] Vendor ${vendor.id} already has Seller and Channel.`, 'VendorService');
            return hydratedVendor;
        }

        Logger.info(`[VendorService] Ensuring native Seller & Channel for Vendor "${hydratedVendor.name}" (ID: ${hydratedVendor.id})`, 'VendorService');

        // 1. Create or retrieve native Seller
        let seller: Seller | undefined = hydratedVendor.seller;
        if (!seller && hydratedVendor.sellerId) {
            seller = (await this.connection.getRepository(adminCtx, Seller).findOne({
                where: { id: hydratedVendor.sellerId }
            })) || undefined;
        }
        if (seller) {
            const otherVendor = await this.connection.getRepository(adminCtx, Vendor).findOne({
                where: { sellerId: Number(seller.id) }
            });
            if (otherVendor && String(otherVendor.id) !== String(hydratedVendor.id)) {
                seller = undefined;
            }
        }
        if (!seller) {
            seller = await this.sellerService.create(adminCtx, {
                name: `${hydratedVendor.name} (${hydratedVendor.id})`,
                customFields: {},
            });
            Logger.info(`[VendorService] Created native Seller with ID: ${seller.id}`, 'VendorService');
        }

        const validSeller: Seller = seller;

        // 2. Fetch default channel properties
        const defaultChannel = await this.channelService.getDefaultChannel(adminCtx);

        // 3. Generate clean slug and token
        const cleanSlug = (hydratedVendor.name || 'vendor')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        const channelCode = `${cleanSlug}-${hydratedVendor.id}`;
        const channelToken = `vt_${cleanSlug}_${hydratedVendor.id}_${Math.random().toString(36).substring(2, 8)}`;

        // 4. Create or retrieve Channel
        let channel: Channel | undefined = hydratedVendor.channel;
        if (!channel && hydratedVendor.channelId) {
            channel = (await this.connection.getRepository(adminCtx, Channel).findOne({
                where: { id: hydratedVendor.channelId },
                relations: ['seller', 'defaultShippingZone', 'defaultTaxZone'],
            })) || undefined;
        }
        if (channel) {
            const otherVendor = await this.connection.getRepository(adminCtx, Vendor).findOne({
                where: { channelId: Number(channel.id) }
            });
            if (otherVendor && String(otherVendor.id) !== String(hydratedVendor.id)) {
                channel = undefined;
            }
        }
        if (!channel) {
            channel = (await this.connection.getRepository(adminCtx, Channel).findOne({
                where: { code: channelCode },
                relations: ['seller', 'defaultShippingZone', 'defaultTaxZone'],
            })) || undefined;
            if (channel) {
                const otherVendor = await this.connection.getRepository(adminCtx, Vendor).findOne({
                    where: { channelId: Number(channel.id) }
                });
                if (otherVendor && String(otherVendor.id) !== String(hydratedVendor.id)) {
                    channel = undefined;
                }
            }
        }
        if (!channel) {
            channel = (await this.channelService.create(adminCtx, {
                code: channelCode,
                token: channelToken,
                sellerId: validSeller.id,
                defaultLanguageCode: defaultChannel.defaultLanguageCode,
                currencyCode: defaultChannel.defaultCurrencyCode,
                pricesIncludeTax: defaultChannel.pricesIncludeTax,
                defaultShippingZoneId: defaultChannel.defaultShippingZone?.id,
                defaultTaxZoneId: defaultChannel.defaultTaxZone?.id,
            })) as Channel;
            Logger.info(`[VendorService] Created Channel "${channelCode}" (ID: ${channel.id}, Token: ${channelToken})`, 'VendorService');
        }

        const validChannel: Channel = channel;

        // 5. Create Channel-scoped Role for this Vendor
        let role = await this.connection.getRepository(adminCtx, Role).findOne({
            where: { code: `vendor-${hydratedVendor.id}-role` },
            relations: ['channels'],
        });

        const permissions = [
            Permission.Authenticated,
            Permission.CreateCatalog,
            Permission.ReadCatalog,
            Permission.UpdateCatalog,
            Permission.DeleteCatalog,
            Permission.CreateAsset,
            Permission.ReadAsset,
            Permission.UpdateAsset,
            Permission.DeleteAsset,
            Permission.ReadOrder,
            Permission.UpdateOrder,
            Permission.ReadCustomer,
            Permission.ReadShippingMethod,
            Permission.ReadPaymentMethod,
            Permission.ReadTaxCategory,
            Permission.ReadTaxRate,
            Permission.ReadZone,
            Permission.ReadCountry,
        ];

        try {
            if (!role) {
                role = await this.roleService.create(adminCtx, {
                    code: `vendor-${hydratedVendor.id}-role`,
                    description: `Vendor role for ${hydratedVendor.name}`,
                    channelIds: [channel.id],
                    permissions: permissions,
                });
                Logger.info(`[VendorService] Created channel-scoped Role: ${role.code}`, 'VendorService');
            }
        } catch (roleErr: any) {
            Logger.warn(`${'[VendorService] Role creation note:'} ${roleErr.message instanceof Error ? roleErr.message.message : String(roleErr.message)}`, 'VendorService');
        }

        // 6. Create or assign Administrator for the vendor user
        if (hydratedVendor.user && role) {
            try {
                const user = await this.connection.getEntityOrThrow(adminCtx, User, hydratedVendor.user.id);
                let admin = await this.administratorService.findOneByUserId(adminCtx, user.id);
                if (!admin) {
                    const nameParts = (hydratedVendor.name || 'Vendeur Ahizan').trim().split(/\s+/);
                    admin = await this.administratorService.create(adminCtx, {
                        firstName: nameParts[0] || 'Vendeur',
                        lastName: nameParts.slice(1).join(' ') || 'Ahizan',
                        emailAddress: hydratedVendor.email,
                        roleIds: [role.id],
                    } as any);
                    Logger.info(`[VendorService] Created Administrator for Vendor user ID: ${user.id}`, 'VendorService');
                } else {
                    const existingRoleIds = ((admin as any).user?.roles || (admin as any).roles || []).map((r: any) => r.id);
                    if (!existingRoleIds.includes(role.id)) {
                        await this.administratorService.update(adminCtx, {
                            id: admin.id,
                            roleIds: [...existingRoleIds, role.id],
                        });
                        Logger.info(`[VendorService] Assigned channel-scoped role to Administrator ID: ${admin.id}`, 'VendorService');
                    }
                }
            } catch (adminErr: any) {
                Logger.warn(`${'[VendorService] Administrator creation note:'} ${adminErr.message instanceof Error ? adminErr.message.message : String(adminErr.message)}`, 'VendorService');
            }
        }

        // 7. Create default StockLocation for this Vendor's Channel
        try {
            const stockLocations = await this.stockLocationService.findAll(adminCtx);
            const vendorStockLocation = stockLocations.items.find((sl: any) => sl.name === `${hydratedVendor.name} Stock`);
            if (!vendorStockLocation) {
                const gpsCustomFields = this.buildStockLocationGpsCustomFields(hydratedVendor);
                await this.stockLocationService.create(adminCtx, {
                    name: `${hydratedVendor.name} Stock`,
                    description: `Stock location for ${hydratedVendor.name}`,
                    ...(gpsCustomFields ? { customFields: gpsCustomFields } : {}),
                });
            } else {
                await this.syncPrimaryStockLocationGps(adminCtx, hydratedVendor);
            }
        } catch (stockErr: any) {
            Logger.warn(`${'[VendorService] StockLocation note:'} ${stockErr.message instanceof Error ? stockErr.message.message : String(stockErr.message)}`, 'VendorService');
        }

        // 8. Update Vendor entity with Seller, Channel, and Token
        hydratedVendor.seller = validSeller;
        hydratedVendor.sellerId = Number(validSeller.id);
        hydratedVendor.channel = validChannel;
        hydratedVendor.channelId = Number(validChannel.id);
        hydratedVendor.channelToken = (validChannel as any).token || channelToken;

        return await this.connection.getRepository(adminCtx, Vendor).save(hydratedVendor);
    }

    /**
     * Builds StockLocation GPS customFields payload from a Vendor's coordinates.
     */
    private buildStockLocationGpsCustomFields(
        vendor: Pick<Vendor, 'latitude' | 'longitude'>,
    ): { latitude?: number; longitude?: number } | undefined {
        const hasLat = vendor.latitude !== undefined && vendor.latitude !== null && !isNaN(Number(vendor.latitude));
        const hasLng = vendor.longitude !== undefined && vendor.longitude !== null && !isNaN(Number(vendor.longitude));
        if (!hasLat && !hasLng) {
            return undefined;
        }
        const customFields: { latitude?: number; longitude?: number } = {};
        if (hasLat) customFields.latitude = Number(vendor.latitude);
        if (hasLng) customFields.longitude = Number(vendor.longitude);
        return customFields;
    }

    /**
     * Synchronizes Vendor latitude/longitude onto its primary StockLocation.
     */
    private async syncPrimaryStockLocationGps(
        ctx: RequestContext,
        vendor: Pick<Vendor, 'id' | 'name' | 'latitude' | 'longitude'>,
        previousName?: string,
    ): Promise<void> {
        const gpsCustomFields = this.buildStockLocationGpsCustomFields(vendor);
        if (!gpsCustomFields) {
            return;
        }
        try {
            const adminCtx = await this.getSuperAdminContext(ctx);
            const stockLocations = await this.stockLocationService.findAll(adminCtx);
            const primaryLocation = stockLocations.items.find(
                (sl: any) =>
                    sl.name === `${vendor.name} Stock` ||
                    (previousName ? sl.name === `${previousName} Stock` : false) ||
                    Number((sl.customFields as any)?.vendorId) === Number(vendor.id),
            );
            if (primaryLocation) {
                await this.stockLocationService.update(adminCtx, {
                    id: primaryLocation.id,
                    customFields: gpsCustomFields,
                });
            }
        } catch (stockErr: any) {
            Logger.warn(
                `[VendorService] StockLocation GPS sync note: ${stockErr instanceof Error ? stockErr.message : String(stockErr)}`,
                'VendorService',
            );
        }
    }

    /**
     * Assign Vendor role to a user
     */
    async assignVendorRole(ctx: RequestContext, userId: string) {
        Logger.info(`assignVendorRole: Assigning role to user ${userId}`, 'VendorService');
        const user = await this.connection.getEntityOrThrow(ctx, User, userId, {
            relations: ['roles']
        });

        const vendorRole = await this.getOrCreateVendorRole(ctx);

        // Check if user already has the role
        const hasRole = user.roles.some(role => role.id === vendorRole.id);
        if (!hasRole) {
            Logger.info('assignVendorRole: User does not have role, adding it now.', 'VendorService');
            user.roles.push(vendorRole as any);
            await this.connection.getRepository(ctx, User).save(user);
            Logger.info('assignVendorRole: Role assigned successfully.', 'VendorService');
        } else {
            Logger.info('assignVendorRole: User already has role.', 'VendorService');
        }


    }

    public async getSuperAdminContext(ctx?: RequestContext): Promise<RequestContext> {
        const defaultChannel = await this.channelService.getDefaultChannel();
        const superAdminUser = await this.connection.rawConnection.getRepository(User).findOne({
            where: {
                identifier: process.env.SUPERADMIN_USERNAME || 'superadmin',
            },
            relations: ['roles', 'roles.channels']
        });

        if (superAdminUser && superAdminUser.roles) {
            for (const role of superAdminUser.roles) {
                role.channels = [defaultChannel];
                role.permissions = [
                    'SuperAdmin',
                    'Authenticated',
                    'CreateCatalog',
                    'UpdateCatalog',
                    'ReadCatalog',
                    'DeleteCatalog',
                    'Owner',
                ] as any;
            }
        }

        // Session configured on default channel with superadmin user
        const session = {
            id: 'superadmin-session',
            expires: new Date(Date.now() + 1000 * 60 * 60 * 24),
            activeOrder: null,
            activeChannelId: defaultChannel.id,
            user: superAdminUser || undefined,
            isAuthenticated: true,
        } as any;

        const adminCtx = new RequestContext({
            req: (ctx as any)?.req,
            apiType: 'admin',
            isAuthorized: true,
            authorizedAsOwnerOnly: false,
            channel: defaultChannel,
            languageCode: ctx?.languageCode,
            session: session,
        });

        return adminCtx;
    }

    async removeVendorAdministrators(ctx: RequestContext): Promise<void> {
        try {
            Logger.info('[VendorService] Checking for existing vendor Administrator records to remove...', 'VendorService');
            const administrators = await this.connection.getRepository(ctx, Administrator).find({
                relations: ['user', 'user.roles']
            });

            const adminsToRemove = administrators.filter(admin => {
                if (!admin.user) return false;
                const roles = admin.user.roles || [];
                const hasVendorRole = roles.some(role => role.code === 'vendor');
                const hasSuperadminRole = roles.some(role => role.code === 'superadmin' || role.code === 'administrator');
                return hasVendorRole && !hasSuperadminRole;
            });

            if (adminsToRemove.length > 0) {
                Logger.info(`[VendorService] Found ${adminsToRemove.length} vendor Administrator records to delete.`, 'VendorService');
                for (const admin of adminsToRemove) {
                    try {
                        await this.connection.rawConnection.query(
                            `UPDATE "history_entry" SET "administratorId" = NULL WHERE "administratorId" = $1`,
                            [admin.id]
                        );
                    } catch (err: any) {
                        Logger.warn(`${`[VendorService] Could not nullify history_entry administratorId for admin ${admin.id}:`} ${err.message instanceof Error ? err.message.message : String(err.message)}`, 'VendorService');
                    }

                    try {
                        await this.connection.getRepository(ctx, Administrator).remove(admin);
                        Logger.info(`[VendorService] Removed Administrator record for user ${admin.emailAddress}`, 'VendorService');
                    } catch (err: any) {
                        Logger.error(`${`[VendorService] Failed to remove Administrator record for admin ${admin.id}:`} ${err.message instanceof Error ? err.message.message : String(err.message)}`, 'VendorService', err.message instanceof Error ? err.message.stack : undefined);
                    }
                }
            } else {
                Logger.info('[VendorService] No vendor Administrator records found for removal.', 'VendorService');
            }
        } catch (e: any) {
            Logger.error(`${'[VendorService] Error removing vendor Administrator records:'} ${e.message instanceof Error ? e.message.message : String(e.message)}`, 'VendorService', e.message instanceof Error ? e.message.stack : undefined);
        }
    }

    async onApplicationBootstrap() {
        Logger.info('VendorService: Bootstrapping... Checking for Vendor role to ensure it exists.', 'VendorService');
        try {
            await this.connection.rawConnection.query(
                `UPDATE channel SET token = '__default_channel__' WHERE code = '__default_channel__'`
            ).catch(() => null);
            await this.fixCorruptedJsonColumns();
            await this.deduplicateVendorRecords();
            const ctx = await this.createBootstrapContext();
            await this.getOrCreateVendorRole(ctx);
            await this.ensureFineGrainedRoles(ctx);
            await this.syncExistingApprovedVendors(ctx);
            Logger.info('VendorService: Bootstrapping complete. Vendor role ready.', 'VendorService');
        } catch (e) {
            Logger.error(`${'VendorService: Failed to bootstrap vendor role:'} ${e instanceof Error ? e.message : String(e)}`, 'VendorService', e instanceof Error ? e.stack : undefined);
        }
    }

    /**
     * Automatically sync existing approved Vendor records with native Vendure Seller & Channel entities
     * and assign all their historical products & variants to their dedicated channel.
     */
    async syncExistingApprovedVendors(ctx: RequestContext): Promise<void> {
        try {
            Logger.info('[VendorService] Checking for approved vendors needing native Channel/Seller sync...', 'VendorService');
            const approvedVendors = await this.connection.getRepository(ctx, Vendor).find({
                where: { status: VendorStatus.APPROVED },
                relations: ['seller', 'channel', 'user'],
            });

            const defaultChannel = await this.channelService.getDefaultChannel(ctx);

            for (const v of approvedVendors) {
                let currentVendor = v;
                if (!v.seller || !v.channel || !v.channelToken) {
                    Logger.info(`[VendorService] Syncing native Seller/Channel for approved vendor: ${v.name} (ID: ${v.id})`, 'VendorService');
                    currentVendor = await this.ensureNativeSellerAndChannel(ctx, v);
                }

                if (currentVendor.channel?.id) {
                    const vendorChannelId = currentVendor.channel.id;
                    const vendorProducts = await this.connection.rawConnection.query(`
                        SELECT id FROM product WHERE "customFieldsVendorid" = $1
                    `, [currentVendor.id]);

                    for (const p of vendorProducts) {
                        try {
                            await this.channelService.assignToChannels(ctx, Product, p.id, [vendorChannelId, defaultChannel.id]);
                            const variants = await this.connection.rawConnection.query(`
                                SELECT id FROM product_variant WHERE "productId" = $1
                            `, [p.id]);
                            for (const vRow of variants) {
                                await this.channelService.assignToChannels(ctx, ProductVariant, vRow.id, [vendorChannelId, defaultChannel.id]);
                            }
                        } catch (prodSyncErr: any) {
                            Logger.warn(`Non-fatal error: ${prodSyncErr instanceof Error ? prodSyncErr.message : String(prodSyncErr)}`, 'VendorService');
                        }
                    }
                }
            }
            Logger.info(`[VendorService] Successfully verified and synchronized ${approvedVendors.length} approved vendors and their catalog.`, 'VendorService');
        } catch (err) {
            Logger.warn(`${'[VendorService] Note during syncExistingApprovedVendors:'} ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }
    }

    /**
     * Deduplicates Vendor records in the database where multiple Vendor entities share the same userId.
     * Merges product links to the primary (APPROVED) vendor and removes duplicate shells.
     */
    async deduplicateVendorRecords(): Promise<void> {
        try {
            Logger.info('[VendorService] Checking for duplicate vendor records...', 'VendorService');
            const duplicates: { user_id: string; count: string }[] = await this.connection.rawConnection.query(`
                SELECT "userId" as user_id, COUNT(*) as count 
                FROM vendor 
                WHERE "userId" IS NOT NULL 
                GROUP BY "userId" 
                HAVING COUNT(*) > 1
            `);

            if (!duplicates || duplicates.length === 0) {
                Logger.info('[VendorService] No duplicate vendor records found.', 'VendorService');
                return;
            }

            Logger.info(`[VendorService] Found ${duplicates.length} duplicate vendor user account(s). Cleaning up...`, 'VendorService');

            for (const dup of duplicates) {
                const userId = dup.user_id;
                const vendors = await this.connection.rawConnection.query(`
                    SELECT id, status, "createdAt" 
                    FROM vendor 
                    WHERE "userId" = $1 
                    ORDER BY CASE WHEN status = 'APPROVED' THEN 0 ELSE 1 END, id ASC
                `, [userId]);

                if (vendors.length <= 1) continue;

                const primaryVendor = vendors[0]; // Primary vendor (APPROVED or first created)
                const duplicateVendors = vendors.slice(1);

                for (const dupVendor of duplicateVendors) {
                    Logger.info(`[VendorService] Merging duplicate Vendor ID ${dupVendor.id} into primary Vendor ID ${primaryVendor.id}`, 'VendorService');

                    // Re-link products
                    await this.connection.rawConnection.query(
                        `UPDATE product SET "customFieldsVendorid" = $1 WHERE "customFieldsVendorid" = $2`,
                        [primaryVendor.id, dupVendor.id]
                    );

                    // Re-link orders
                    await this.connection.rawConnection.query(
                        `UPDATE "order" SET "customFieldsVendorid" = $1 WHERE "customFieldsVendorid" = $2`,
                        [primaryVendor.id, dupVendor.id]
                    );

                    // Re-link order lines assigned vendor
                    await this.connection.rawConnection.query(
                        `UPDATE order_line SET "customFieldsAssignedvendorid" = $1 WHERE "customFieldsAssignedvendorid" = $2`,
                        [primaryVendor.id, dupVendor.id]
                    );

                    // Delete duplicate vendor row
                    await this.connection.rawConnection.query(
                        `DELETE FROM vendor WHERE id = $1`,
                        [dupVendor.id]
                    );
                }
            }

            Logger.info('[VendorService] Vendor deduplication completed successfully.', 'VendorService');
        } catch (err: any) {
            Logger.error(`${'[VendorService] Error during vendor deduplication:'} ${err?.message || err instanceof Error ? err?.message || err.message : String(err?.message || err)}`, 'VendorService', err?.message || err instanceof Error ? err?.message || err.stack : undefined);
        }
    }

    private async fixCorruptedJsonColumns() {
        try {
            const repo = this.connection.getRepository(Vendor);
            const vendors = await repo.find();
            let fixed = 0;
            
            for (const vendor of vendors) {
                let needsSave = false;
                
                // Fix dynamicDetails if it's an empty string or invalid
                if (typeof vendor.dynamicDetails === 'string' && vendor.dynamicDetails.trim() === '') {
                    vendor.dynamicDetails = null;
                    needsSave = true;
                }
                
                if (needsSave) {
                    await repo.save(vendor);
                    fixed++;
                }
            }
            
            if (fixed > 0) {
                Logger.info(`[VendorService] Fixed ${fixed} corrupted JSON columns in vendor table`, 'VendorService');
            }
        } catch (err) {
            Logger.error(`${'[VendorService] Error fixing JSON columns:'} ${err instanceof Error ? err.message : String(err)}`, 'VendorService', err instanceof Error ? err.stack : undefined);
        }
    }

    private async createBootstrapContext(): Promise<RequestContext> {
        const channel = await this.connection.rawConnection.getRepository(Channel).findOne({
            where: { code: '__default_channel__' },
            relations: ['defaultTaxZone', 'defaultShippingZone']
        });

        if (!channel) {
            throw new Error('Default channel not found during bootstrap');
        }

        const superAdminUser = await this.connection.rawConnection.getRepository(User).findOne({
            where: {
                identifier: process.env.SUPERADMIN_USERNAME || 'superadmin',
            },
            relations: ['roles', 'roles.channels']
        });

        if (!superAdminUser) {
            Logger.error('createBootstrapContext: SuperAdmin user not found', 'VendorService');
        }

        // Mock a session
        const session = {
            id: 'bootstrap-session',
            expires: new Date(Date.now() + 1000 * 60 * 60),
            activeOrder: null,
            activeChannelId: channel.id,
            user: superAdminUser,
            isAuthenticated: true,
        } as any;

        return new RequestContext({
            apiType: 'admin',
            isAuthorized: true,
            authorizedAsOwnerOnly: false,
            channel,
            languageCode: channel.defaultLanguageCode,
            session,
        });
    }

    async deleteVendor(ctx: RequestContext, id: string, deleteProducts: boolean, deleteOrders: boolean): Promise<boolean> {
        const adminCtx = await this.getSuperAdminContext(ctx);
        const vendor = await this.findOne(adminCtx, id);
        if (!vendor) {
            throw new Error(`Vendor with id ${id} not found`);
        }

        const userId = vendor.user?.id;
        const vendorId = vendor.id;

        // 1. Handle Products
        if (deleteProducts) {
            // Soft delete product variants
            await this.connection.rawConnection.query(
                `UPDATE product_variant SET "deletedAt" = NOW() WHERE "productId" IN (SELECT id FROM product WHERE "customFieldsVendorid" = $1)`,
                [vendorId]
            );
            // Soft delete products AND unlink vendor
            await this.connection.rawConnection.query(
                `UPDATE product SET "deletedAt" = NOW(), "customFieldsVendorid" = NULL WHERE "customFieldsVendorid" = $1`,
                [vendorId]
            );
        } else {
            // Unlink products from this vendor
            await this.connection.rawConnection.query(
                `UPDATE product SET "customFieldsVendorid" = NULL WHERE "customFieldsVendorid" = $1`,
                [vendorId]
            );
        }

        // Clean up seller offers for this vendor
        try {
            await this.connection.rawConnection.query(
                `DELETE FROM seller_offer WHERE "vendorId" = $1`,
                [vendorId]
            );
        } catch (e) {
            Logger.info(`${'Skipping seller_offer delete:'} ${(e as any).message instanceof Error ? (e as any).message.message : String((e as any).message)}`, 'VendorService');
        }

        // 2. Handle Orders
        if (deleteOrders) {
            // Unlink order lines assigned vendor
            await this.connection.rawConnection.query(
                `UPDATE order_line SET "customFieldsAssignedvendorid" = NULL WHERE "customFieldsAssignedvendorid" = $1`,
                [vendorId]
            );
            // Delete order lines of vendor's orders
            await this.connection.rawConnection.query(
                `DELETE FROM order_line WHERE "orderId" IN (SELECT id FROM "order" WHERE "customFieldsVendorid" = $1)`,
                [vendorId]
            );
            // Delete payment records for vendor's orders
            try {
                await this.connection.rawConnection.query(
                    `DELETE FROM payment WHERE "orderId" IN (SELECT id FROM "order" WHERE "customFieldsVendorid" = $1)`,
                    [vendorId]
                );
            } catch (e) {
                Logger.info(`${'Skipping payment delete:'} ${(e as any).message instanceof Error ? (e as any).message.message : String((e as any).message)}`, 'VendorService');
            }
            // Delete history entries for vendor's orders
            try {
                await this.connection.rawConnection.query(
                    `DELETE FROM history_entry WHERE "orderId" IN (SELECT id FROM "order" WHERE "customFieldsVendorid" = $1)`,
                    [vendorId]
                );
            } catch (e) {
                Logger.info(`${'Skipping history_entry delete:'} ${(e as any).message instanceof Error ? (e as any).message.message : String((e as any).message)}`, 'VendorService');
            }
            // Delete the orders
            await this.connection.rawConnection.query(
                `DELETE FROM "order" WHERE "customFieldsVendorid" = $1`,
                [vendorId]
            );
        } else {
            // Unlink orders and order lines from this vendor
            await this.connection.rawConnection.query(
                `UPDATE "order" SET "customFieldsVendorid" = NULL WHERE "customFieldsVendorid" = $1`,
                [vendorId]
            );
            await this.connection.rawConnection.query(
                `UPDATE order_line SET "customFieldsAssignedvendorid" = NULL WHERE "customFieldsAssignedvendorid" = $1`,
                [vendorId]
            );
        }

        // 3. Clean up other vendor references before deletion
        try {
            await this.connection.rawConnection.query(
                `DELETE FROM withdrawal_request WHERE "vendorId" = $1`,
                [vendorId]
            );
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        try {
            await this.connection.rawConnection.query(
                `DELETE FROM vendor_markets_market WHERE "vendorId" = $1`,
                [vendorId]
            );
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        try {
            await this.connection.rawConnection.query(
                `DELETE FROM vendor_like WHERE "vendorId" = $1`,
                [vendorId]
            );
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        // Unlink user from vendor before deleting
        await this.connection.rawConnection.query(
            `UPDATE vendor SET "userId" = NULL WHERE id = $1`,
            [vendorId]
        );

        // 4. Finally delete the Vendor record itself
        await this.connection.rawConnection.query(
            `DELETE FROM vendor WHERE id = $1`,
            [vendorId]
        );

        // 5. Clean up user credentials if vendor-only (or keep customer profile if also a buyer)
        if (userId) {
            try {
                // Remove vendor role from user
                const vendorRoles = await this.connection.rawConnection.query(
                    `SELECT id FROM role WHERE code IN ('vendor', 'vendor-role')`
                );
                for (const r of (vendorRoles || [])) {
                    await this.connection.rawConnection.query(
                        `DELETE FROM user_roles_role WHERE "userId" = $1 AND "roleId" = $2`,
                        [userId, r.id]
                    );
                }

                // Check if user is also a customer
                const customerRecords = await this.connection.rawConnection.query(
                    `SELECT id FROM customer WHERE "userId" = $1`,
                    [userId]
                );

                if (!customerRecords || customerRecords.length === 0) {
                    await this.connection.rawConnection.query(
                        `DELETE FROM session WHERE "userId" = $1`,
                        [userId]
                    );
                    await this.connection.rawConnection.query(
                        `DELETE FROM administrator WHERE "userId" = $1`,
                        [userId]
                    );
                    await this.connection.rawConnection.query(
                        `DELETE FROM authentication_method WHERE "userId" = $1`,
                        [userId]
                    );
                    await this.connection.rawConnection.query(
                        `DELETE FROM user_roles_role WHERE "userId" = $1`,
                        [userId]
                    );
                    await this.connection.rawConnection.query(
                        `DELETE FROM "user" WHERE id = $1`,
                        [userId]
                    );
                }
            } catch (e) {
                Logger.info(`${'Failed to clean up user/auth:'} ${(e as any).message instanceof Error ? (e as any).message.message : String((e as any).message)}`, 'VendorService');
            }
        }

        return true;
    }

    async updateOrderVendorPaymentStatus(
        ctx: RequestContext,
        orderId: string,
        isPaid: boolean,
        vendorId?: string
    ): Promise<boolean> {
        const order = await this.connection.getRepository(ctx, Order).findOne({
            where: { id: orderId },
            relations: ['lines', 'lines.productVariant', 'lines.productVariant.product', 'lines.productVariant.product.customFields.vendor', 'lines.customFields.assignedVendor']
        });
        if (!order) {
            throw new Error('Order not found');
        }

        // Force commission recalculation with latest settings before releasing/payout action
        await this.calculateAndSaveOrderCommission(ctx, orderId);

        let vMap: Record<string, any> = {};
        try {
            if ((order.customFields as any)?.vendorStatuses) {
                vMap = JSON.parse((order.customFields as any).vendorStatuses);
            }
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        const vendorIds = new Set<string>();
        for (const k of Object.keys(vMap)) {
            if (k && k !== 'default') vendorIds.add(k);
        }
        const defaultVendor = (order.customFields as any)?.vendor;
        if (defaultVendor?.id) vendorIds.add(String(defaultVendor.id));
        if (order.lines) {
            for (const line of order.lines) {
                const lineVendor = (line as any).customFields?.assignedVendor || (line as any).productVariant?.product?.customFields?.vendor;
                if (lineVendor?.id) vendorIds.add(String(lineVendor.id));
            }
        }

        const paymentStatus = isPaid ? 'RETIRABLE' : 'PENDING';
        if (vendorId) {
            vMap[String(vendorId)] = {
                ...(vMap[String(vendorId)] || {}),
                isPaid,
                paidAt: isPaid ? new Date().toISOString() : null,
                paymentStatus,
            };
        } else {
            for (const vId of Array.from(vendorIds)) {
                vMap[vId] = {
                    ...(vMap[vId] || {}),
                    isPaid,
                    paidAt: isPaid ? new Date().toISOString() : null,
                    paymentStatus,
                };
            }
        }

        const allVendorEntries = Object.values(vMap);
        const allPaid = allVendorEntries.length > 0 && allVendorEntries.every((e: any) => e.paymentStatus === 'PAID');
        const anyRetirable = allVendorEntries.some((e: any) => e.paymentStatus === 'RETIRABLE');
        const computedGlobalPaymentStatus = allPaid ? 'PAID' : (anyRetirable ? 'RETIRABLE' : 'PENDING');
        const computedGlobalIsVendorPaid = allPaid || anyRetirable;

        try {
            await this.connection.rawConnection.query(
                `UPDATE "order" 
                 SET "customFieldsIsvendorpaid" = $1,
                     "customFieldsVendorstatuses" = $2,
                     "customFieldsPaymentstatus" = $3
                 WHERE id = $4`,
                [computedGlobalIsVendorPaid, JSON.stringify(vMap), computedGlobalPaymentStatus, orderId]
            );
        } catch (e) {
            try {
                await this.connection.rawConnection.query(
                    `UPDATE "order" 
                     SET "customFieldsIsVendorPaid" = $1,
                         "customFieldsVendorStatuses" = $2,
                         "customFieldsPaymentStatus" = $3
                     WHERE id = $4`,
                    [computedGlobalIsVendorPaid, JSON.stringify(vMap), computedGlobalPaymentStatus, orderId]
                );
            } catch (err2) {
                Logger.error(`${'[updateOrderVendorPaymentStatus] Failed to update order customFields:'} ${err2 instanceof Error ? err2.message : String(err2)}`, 'VendorService', err2 instanceof Error ? err2.stack : undefined);
            }
        }

        // Synchronize payment status to the corresponding child order(s)
        try {
            const childOrders = await this.connection.rawConnection.query(`
                SELECT id, "customFieldsVendorid" as vendor_id FROM "order"
                WHERE ("aggregateOrderId" = $1 OR id = $1)
            `, [orderId]);

            for (const child of childOrders) {
                const childVendorId = child.vendor_id ? String(child.vendor_id) : null;
                if (vendorId && childVendorId !== String(vendorId)) {
                    continue;
                }

                await this.connection.rawConnection.query(`
                    UPDATE "order"
                    SET "customFieldsIsvendorpaid" = $1,
                        "customFieldsPaymentstatus" = $2
                    WHERE id = $3
                `, [isPaid, paymentStatus, child.id]).catch(() => {
                    return this.connection.rawConnection.query(`
                        UPDATE "order"
                        SET "customFieldsIsVendorPaid" = $1,
                            "customFieldsPaymentStatus" = $2
                        WHERE id = $3
                    `, [isPaid, paymentStatus, child.id]);
                });
            }
        } catch (syncErr) {
            Logger.error(`${'[updateOrderVendorPaymentStatus] Failed to sync child order payment status:'} ${syncErr instanceof Error ? syncErr.message : String(syncErr)}`, 'VendorService', syncErr instanceof Error ? syncErr.stack : undefined);
        }

        // Dispatch FundsReleasedEvent
        if (isPaid) {
            const targetVendorIds = vendorId ? [vendorId] : Array.from(vendorIds);
            for (const vId of targetVendorIds) {
                const vendor = await this.findOne(ctx, vId);
                if (vendor) {
                    const amountRow = await this.connection.rawConnection.query(`
                        SELECT COALESCE(SUM(ol."listPrice" * ol.quantity), 0) as amount
                        FROM order_line ol
                        INNER JOIN "order" o ON ol."orderId" = o.id
                        INNER JOIN product_variant pv ON ol."productVariantId" = pv.id
                        INNER JOIN product p ON pv."productId" = p.id
                        WHERE (o.id = $1 OR o."aggregateOrderId" = $1)
                          AND (
                              ol."customFieldsAssignedvendorid" = $2
                              OR (
                                  ol."customFieldsAssignedvendorid" IS NULL
                                  AND (p."customFieldsVendorid" = $2 OR (p."customFieldsVendorid" IS NULL AND ol."sellerChannelId" = $3))
                              )
                          )
                          AND COALESCE(ol."customFieldsSellerstatus", 'pending') NOT IN ('refused', 'reassigned_to_other')
                    `, [orderId, Number(vId), vendor.channelId || 0]);
                    const grossAmount = parseInt(amountRow[0]?.amount || '0', 10);
                    const commissionRate = (order.customFields as any)?.commissionRate !== null && (order.customFields as any)?.commissionRate !== undefined
                        ? Number((order.customFields as any).commissionRate)
                        : 10;
                    const commission = Math.round((grossAmount * commissionRate) / 100);
                    const netAmount = grossAmount - commission;

                    const stats = await this.getVendorWalletStats(ctx, vId);
                    const availableBalance = stats?.availableBalance || 0;

                    this.eventBus.publish(new FundsReleasedEvent(
                        ctx,
                        vendor,
                        netAmount,
                        order.code,
                        availableBalance
                    ));
                }
            }
        }

        return true;
    }

    async getWithdrawals(ctx: RequestContext, vendorId?: string): Promise<WithdrawalRequest[]> {
        const repo = this.connection.getRepository(ctx, WithdrawalRequest);
        if (vendorId) {
            return repo.find({
                where: { vendor: { id: vendorId } as any },
                order: { createdAt: 'DESC' },
                relations: ['vendor']
            });
        }
        return repo.find({
            order: { createdAt: 'DESC' },
            relations: ['vendor']
        });
    }

    async requestWithdrawal(ctx: RequestContext, amount: number): Promise<boolean> {
        if (!ctx.activeUserId) throw new Error('Not authenticated');
        const vendor = await this.findByUserId(ctx, ctx.activeUserId.toString());
        if (!vendor) throw new Error('No vendor profile found');

        // Calculate available balance for this vendor using unified getVendorWalletStats
        const stats = await this.getVendorWalletStats(ctx, vendor.id.toString());
        const realAvailable = stats?.availableBalance || 0;

        if (amount > realAvailable) {
            throw new Error('Le montant demandé dépasse le solde disponible.');
        }

        // Amounts > 25 000 FCFA require a second admin approval before processing
        const DOUBLE_SIGNATURE_THRESHOLD = 25_000_00; // stored in subunits (cents)
        const needsSecondApproval = amount > DOUBLE_SIGNATURE_THRESHOLD;
        const initialStatus = needsSecondApproval
            ? (WithdrawalStatus as any).PENDING_SECOND_APPROVAL
            : WithdrawalStatus.PENDING;

        const withdrawal = this.connection.getRepository(ctx, WithdrawalRequest).create({
            vendor,
            amount,
            status: initialStatus,
            mobileMoneyNumber: vendor.mobileMoneyNumber || vendor.phoneNumber
        });
        await this.connection.getRepository(ctx, WithdrawalRequest).save(withdrawal);

        // Notify SuperAdmins of new withdrawal request
        try {
            const formattedAmount = Number(amount).toLocaleString('fr-FR');
            const vName = vendor.name || (vendor as any).businessName || 'Vendeur';
            await this.connection.rawConnection.query(`
                INSERT INTO notification_log ("createdAt", "updatedAt", "userId", "eventType", title, body, "actionUrl", channel, "targetRole", "isRead", "sendSuccess")
                SELECT NOW(), NOW(), u.id, 'WITHDRAWAL_REQUEST', 'Demande de Retrait 💰', $1, '/admin/finance', 'IN_APP,PUSH', 'ADMIN', false, true
                FROM "user" u
                INNER JOIN user_roles_role urr ON urr."userId" = u.id
                INNER JOIN role r ON r.id = urr."roleId"
                WHERE r.code = '__super_admin_role__' OR r.code = 'superadmin' OR u.identifier = 'superadmin'
            `, [`La boutique "${vName}" a demandé un retrait de ${formattedAmount} FCFA.`]);
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        return true;
    }

    /**
     * Second admin signature for large withdrawals (> 25 000 FCFA).
     * Transitions PENDING_SECOND_APPROVAL → PENDING, ready for the first admin to approve/pay.
     */
    async secondApproveWithdrawal(ctx: RequestContext, id: string): Promise<boolean> {
        const repo = this.connection.getRepository(ctx, WithdrawalRequest);
        const withdrawal = await repo.findOne({ where: { id }, relations: ['vendor', 'vendor.user'] });
        if (!withdrawal) throw new Error('Demande de retrait introuvable');
        if ((withdrawal.status as any) !== 'PENDING_SECOND_APPROVAL') {
            throw new Error('Cette demande ne nécessite pas de double validation');
        }

        // Record approving admin id in transferReference for audit trail
        withdrawal.transferReference = `SECOND_APPROVED_BY:${ctx.activeUserId?.toString() || 'unknown'}`;
        withdrawal.status = WithdrawalStatus.PENDING;
        await repo.save(withdrawal);

        // Notify other admins that second approval has been given
        try {
            const vendorName = (withdrawal.vendor as any)?.name || 'Vendeur';
            const formattedAmount = Number(withdrawal.amount).toLocaleString('fr-FR');
            await this.connection.rawConnection.query(`
                INSERT INTO notification_log ("createdAt", "updatedAt", "userId", "eventType", title, body, "actionUrl", channel, "targetRole", "isRead", "sendSuccess")
                SELECT NOW(), NOW(), u.id, 'WITHDRAWAL_SECOND_APPROVED', '2ème Validation Accordée ✅', $1, '/admin/finance', 'IN_APP', 'ADMIN', false, true
                FROM "user" u
                INNER JOIN user_roles_role urr ON urr."userId" = u.id
                INNER JOIN role r ON r.id = urr."roleId"
                WHERE r.code = '__super_admin_role__' OR r.code = 'superadmin' OR u.identifier = 'superadmin'
            `, [`Le retrait de ${formattedAmount} FCFA de "${vendorName}" a reçu sa 2ème validation. Il peut maintenant être traité.`]);
        } catch (err) {
            Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
        }

        return true;
    }

    async approveWithdrawal(ctx: RequestContext, id: string): Promise<boolean> {
        const repo = this.connection.getRepository(ctx, WithdrawalRequest);
        const withdrawal = await repo.findOne({ where: { id }, relations: ['vendor', 'vendor.user'] });
        if (!withdrawal) throw new Error('Demande de retrait introuvable');
        if (withdrawal.status !== WithdrawalStatus.PENDING && (withdrawal.status as any) !== 'PENDING_SECOND_APPROVAL') {
            throw new Error('La demande de retrait n\'est pas en attente');
        }

        withdrawal.status = WithdrawalStatus.APPROVED;
        await repo.save(withdrawal);

        this.eventBus.publish(new WithdrawalEvent(ctx, withdrawal, 'approved'));

        // Notify Vendor that withdrawal was approved
        const vendorUserId = withdrawal.vendor?.user?.id || (withdrawal.vendor as any)?.userId;
        if (vendorUserId) {
            try {
                const formattedAmount = Number(withdrawal.amount).toLocaleString('fr-FR');
                await this.connection.rawConnection.query(`
                    INSERT INTO notification_log ("createdAt", "updatedAt", "userId", "eventType", title, body, "actionUrl", channel, "targetRole", "isRead", "sendSuccess")
                    VALUES (NOW(), NOW(), $1, 'WITHDRAWAL_APPROVED', 'Retrait Approuvé ✅', $2, '/dashboard/wallet', 'IN_APP,PUSH', 'VENDOR', false, true)
                `, [vendorUserId.toString(), `Votre demande de retrait de ${formattedAmount} FCFA a été validée et transférée.`]);
            } catch (err) {
                Logger.warn(`Non-fatal error: ${err instanceof Error ? err.message : String(err)}`, 'VendorService');
            }
        }

        const vendorNumericId = Number(withdrawal.vendor.id);
        const vendorChannelId = withdrawal.vendor.channelId || 0;

        // Fetch aggregate candidate orders where this vendor has lines
        const candidateOrders = await this.connection.rawConnection.query(`
            SELECT DISTINCT o.id, o."createdAt", o."customFieldsVendorstatuses", o."customFieldsPaymentstatus", o."customFieldsCommissionrate"
            FROM "order" o
            INNER JOIN order_line ol ON ol."orderId" = o.id
            INNER JOIN product_variant pv ON ol."productVariantId" = pv.id
            INNER JOIN product p ON pv."productId" = p.id
            WHERE o."aggregateOrderId" IS NULL
              AND (
                  ol."customFieldsAssignedvendorid" = $1 
                  OR (
                      ol."customFieldsAssignedvendorid" IS NULL
                      AND (p."customFieldsVendorid" = $1 OR (p."customFieldsVendorid" IS NULL AND ol."sellerChannelId" = $2))
                  )
              )
              AND COALESCE(ol."customFieldsSellerstatus", 'pending') IN ('confirmed', 'approved', 'ready_for_pickup')
              AND o.state IN ('PaymentSettled', 'PaymentAuthorized', 'Shipped', 'Delivered')
            ORDER BY o."createdAt" ASC
        `, [vendorNumericId, vendorChannelId]);

        let remainingAmountToPay = withdrawal.amount;

        for (const ord of candidateOrders) {
            if (remainingAmountToPay <= 0) break;

            let vMap: Record<string, any> = {};
            try {
                if (ord.customFieldsVendorstatuses) {
                    vMap = typeof ord.customFieldsVendorstatuses === 'string'
                        ? JSON.parse(ord.customFieldsVendorstatuses)
                        : ord.customFieldsVendorstatuses;
                }
            } catch (e) {
                Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
            }

            const vendorSpecific = vMap[String(vendorNumericId)];
            const status = vendorSpecific?.paymentStatus || ord.customFieldsPaymentstatus || 'PENDING';

            if (status === 'RETIRABLE') {
                // Compute net amount for this vendor in this order
                const lineSums = await this.connection.rawConnection.query(`
                    SELECT COALESCE(SUM(ol."listPrice" * ol.quantity), 0) as gross
                    FROM order_line ol
                    INNER JOIN product_variant pv ON ol."productVariantId" = pv.id
                    INNER JOIN product p ON pv."productId" = p.id
                    WHERE ol."orderId" = $1
                      AND (
                          ol."customFieldsAssignedvendorid" = $2 
                          OR (
                              ol."customFieldsAssignedvendorid" IS NULL
                              AND (p."customFieldsVendorid" = $2 OR (p."customFieldsVendorid" IS NULL AND ol."sellerChannelId" = $3))
                          )
                      )
                      AND COALESCE(ol."customFieldsSellerstatus", 'pending') IN ('confirmed', 'approved', 'ready_for_pickup')
                `, [ord.id, vendorNumericId, vendorChannelId]);

                const gross = Number(lineSums[0]?.gross || 0);
                const rate = ord.customFieldsCommissionrate !== null && ord.customFieldsCommissionrate !== undefined
                    ? Number(ord.customFieldsCommissionrate)
                    : 10;
                const comm = Math.round((gross * rate) / 100);
                const net = Math.max(0, gross - comm);

                // Mark this vendor as PAID for this order
                vMap[String(vendorNumericId)] = {
                    ...(vMap[String(vendorNumericId)] || {}),
                    isPaid: true,
                    paidAt: new Date().toISOString(),
                    paymentStatus: 'PAID'
                };

                // Check if all vendors in this order are now PAID
                const allVendorEntries = Object.values(vMap);
                const allPaid = allVendorEntries.length > 0 && allVendorEntries.every((e: any) => e.paymentStatus === 'PAID');
                const newGlobalPaymentStatus = allPaid ? 'PAID' : (ord.customFieldsPaymentstatus || 'RETIRABLE');

                await this.connection.rawConnection.query(`
                    UPDATE "order"
                    SET "customFieldsIsvendorpaid" = $1,
                        "customFieldsVendorstatuses" = $2,
                        "customFieldsPaymentstatus" = $3
                    WHERE id = $4
                `, [allPaid, JSON.stringify(vMap), newGlobalPaymentStatus, ord.id]);

                // Also update corresponding child order if present
                await this.connection.rawConnection.query(`
                    UPDATE "order"
                    SET "customFieldsIsvendorpaid" = true,
                        "customFieldsPaymentstatus" = 'PAID'
                    WHERE "aggregateOrderId" = $1 AND "customFieldsVendorid" = $2
                `, [ord.id, vendorNumericId]).catch(() => null);

                remainingAmountToPay -= net;
            }
        }

        return true;
    }

    async rejectWithdrawal(ctx: RequestContext, id: string, reason?: string): Promise<boolean> {
        const repo = this.connection.getRepository(ctx, WithdrawalRequest);
        const withdrawal = await repo.findOne({ where: { id } });
        if (!withdrawal) throw new Error('Demande de retrait introuvable');
        if (withdrawal.status !== WithdrawalStatus.PENDING) {
            throw new Error('La demande de retrait n\'est pas en attente');
        }

        withdrawal.status = WithdrawalStatus.REJECTED;
        if (reason) {
            withdrawal.rejectionReason = reason;
        }
        await repo.save(withdrawal);
        return true;
    }

    async calculateAndSaveOrderCommission(ctx: RequestContext, orderId: string): Promise<number> {
        const order = await this.connection.getRepository(ctx, Order).findOne({
            where: { id: orderId },
            relations: [
                'lines',
                'lines.productVariant',
                'lines.productVariant.product',
                'lines.productVariant.collections',
                'lines.productVariant.product.customFields.vendor'
            ]
        });
        if (!order) return 0;

        const settings = await this.connection.getRepository(ctx, PlatformSettings).findOne({ where: { id: 'platform_settings' } });
        const commissionMode = settings?.commissionMode || 'GENERAL';
        const generalRate = settings?.defaultCommissionRate || 0;
        
        let collectionRates: Record<string, number> = {};
        try {
            if (settings?.collectionCommissionRates) {
                collectionRates = typeof settings.collectionCommissionRates === 'string'
                    ? JSON.parse(settings.collectionCommissionRates)
                    : settings.collectionCommissionRates;
            }
        } catch (e) {
            Logger.warn(`Non-fatal error: ${e instanceof Error ? e.message : String(e)}`, 'VendorService');
        }

        let totalCommission = 0;

        for (const line of order.lines) {
            const product = line.productVariant?.product as any;
            const collections = line.productVariant?.collections || [];
            let rate = 0;

            if (commissionMode === 'GENERAL') {
                rate = generalRate;
            } else if (commissionMode === 'COLLECTION') {
                for (const col of collections) {
                    if (collectionRates[col.id.toString()] !== undefined) {
                        rate = collectionRates[col.id.toString()];
                        break;
                    }
                }
            } else if (commissionMode === 'BOTH') {
                let foundColRate = false;
                for (const col of collections) {
                    if (collectionRates[col.id.toString()] !== undefined) {
                        rate = collectionRates[col.id.toString()];
                        foundColRate = true;
                        break;
                    }
                }
                if (!foundColRate) {
                    rate = generalRate;
                }
            }

            const linePrice = line.linePriceWithTax;
            const lineCommission = Math.round((linePrice * rate) / 100);
            totalCommission += lineCommission;
        }

        const orderTotal = order.totalWithTax;
        const effectiveRate = orderTotal > 0 ? Math.round((totalCommission / orderTotal) * 100) : 0;

        await this.setOrderCommission(ctx, orderId, totalCommission, effectiveRate);
        return totalCommission;
    }

    async deleteOrderAdmin(ctx: RequestContext, orderId: string): Promise<boolean> {
        Logger.info(`[deleteOrderAdmin] Starting deletion of order ${orderId}...`, 'VendorService');
        const queryRunner = this.connection.rawConnection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();
        try {
            await queryRunner.query(`DELETE FROM order_channels_channel WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM order_fulfillments_fulfillment WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM order_promotions_promotion WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM history_entry WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`UPDATE session SET "activeOrderId" = NULL WHERE "activeOrderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM order_line_reference WHERE "orderLineId" IN (SELECT id FROM order_line WHERE "orderId" = $1)`, [orderId]);
            await queryRunner.query(`DELETE FROM stock_movement WHERE "orderLineId" IN (SELECT id FROM order_line WHERE "orderId" = $1)`, [orderId]);
            await queryRunner.query(`DELETE FROM order_line WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`UPDATE "order" SET "aggregateOrderId" = NULL WHERE "aggregateOrderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM shipping_line WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM order_modification WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM surcharge WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM refund WHERE "paymentId" IN (SELECT id FROM payment WHERE "orderId" = $1)`, [orderId]);
            await queryRunner.query(`DELETE FROM payment WHERE "orderId" = $1`, [orderId]);
            await queryRunner.query(`DELETE FROM "order" WHERE id = $1`, [orderId]);
            await queryRunner.commitTransaction();
            Logger.info(`[deleteOrderAdmin] Order ${orderId} successfully deleted.`, 'VendorService');
            return true;
        } catch (err) {
            Logger.error(`${`[deleteOrderAdmin] Failed to delete order ${orderId}. Rolling back...`} ${err instanceof Error ? err.message : String(err)}`, 'VendorService', err instanceof Error ? err.stack : undefined);
            await queryRunner.rollbackTransaction();
            throw err;
        } finally {
            await queryRunner.release();
        }
    }

    async getPublicStats(ctx: RequestContext) {
        try {
            const approvedVendorsCount = await this.connection.getRepository(ctx, Vendor).count({
                where: { status: VendorStatus.APPROVED }
            });
            const totalVendorsCount = await this.connection.getRepository(ctx, Vendor).count();
            const vendorsCount = Math.max(approvedVendorsCount, totalVendorsCount);

            const productsCount = await this.connection.getRepository(ctx, Product).count({
                where: { deletedAt: IsNull() }
            });
            const ordersCount = await this.connection.getRepository(ctx, Order).count();
            const customersCount = await this.connection.getRepository(ctx, Customer).count({
                where: { deletedAt: IsNull() }
            });

            const visitorsCount = customersCount > 0 ? customersCount * 15 + ordersCount * 4 + 150 : 150;

            return {
                visitorsCount: Math.max(visitorsCount, 150),
                ordersCount: ordersCount,
                vendorsCount: vendorsCount,
                productsCount: productsCount,
            };
        } catch (error) {
            Logger.error(`${'[VendorService.getPublicStats] Error fetching stats:'} ${error instanceof Error ? error.message : String(error)}`, 'VendorService', error instanceof Error ? error.stack : undefined);
            return {
                visitorsCount: 150,
                ordersCount: 0,
                vendorsCount: 0,
                productsCount: 0,
            };
        }
    }

    async getMyVendorDashboardStats(ctx: RequestContext, vendorId: string): Promise<any> {
        const numericVendorId = Number(vendorId);
        const vendor = await this.findOne(ctx, vendorId);
        const vendorChannelId = vendor?.channelId || 0;

        const now = new Date();
        const currentYear = now.getFullYear();
        const currentMonth = now.getMonth();
        const startOfCurrentMonth = new Date(currentYear, currentMonth, 1);
        const startOfPrevMonth = new Date(currentMonth === 0 ? currentYear - 1 : currentYear, currentMonth === 0 ? 11 : currentMonth - 1, 1);
        const endOfPrevMonth = new Date(currentYear, currentMonth, 0, 23, 59, 59, 999);

        // 1. Query settled orders and vendor line amounts for this vendor
        const settledOrdersRaw = await this.connection.rawConnection.query(
            `SELECT 
                o.id, 
                o."createdAt", 
                o.state, 
                COALESCE(SUM(ol."listPrice" * ol.quantity), 0) as vendor_line_total
             FROM order_line ol
             INNER JOIN "order" o ON ol."orderId" = o.id
             INNER JOIN product_variant pv ON ol."productVariantId" = pv.id
             INNER JOIN product p ON pv."productId" = p.id
             WHERE o."aggregateOrderId" IS NULL
               AND (
                   ol."customFieldsAssignedvendorid" = $1 
                   OR (
                       ol."customFieldsAssignedvendorid" IS NULL
                       AND (p."customFieldsVendorid" = $1 OR (p."customFieldsVendorid" IS NULL AND ol."sellerChannelId" = $2))
                   )
               )
               AND COALESCE(ol."customFieldsSellerstatus", 'pending') IN ('confirmed', 'approved', 'ready_for_pickup')
               AND ol.quantity > 0
               AND o.state IN ('PaymentAuthorized', 'PaymentSettled', 'Shipped', 'Delivered')
             GROUP BY o.id, o."createdAt", o.state
             ORDER BY o."createdAt" DESC`,
            [numericVendorId, vendorChannelId]
        );

        let totalRevenue = 0;
        let monthlyRevenue = 0;
        let prevMonthlyRevenue = 0;
        let monthlyOrdersCount = 0;
        let prevMonthlyOrdersCount = 0;
        let pendingShipmentCount = 0;

        const last30DaysMap: Record<string, { revenue: number; count: number }> = {};
        for (let i = 29; i >= 0; i--) {
            const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
            const key = d.toISOString().split('T')[0];
            last30DaysMap[key] = { revenue: 0, count: 0 };
        }

        const settledStates = ['PaymentAuthorized', 'PaymentSettled', 'Shipped', 'Delivered'];

        for (const o of settledOrdersRaw) {
            const d = new Date(o.createdAt);
            const isSettled = settledStates.includes(o.state);
            const total = Number(o.vendor_line_total || 0);

            if (isSettled) {
                totalRevenue += total;

                if (d >= startOfCurrentMonth) {
                    monthlyRevenue += total;
                    monthlyOrdersCount++;
                } else if (d >= startOfPrevMonth && d <= endOfPrevMonth) {
                    prevMonthlyRevenue += total;
                    prevMonthlyOrdersCount++;
                }

                const dayKey = d.toISOString().split('T')[0];
                if (last30DaysMap[dayKey]) {
                    last30DaysMap[dayKey].revenue += total;
                    last30DaysMap[dayKey].count++;
                }
            }

            if (o.customFieldsSellerstatus !== 'confirmed' && o.customFieldsSellerstatus !== 'refused') {
                pendingShipmentCount++;
            }
        }

        const totalOrdersCount = settledOrdersRaw.length;
        const revenueGrowth = prevMonthlyRevenue > 0
            ? Math.round(((monthlyRevenue - prevMonthlyRevenue) / prevMonthlyRevenue) * 100)
            : (monthlyRevenue > 0 ? 100 : 0);

        const ordersGrowth = prevMonthlyOrdersCount > 0
            ? Math.round(((monthlyOrdersCount - prevMonthlyOrdersCount) / prevMonthlyOrdersCount) * 100)
            : (monthlyOrdersCount > 0 ? 100 : 0);

        // 2. Count products & low stock
        const productsRaw = await this.connection.rawConnection.query(
            `SELECT p.id, MIN(pv."stockOnHand") as min_stock
             FROM product p
             LEFT JOIN product_variant pv ON pv."productId" = p.id
             LEFT JOIN product_channels_channel pcc ON pcc."productId" = p.id
             WHERE p."customFieldsVendorid" = $1 OR (pcc."channelId" = $2 AND $2 > 0)
             GROUP BY p.id`,
            [numericVendorId, vendorChannelId]
        );
        const totalProductsCount = productsRaw.length;
        const lowStockCount = productsRaw.filter((p: any) => p.min_stock !== null && Number(p.min_stock) >= 0 && Number(p.min_stock) <= 5).length;

        // 3. Count likes
        const likesRaw = await this.connection.rawConnection.query(
            `SELECT COUNT(*) as count FROM product_like pl
             JOIN product p ON pl."productId" = p.id
             WHERE p."customFieldsVendorid" = $1`,
            [numericVendorId]
        ).catch(() => [{ count: 0 }]);
        const totalLikesCount = Number(likesRaw[0]?.count || 0);

        const chartData = Object.entries(last30DaysMap).map(([rawDate, data]) => ({
            rawDate,
            date: new Date(rawDate).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' }),
            revenue: Math.round(data.revenue),
            ordersCount: data.count,
        }));

        const currencyCode = ctx.channel?.defaultCurrencyCode || 'XOF';

        return {
            totalRevenue,
            monthlyRevenue,
            revenueGrowth,
            totalOrdersCount,
            monthlyOrdersCount,
            ordersGrowth,
            totalProductsCount,
            pendingShipmentCount,
            lowStockCount,
            totalLikesCount,
            currencyCode,
            chartData,
        };
    }
}
