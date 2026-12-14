import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { TransactionalConnection, RequestContext, Channel, User, Logger } from '@vendure/core';
import { PlatformSettings } from '../entities/platform-settings.entity';

@Injectable()
export class PlatformSettingsService implements OnApplicationBootstrap {
    constructor(
        private connection: TransactionalConnection,
    ) { }

    async getSettings(ctx?: RequestContext): Promise<PlatformSettings | null> {
        const repo = ctx
            ? this.connection.getRepository(ctx, PlatformSettings)
            : this.connection.rawConnection.getRepository(PlatformSettings);
        let settings = await repo.findOne({ where: { id: 'platform_settings' } });
        return settings || null;
    }

    async getOrCreateSettings(ctx?: RequestContext): Promise<PlatformSettings> {
        let settings = await this.getSettings(ctx);
        if (!settings) {
            const repo = ctx
                ? this.connection.getRepository(ctx, PlatformSettings)
                : this.connection.rawConnection.getRepository(PlatformSettings);
            const newSettings = repo.create({
                id: 'platform_settings',
                platformName: 'Ahizan',
                whatsappNumber: '',
                defaultCommissionRate: 10,
                showVendorContact: false,
                vendorContactFields: { phone: true, email: false, whatsapp: true, facebook: false, instagram: false, website: false },
                defaultCurrencyCode: 'XOF',
                defaultPhonePrefix: '+229',
                emailVerificationRequired: false,
                vendorAutoApproval: false,
                placeholderEmailDomain: 'ahizan.com',
                deliveryBaseFee: 500,
                deliveryFeePerKm: 100,
                commissionMode: 'GENERAL',
                collectionCommissionRates: {},
            });
            return repo.save(newSettings) as Promise<PlatformSettings>;
        }
        return settings;
    }

    async updateSettings(ctx: RequestContext, input: Partial<PlatformSettings>): Promise<PlatformSettings> {
        Logger.debug(`updateSettings input: ${JSON.stringify(input)}`, 'PlatformSettingsService');
        const settings = await this.getOrCreateSettings(ctx);
        
        const updateFields: any = {};
        if (input.platformName !== undefined) updateFields.platformName = input.platformName;
        if (input.whatsappNumber !== undefined) updateFields.whatsappNumber = input.whatsappNumber;
        if (input.defaultCommissionRate !== undefined) updateFields.defaultCommissionRate = input.defaultCommissionRate;
        if (input.showVendorContact !== undefined) updateFields.showVendorContact = input.showVendorContact;
        if (input.vendorContactFields !== undefined) updateFields.vendorContactFields = input.vendorContactFields;
        if (input.defaultCurrencyCode !== undefined) updateFields.defaultCurrencyCode = input.defaultCurrencyCode;
        if (input.defaultPhonePrefix !== undefined) updateFields.defaultPhonePrefix = input.defaultPhonePrefix;
        if (input.emailVerificationRequired !== undefined) updateFields.emailVerificationRequired = input.emailVerificationRequired;
        if (input.vendorAutoApproval !== undefined) updateFields.vendorAutoApproval = input.vendorAutoApproval;
        if (input.placeholderEmailDomain !== undefined) updateFields.placeholderEmailDomain = input.placeholderEmailDomain;
        if (input.deliveryBaseFee !== undefined) updateFields.deliveryBaseFee = input.deliveryBaseFee;
        if (input.deliveryFeePerKm !== undefined) updateFields.deliveryFeePerKm = input.deliveryFeePerKm;
        if (input.commissionMode !== undefined) updateFields.commissionMode = input.commissionMode;
        
        if (input.collectionCommissionRates !== undefined) {
            updateFields.collectionCommissionRates = typeof input.collectionCommissionRates === 'string'
                ? JSON.parse(input.collectionCommissionRates)
                : input.collectionCommissionRates;
        }

        Logger.debug(`updateSettings updateFields: ${JSON.stringify(updateFields)}`, 'PlatformSettingsService');
        
        await this.connection.getRepository(ctx, PlatformSettings).update('platform_settings', updateFields);
        
        return this.getOrCreateSettings(ctx);
    }

    async onApplicationBootstrap() {
        try {
            await this.fixCorruptedJsonColumns();
            await this.getOrCreateSettings();
            Logger.info('Settings initialized.', 'PlatformSettingsService');
        } catch (e) {
            Logger.error(`Failed to initialize settings: ${e instanceof Error ? e.message : String(e)}`, 'PlatformSettingsService', e instanceof Error ? e.stack : undefined);
        }
    }

    private async fixCorruptedJsonColumns() {
        try {
            const repo = this.connection.rawConnection.getRepository(PlatformSettings);
            const settings = await repo.findOne({ where: { id: 'platform_settings' } });
            
            if (settings) {
                let needsSave = false;
                
                // Fix vendorContactFields if it's an empty string or invalid
                const vendorContactFields = (settings as any).vendorContactFields;
                if (vendorContactFields && typeof vendorContactFields === 'string') {
                    const trimmed = (vendorContactFields as string).trim();
                    if (trimmed === '' || trimmed === 'null') {
                        (settings as any).vendorContactFields = null;
                        needsSave = true;
                    }
                }
                
                if (needsSave) {
                    await repo.save(settings);
                    Logger.info('Fixed corrupted JSON columns', 'PlatformSettingsService');
                }
            }
        } catch (err) {
            Logger.error(`Error fixing JSON columns: ${err instanceof Error ? err.message : String(err)}`, 'PlatformSettingsService', err instanceof Error ? err.stack : undefined);
        }
    }
}
