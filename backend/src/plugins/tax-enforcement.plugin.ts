import {
    VendurePlugin,
    PluginCommonModule,
    EventBus,
    ProductVariantEvent,
    TaxCategoryService,
    TaxRateService,
    RequestContext,
    TransactionalConnection,
    TaxCategory,
    TaxRate,
    ZoneService,
    ChannelService,
    Channel,
    CurrencyCode,
    ProductVariant,
} from '@vendure/core';
import { OnApplicationBootstrap } from '@nestjs/common';
import { In } from 'typeorm';

@VendurePlugin({
    imports: [PluginCommonModule],
    compatibility: '^3.0.0',
})
export class TaxEnforcementPlugin implements OnApplicationBootstrap {
    constructor(
        private eventBus: EventBus,
        private connection: TransactionalConnection,
        private taxCategoryService: TaxCategoryService,
        private taxRateService: TaxRateService,
        private zoneService: ZoneService,
        private channelService: ChannelService,
    ) { }

    async onApplicationBootstrap() {
        const ctx = await this.createSuperAdminContext();
        await this.ensureTaxConfiguration(ctx);
        await this.ensureChannelCurrency(ctx);

        // Subscribe to product variant events to enforce tax category
        this.eventBus.ofType(ProductVariantEvent).subscribe(async (event) => {
            if (event.type === 'created' || event.type === 'updated') {
                await this.enforceTaxCategory(event.ctx, event.entity);
            }
        });
    }

    private async createSuperAdminContext(): Promise<RequestContext> {
        const channel = await this.channelService.getDefaultChannel();
        return new RequestContext({
            channel,
            apiType: 'admin',
            isAuthorized: true,
            authorizedAsOwnerOnly: false,
        });
    }

    private async ensureTaxConfiguration(ctx: RequestContext) {
        console.log('[TaxEnforcementPlugin] Checking Tax Configuration...');

        // 1. Ensure "Standard Tax" Category (0% default for PARTICULIER / TPS)
        let taxCategory = await this.connection.getRepository(ctx, TaxCategory).findOne({
            where: { name: 'Standard Tax' }
        });

        if (!taxCategory) {
            console.log('[TaxEnforcementPlugin] Creating "Standard Tax" Category...');
            taxCategory = await this.taxCategoryService.create(ctx, {
                name: 'Standard Tax',
                isDefault: true,
            });
        }

        // 1b. Ensure "TVA Standard (18%)" Category (18% for REEL)
        let tvaCategory = await this.connection.getRepository(ctx, TaxCategory).findOne({
            where: { name: 'TVA Standard (18%)' }
        });

        if (!tvaCategory) {
            console.log('[TaxEnforcementPlugin] Creating "TVA Standard (18%)" Category...');
            tvaCategory = await this.taxCategoryService.create(ctx, {
                name: 'TVA Standard (18%)',
                isDefault: false,
            });
        }

        // 2. Ensure "Global" Zone (or use default)
        const zones = await this.zoneService.findAll(ctx);
        let zone = zones.items.find(z => z.name === 'Global') || zones.items[0];

        if (!zone) {
            console.log('[TaxEnforcementPlugin] Creating "Global" Zone...');
            zone = await this.zoneService.create(ctx, { name: 'Global' });
        }

        // 3. Ensure 0% Tax Rate for Standard Tax
        const taxRates = await this.taxRateService.findAll(ctx, { take: 100 });
        let zeroRate = taxRates.items.find(r => r.name === 'No Tax Check' || r.value === 0);

        if (!zeroRate) {
            console.log('[TaxEnforcementPlugin] Creating 0% Tax Rate...');
            await this.taxRateService.create(ctx, {
                name: 'No Tax Check',
                enabled: true,
                value: 0,
                categoryId: taxCategory.id,
                zoneId: zone.id,
            });
        } else {
            // Ensure existing zero rate is linked to our standard category
            if (!zeroRate.category || zeroRate.category.id !== taxCategory.id) {
                await this.taxRateService.update(ctx, {
                    id: zeroRate.id,
                    categoryId: taxCategory.id
                });
            }
        }

        // 4. Ensure 18% Tax Rate for TVA Standard (18%) on Global Zone
        let tvaRate = taxRates.items.find(
            r => r.name === 'TVA Standard (18%)' || r.category?.id === tvaCategory!.id
        );

        if (!tvaRate) {
            console.log('[TaxEnforcementPlugin] Creating 18% Tax Rate...');
            await this.taxRateService.create(ctx, {
                name: 'TVA Standard (18%)',
                enabled: true,
                value: 18,
                categoryId: tvaCategory.id,
                zoneId: zone.id,
            });
        } else if (
            !tvaRate.category ||
            tvaRate.category.id !== tvaCategory.id ||
            tvaRate.value !== 18 ||
            !tvaRate.enabled
        ) {
            await this.taxRateService.update(ctx, {
                id: tvaRate.id,
                enabled: true,
                value: 18,
                categoryId: tvaCategory.id,
                zoneId: zone.id,
            });
        }
        console.log('[TaxEnforcementPlugin] Tax Configuration Ensured.');
    }

    private async ensureChannelCurrency(ctx: RequestContext) {
        console.log('[TaxEnforcementPlugin] Checking Channel Currency...');

        const defaultChannel = await this.channelService.getDefaultChannel();

        // Check if currency needs to be changed to XOF
        const needsCurrencyUpdate = defaultChannel.defaultCurrencyCode !== CurrencyCode.XOF;

        // Check if default tax zone is missing
        const zones = await this.zoneService.findAll(ctx);
        const globalZone = zones.items.find(z => z.name === 'Global') || zones.items[0];

        if (needsCurrencyUpdate || !defaultChannel.defaultTaxZone) {
            console.log(`[TaxEnforcementPlugin] Updating default channel: currency=${needsCurrencyUpdate ? 'USD→XOF' : 'OK'}, taxZone=${!defaultChannel.defaultTaxZone ? 'MISSING' : 'OK'}`);

            const updateInput: any = {
                id: defaultChannel.id,
            };

            if (needsCurrencyUpdate) {
                updateInput.defaultCurrencyCode = CurrencyCode.XOF;
                updateInput.availableCurrencyCodes = [CurrencyCode.XOF];
            }

            if (!defaultChannel.defaultTaxZone && globalZone) {
                updateInput.defaultTaxZoneId = globalZone.id;
            }

            if (!defaultChannel.defaultShippingZone && globalZone) {
                updateInput.defaultShippingZoneId = globalZone.id;
            }

            await this.channelService.update(ctx, updateInput);
            console.log('[TaxEnforcementPlugin] Channel updated successfully.');
        } else {
            console.log('[TaxEnforcementPlugin] Channel currency is already XOF.');
        }
    }

    private async enforceTaxCategory(ctx: RequestContext, variants: any | any[]) {
        const variantsArray = Array.isArray(variants) ? variants : [variants];
        const variantIds = variantsArray.map((v: any) => v?.id).filter(Boolean);
        if (variantIds.length === 0) return;

        const taxCategoryRepo = this.connection.getRepository(ctx, TaxCategory);
        const standardTaxCategory = await taxCategoryRepo.findOne({
            where: { name: 'Standard Tax' }
        });
        if (!standardTaxCategory) return;

        const tvaTaxCategory = await taxCategoryRepo.findOne({
            where: { name: 'TVA Standard (18%)' }
        });

        const variantRepo = this.connection.getRepository(ctx, ProductVariant);
        const loadedVariants = await variantRepo.find({
            where: { id: In(variantIds) },
            relations: ['product', 'product.customFields.vendor'],
        });

        const toStandardIds: Array<string | number> = [];
        const toTvaIds: Array<string | number> = [];

        for (const variant of loadedVariants) {
            const vendor = (variant.product?.customFields as any)?.vendor;
            const isReel = vendor?.taxRegime === 'REEL' && !!tvaTaxCategory;
            const targetCategory = isReel ? tvaTaxCategory! : standardTaxCategory;

            if (variant.taxCategoryId !== targetCategory.id) {
                if (isReel) {
                    toTvaIds.push(variant.id);
                } else {
                    toStandardIds.push(variant.id);
                }
            }
        }

        if (toTvaIds.length > 0 && tvaTaxCategory) {
            console.log(`[TaxEnforcementPlugin] Enforcing 18% TVA on ${toTvaIds.length} variants...`);
            await variantRepo.update({ id: In(toTvaIds) }, { taxCategory: tvaTaxCategory });
        }

        if (toStandardIds.length > 0) {
            console.log(`[TaxEnforcementPlugin] Enforcing 0% Tax on ${toStandardIds.length} variants...`);
            await variantRepo.update({ id: In(toStandardIds) }, { taxCategory: standardTaxCategory });
        }
    }
}

