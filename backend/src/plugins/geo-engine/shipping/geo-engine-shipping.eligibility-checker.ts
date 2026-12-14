import {
    EntityHydrator,
    Injector,
    LanguageCode,
    Logger,
    Order,
    RequestContext,
    ShippingEligibilityChecker,
} from '@vendure/core';
import { Vendor } from '../../multivendor/entities/vendor.entity';
import { GeoService } from '../service/geo.service';

const DEFAULT_COTONOU_COORDS = { lat: 6.3654, lng: 2.4183 };

/**
 * Resolves shipping coordinates from address customFields, falling back to
 * GeoService geocoding and Benin city-center coordinates when missing.
 */
export async function resolveOrderShippingCoordinates(
    ctx: RequestContext,
    order: Order,
    geoService: GeoService,
    loggerContext: string,
): Promise<{ lat: number; lng: number }> {
    const shippingAddress = order.shippingAddress;
    let lat = shippingAddress?.customFields?.latitude;
    let lng = shippingAddress?.customFields?.longitude;

    if (lat != null && lng != null) {
        return { lat: Number(lat), lng: Number(lng) };
    }

    const addressString = [
        shippingAddress?.streetLine1,
        shippingAddress?.city,
        shippingAddress?.country,
    ]
        .filter(Boolean)
        .join(', ');

    if (addressString && geoService.geocode) {
        try {
            const geocoded = await geoService.geocode(ctx, addressString);
            if (geocoded) {
                lat = geocoded.lat;
                lng = geocoded.lng;
            }
        } catch (e) {
            Logger.error(
                `Geocode fallback failed: ${e instanceof Error ? e.message : String(e)}`,
                loggerContext,
                e instanceof Error ? e.stack : undefined,
            );
        }
    }

    if (lat == null || lng == null) {
        const city = (shippingAddress?.city || '').toLowerCase();
        if (city.includes('cotonou')) return { lat: 6.3654, lng: 2.4183 };
        if (city.includes('porto') || city.includes('novo')) return { lat: 6.4969, lng: 2.6289 };
        if (city.includes('parakou')) return { lat: 9.3371, lng: 2.6303 };
        if (city.includes('calavi') || city.includes('abomey')) return { lat: 6.4485, lng: 2.3556 };
        if (city.includes('ouidah')) return { lat: 6.3631, lng: 2.0851 };
        if (city.includes('bohicon')) return { lat: 7.1783, lng: 2.0667 };
        return DEFAULT_COTONOU_COORDS;
    }

    return { lat: Number(lat), lng: Number(lng) };
}

/**
 * Extracts distinct vendor IDs associated with an order using Vendure EntityHydrator
 * and falls back to the Vendor repository when no explicit vendor is linked.
 */
export async function extractOrderVendorIds(
    ctx: RequestContext,
    order: Order,
    geoService: GeoService,
    entityHydrator: EntityHydrator,
    fallbackLimit: number,
): Promise<Set<string>> {
    await entityHydrator.hydrate(ctx, order, {
        relations: [
            'lines',
            'lines.productVariant',
            'lines.productVariant.product',
            'lines.productVariant.product.customFields.vendor',
            'lines.customFields.assignedVendor',
            'customFields.vendor',
        ],
    });

    const vendorIds = new Set<string>();

    for (const line of order.lines || []) {
        const assignedVendor = (line.customFields as any)?.assignedVendor;
        const productVendor = (line.productVariant?.product?.customFields as any)?.vendor;
        const lineVendorId =
            (line.customFields as any)?.assignedVendorId ??
            (assignedVendor && typeof assignedVendor === 'object' ? assignedVendor.id : assignedVendor) ??
            (productVendor && typeof productVendor === 'object' ? productVendor.id : productVendor) ??
            (line.productVariant?.product?.customFields as any)?.vendorId;

        if (lineVendorId != null) {
            vendorIds.add(String(lineVendorId));
        }
    }

    const orderVendor = (order.customFields as any)?.vendor;
    const orderVendorId =
        (order.customFields as any)?.vendorId ??
        (orderVendor && typeof orderVendor === 'object' ? orderVendor.id : orderVendor);

    if (orderVendorId != null) {
        vendorIds.add(String(orderVendorId));
    }

    if (vendorIds.size === 0 && fallbackLimit > 0) {
        const fallbackVendors = await geoService.connection.getRepository(ctx, Vendor).find({
            select: ['id'],
            take: fallbackLimit,
        });
        for (const fv of fallbackVendors) {
            vendorIds.add(String(fv.id));
        }
    }

    return vendorIds;
}

let geoService: GeoService | undefined;
let entityHydrator: EntityHydrator | undefined;

export const geoEngineShippingEligibilityChecker = new ShippingEligibilityChecker({
    code: 'geo-engine-shipping-eligibility-checker',
    description: [
        { languageCode: LanguageCode.en, value: 'Check eligibility based on GeoEngine zones and distance' },
        { languageCode: LanguageCode.fr, value: 'Vérifier l\'éligibilité selon les zones et la distance GeoEngine' },
    ],
    args: {},
    init(injector: Injector) {
        geoService = injector.get(GeoService);
        entityHydrator = injector.get(EntityHydrator);
    },
    check: async (ctx, order, args) => {
        if (!geoService || !entityHydrator) return false;

        try {
            const { lat, lng } = await resolveOrderShippingCoordinates(
                ctx,
                order,
                geoService,
                'GeoEngineShippingEligibilityChecker',
            );

            const vendorIds = await extractOrderVendorIds(ctx, order, geoService, entityHydrator, 1);
            if (vendorIds.size === 0) {
                return false;
            }

            for (const vId of Array.from(vendorIds)) {
                const result = await geoService.checkDeliveryEligibility(ctx, { lat, lng }, vId);
                if (!result.eligible) {
                    return false;
                }
            }

            return true;
        } catch (e) {
            Logger.error(
                `Error checking eligibility: ${e instanceof Error ? e.message : String(e)}`,
                'GeoEngineShippingEligibilityChecker',
                e instanceof Error ? e.stack : undefined,
            );
            return false;
        }
    },
});
