import { PluginCommonModule, VendurePlugin } from '@vendure/core';
import { manageRegistrationFieldsPermission } from './page-inscription.permissions';

export { manageRegistrationFieldsPermission };
import { RegistrationField } from './entities/registration-field.entity';
import { RegistrationResponse } from './entities/registration-response.entity';
import { RegistrationFieldService } from './service/registration-field.service';
import { adminApiExtensions, shopApiExtensions } from './api/api-extensions';
import { RegistrationFieldAdminResolver, RegistrationFieldShopResolver } from './api/registration-field.resolver';

@VendurePlugin({
    imports: [PluginCommonModule],
    entities: [RegistrationField, RegistrationResponse],
    providers: [RegistrationFieldService],
    adminApiExtensions: {
        schema: adminApiExtensions,
        resolvers: [RegistrationFieldAdminResolver],
    },
    shopApiExtensions: {
        schema: shopApiExtensions,
        resolvers: [RegistrationFieldShopResolver],
    },
    dashboard: './dashboard',
    compatibility: '^3.0.0',
    configuration: config => {
        if (!config.authOptions.customPermissions) {
            config.authOptions.customPermissions = [];
        }
        if (!config.authOptions.customPermissions.some((p: any) => p.name === 'ManageRegistrationFields')) {
            config.authOptions.customPermissions.push(manageRegistrationFieldsPermission);
        }
        return config;
    },
})
export class PageInscriptionPlugin {
    constructor() {
        console.log('PageInscriptionPlugin initialized');
    }
}
