import { PermissionDefinition } from '@vendure/core';

export const manageNotificationsPermission = new PermissionDefinition({
    name: 'ManageNotifications',
    description: 'Allows managing notification settings, logs, and sending broadcast/bulk notifications',
});
