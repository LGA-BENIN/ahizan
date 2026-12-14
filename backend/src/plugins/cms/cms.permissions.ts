import { PermissionDefinition } from '@vendure/core';

export const manageCMSPermission = new PermissionDefinition({
    name: 'ManageCMS',
    description: 'Allows managing CMS pages, sections, presets, seasons and habillage',
});
