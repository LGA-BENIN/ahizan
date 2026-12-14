import { PermissionDefinition } from '@vendure/core';

export const manageRegistrationFieldsPermission = new PermissionDefinition({
    name: 'ManageRegistrationFields',
    description: 'Allows managing vendor registration fields and viewing vendor registration responses',
});
