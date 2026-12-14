import { EntityHydrator, Injector, LanguageCode, Logger, ShippingCalculator } from '@vendure/core';
import { PlatformSettingsService } from '../../multivendor/service/platform-settings.service';
import { GeoService } from '../service/geo.service';
import {
    extractOrderVendorIds,
    resolveOrderShippingCoordinates,
} from './geo-engine-shipping.eligibility-checker';

let geoService: GeoService | undefined;
let entityHydrator: EntityHydrator | undefined;
let platformSettingsService: PlatformSettingsService | undefined;

export const geoEngineShippingCalculator = new ShippingCalculator({
    code: 'geo-engine-shipping-calculator',
    description: [
        { languageCode: LanguageCode.en, value: 'Dynamic GeoEngine Delivery Cost' },
        { languageCode: LanguageCode.fr, value: 'Frais de livraison dynamique GeoEngine' },
    ],
    args: {},
    init(injector: Injector) {
        geoService = injector.get(GeoService);
        entityHydrator = injector.get(EntityHydrator);
        platformSettingsService = injector.get(PlatformSettingsService);
    },
    calculate: async (ctx, order, args) => {
        if (!geoService || !entityHydrator) {
            return {
                price: 0,
                priceIncludesTax: false,
                taxRate: 0,
                priceWithTax: 0,
            };
        }

        const { lat, lng } = await resolveOrderShippingCoordinates(
            ctx,
            order,
            geoService,
            'GeoEngineShippingCalculator',
        );

        // Fetch platform settings baseFee to guarantee no 0 FCFA shipping by mistake
        let baseFee = 500;
        try {
            if (platformSettingsService) {
                const settings = await platformSettingsService.getSettings(ctx);
                if (settings?.deliveryBaseFee != null) {
                    baseFee = Number(settings.deliveryBaseFee);
                }
            }
        } catch (err) {
            Logger.warn(
                `Failed to fetch deliveryBaseFee, using fallback 500: ${err instanceof Error ? err.message : String(err)}`,
                'GeoEngineShippingCalculator',
            );
        }

        try {
            const vendorIds = await extractOrderVendorIds(ctx, order, geoService, entityHydrator, 5);

            // Calculate delivery cost for each seller using GeoEngine resolveCoordinates (Single Source of Truth)
            const currentLocation = await geoService.resolveCoordinates(ctx, lat, lng);
            let maxFee = currentLocation.deliveryZonePrice || 0;

            for (const vId of Array.from(vendorIds)) {
                try {
                    const result = await geoService.checkDeliveryEligibility(ctx, { lat, lng }, vId);
                    if (result && typeof result.fee === 'number') {
                        maxFee = Math.max(maxFee, result.fee);
                    }
                } catch (e) {
                    Logger.error(
                        `Eligibility check failed for vendor ${vId}: ${e instanceof Error ? e.message : String(e)}`,
                        'GeoEngineShippingCalculator',
                        e instanceof Error ? e.stack : undefined,
                    );
                }
            }

            let finalPrice = maxFee;
            if (geoService.getMatchingZonePrices) {
                const zonePrices = await geoService.getMatchingZonePrices(ctx, { lat, lng });
                const maxCap = zonePrices?.maxPrice ?? null;
                if (maxCap != null && maxCap > 0) {
                    finalPrice = Math.min(finalPrice, maxCap);
                }
            }

            // Enforce base price floor: delivery cost must never go below baseFee
            finalPrice = Math.max(finalPrice, baseFee);

            return {
                price: finalPrice,
                priceIncludesTax: false,
                taxRate: 0,
                priceWithTax: finalPrice,
            };
        } catch (e) {
            Logger.error(
                `Error calculating delivery cost: ${e instanceof Error ? e.message : String(e)}`,
                'GeoEngineShippingCalculator',
                e instanceof Error ? e.stack : undefined,
            );
            return {
                price: baseFee,
                priceIncludesTax: false,
                taxRate: 0,
                priceWithTax: baseFee,
            };
        }
    },
});
