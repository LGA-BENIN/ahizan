import gql from 'graphql-tag';
import { Args, Mutation, Query, Resolver } from '@nestjs/graphql';
import { Allow, Permission, Ctx, RequestContext, TransactionalConnection, User, Customer } from '@vendure/core';
import { BrevoSmsService } from './brevo-sms.service';
import { BrevoSettings } from './entities/brevo-settings.entity';
import { Vendor } from '../multivendor/entities/vendor.entity';
import { manageNotificationsPermission } from './notifications.permissions';

// ─── GraphQL Schema Extension ────────────────────────────────────────────────

export const notificationsAdminApiExtensions = gql`
    type BrevoSettings {
        id: ID!
        brevoApiKey: String
        defaultPhonePrefix: String!
        emailMethod: String
        smtpHost: String
        smtpPort: Int
        smtpUser: String
        smtpPassword: String
        fromEmail: String
        fromName: String
        channelsConfig: JSON
    }

    input UpdateBrevoSettingsInput {
        brevoApiKey: String
        defaultPhonePrefix: String
        emailMethod: String
        smtpHost: String
        smtpPort: Int
        smtpUser: String
        smtpPassword: String
        fromEmail: String
        fromName: String
        channelsConfig: JSON
    }

    type NotificationStats {
        total: Int!
        unread: Int!
        sent24h: Int!
        failed: Int!
    }

    type AdminNotificationLog {
        id: ID!
        createdAt: DateTime!
        userId: String
        eventType: String!
        title: String
        body: String
        channel: String
        isRead: Boolean!
        sendSuccess: Boolean!
        sendError: String
    }

    type AdminNotificationLogList {
        items: [AdminNotificationLog!]!
        totalItems: Int!
    }

    input NotificationLogListOptions {
        skip: Int
        take: Int
    }

    type AdminUserItem {
        id: ID!
        identifier: String!
    }

    type AdminUserList {
        items: [AdminUserItem!]!
        totalItems: Int!
    }

    type BroadcastResult {
        sent: Int!
        failed: Int!
    }

    type TargetEmailRecipient {
        email: String!
        name: String
        role: String!
    }

    type TargetEmailListResult {
        target: String!
        total: Int!
        recipients: [TargetEmailRecipient!]!
    }

    type BulkEmailResult {
        success: Boolean!
        sentCount: Int!
        failedCount: Int!
    }

    extend type Query {
        brevoSettings: BrevoSettings
        notificationStats: NotificationStats!
        notificationLogs(options: NotificationLogListOptions): AdminNotificationLogList!
        searchUsers(emailQuery: String, take: Int, skip: Int): AdminUserList!
        vapidPublicKey: String!
        availableRecipientEmails(target: String!): TargetEmailListResult!
    }

    type PushSubscriptionResult {
        success: Boolean!
    }

    extend type Mutation {
        updateBrevoSettings(input: UpdateBrevoSettingsInput!): BrevoSettings!
        sendNotificationToUser(
            userId: ID!
            title: String!
            body: String!
            channel: String!
            actionUrl: String
        ): Boolean!
        sendBroadcastNotification(
            userIds: [ID!]!
            title: String!
            body: String!
            channel: String!
            actionUrl: String
        ): BroadcastResult!
        sendBulkEmail(
            target: String!
            subject: String!
            contentHtml: String!
            selectedEmails: [String!]
        ): BulkEmailResult!
        subscribeToPush(endpoint: String!, p256dh: String!, auth: String!, userAgent: String, portal: String): PushSubscriptionResult!
        unsubscribeFromPush(endpoint: String!): PushSubscriptionResult!
        testSmtpConnection(email: String!): Boolean!
        testSmtpConnectionDirect(
            email: String!
            emailMethod: String!
            smtpHost: String
            smtpPort: Int
            smtpUser: String
            smtpPassword: String
            brevoApiKey: String
            fromEmail: String
            fromName: String
        ): Boolean!
        markNotificationsAsRead(ids: [ID!]): Boolean!
    }
`;

// ─── Admin API Resolver ───────────────────────────────────────────────────────

import { NotificationsService, NotificationPayload } from './notifications.service';
import { NotificationLog } from './entities/notification-log.entity';
import { Not } from 'typeorm';

@Resolver()
export class NotificationsAdminResolver {
    constructor(
        private readonly smsService: BrevoSmsService,
        private readonly notificationsService: NotificationsService,
        private readonly connection: TransactionalConnection,
    ) { }

    @Query()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async brevoSettings(@Ctx() ctx: RequestContext): Promise<BrevoSettings | null> {
        return this.smsService.getSettings();
    }

    @Query()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async notificationStats(@Ctx() ctx: RequestContext) {
        return this.notificationsService.getStats(ctx);
    }

    @Query()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async notificationLogs(
        @Ctx() ctx: RequestContext,
        @Args('options') options?: { skip?: number; take?: number },
    ): Promise<{ items: NotificationLog[]; totalItems: number }> {
        const repo = this.connection.getRepository(ctx, NotificationLog);
        const skip = options?.skip ?? 0;
        const take = options?.take ?? 25;
        const where: any = { eventType: Not('BUYER_EVENT') };
        if (ctx.activeUserId) {
            where.userId = ctx.activeUserId.toString();
        }
        const [items, totalItems] = await repo.findAndCount({
            where,
            order: { createdAt: 'DESC' },
            skip,
            take,
        });
        return { items, totalItems };
    }

    @Query()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async searchUsers(
        @Ctx() ctx: RequestContext,
        @Args('emailQuery') emailQuery?: string,
        @Args('take') take?: number,
        @Args('skip') skip?: number,
    ): Promise<{ items: { id: string; identifier: string }[]; totalItems: number }> {
        return this.notificationsService.searchUsers(ctx, emailQuery, take ?? 20, skip ?? 0);
    }

    @Mutation()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async updateBrevoSettings(
        @Ctx() ctx: RequestContext,
        @Args('input') input: Partial<BrevoSettings>,
    ): Promise<BrevoSettings> {
        return this.smsService.saveSettings(input);
    }

    @Mutation()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async markNotificationsAsRead(
        @Ctx() ctx: RequestContext,
        @Args('ids') ids?: string[],
    ): Promise<boolean> {
        return this.notificationsService.markNotificationsAsRead(ctx, ids);
    }

    @Mutation()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async sendNotificationToUser(
        @Ctx() ctx: RequestContext,
        @Args('userId') userId: string,
        @Args('title') title: string,
        @Args('body') body: string,
        @Args('channel') channel: string,
        @Args('actionUrl') actionUrl?: string,
    ): Promise<boolean> {
        const channels = this.parseChannels(channel);
        const payload: NotificationPayload = {
            userId,
            eventType: 'ADMIN_MANUAL',
            title,
            body,
            channels,
            actionUrl,
        };
        await this.notificationsService.notify(ctx, payload);
        return true;
    }

    @Mutation()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async sendBroadcastNotification(
        @Ctx() ctx: RequestContext,
        @Args('userIds') userIds: string[],
        @Args('title') title: string,
        @Args('body') body: string,
        @Args('channel') channel: string,
        @Args('actionUrl') actionUrl?: string,
    ): Promise<{ sent: number; failed: number }> {
        const channels = this.parseChannels(channel);
        let sent = 0;
        let failed = 0;

        const batchSize = 50;
        for (let i = 0; i < userIds.length; i += batchSize) {
            const batch = userIds.slice(i, i + batchSize);
            await Promise.all(
                batch.map(async (userId) => {
                    try {
                        await this.notificationsService.notify(ctx, {
                            userId,
                            eventType: 'ADMIN_BROADCAST',
                            title,
                            body,
                            channels,
                            actionUrl,
                        });
                        sent++;
                    } catch {
                        failed++;
                    }
                })
            );
        }

        return { sent, failed };
    }

    @Query()
    @Allow(Permission.Authenticated)
    async vapidPublicKey(): Promise<string> {
        return process.env.VAPID_PUBLIC_KEY || '';
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    async subscribeToPush(
        @Ctx() ctx: RequestContext,
        @Args('endpoint') endpoint: string,
        @Args('p256dh') p256dh: string,
        @Args('auth') auth: string,
        @Args('userAgent') userAgent?: string,
        @Args('portal') portal?: string,
    ) {
        if (!ctx.activeUserId) return { success: false };
        await this.notificationsService.savePushSubscription(ctx, ctx.activeUserId.toString(), {
            endpoint,
            p256dh,
            auth,
            userAgent,
            portal: portal || 'admin',
        });
        return { success: true };
    }

    @Mutation()
    @Allow(Permission.Authenticated)
    async unsubscribeFromPush(
        @Ctx() ctx: RequestContext,
        @Args('endpoint') endpoint: string,
    ) {
        if (!ctx.activeUserId) return { success: false };
        await this.notificationsService.removePushSubscription(ctx, endpoint);
        return { success: true };
    }

    @Mutation()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async testSmtpConnection(
        @Ctx() ctx: RequestContext,
        @Args('email') email: string,
    ): Promise<boolean> {
        const settings = await this.smsService.getSettings();
        if (!settings) {
            throw new Error('Paramètres Brevo/SMTP introuvables. Veuillez d\'abord enregistrer vos paramètres.');
        }
        await this.smsService.sendTransactionalEmail(
            email,
            'Test de Connexion Ahizan Notifications',
            '<h1>Configuration Valide !</h1><p>Votre serveur de messagerie SMTP ou API Brevo fonctionne correctement.</p>',
            settings,
        );
        return true;
    }

    @Mutation()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async testSmtpConnectionDirect(
        @Ctx() ctx: RequestContext,
        @Args('email') email: string,
        @Args('emailMethod') emailMethod: string,
        @Args('smtpHost') smtpHost?: string,
        @Args('smtpPort') smtpPort?: number,
        @Args('smtpUser') smtpUser?: string,
        @Args('smtpPassword') smtpPassword?: string,
        @Args('brevoApiKey') brevoApiKey?: string,
        @Args('fromEmail') fromEmail?: string,
        @Args('fromName') fromName?: string,
    ): Promise<boolean> {
        // Build a temporary settings object from the provided args
        const tempSettings = {
            emailMethod: emailMethod || 'smtp',
            smtpHost: smtpHost || '',
            smtpPort: smtpPort || 587,
            smtpUser: smtpUser || '',
            smtpPassword: smtpPassword || '',
            brevoApiKey: brevoApiKey || '',
            fromEmail: fromEmail || 'noreply@ahizan.com',
            fromName: fromName || 'AHIZAN',
            defaultPhonePrefix: '+229',
        } as any;

        await this.smsService.sendTransactionalEmail(
            email,
            'Test Direct - Ahizan Notifications',
            '<h1>Configuration Valide !</h1><p>Les identifiants que vous avez saisis fonctionnent correctement.</p>',
            tempSettings,
        );
        return true;
    }

    @Query()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async availableRecipientEmails(
        @Ctx() ctx: RequestContext,
        @Args('target') target: string,
    ): Promise<{ target: string; total: number; recipients: { email: string; name?: string; role: string }[] }> {
        const recipientsMap = new Map<string, { email: string; name?: string; role: string }>();

        if (target === 'CUSTOMERS' || target === 'ALL') {
            const customers = await this.connection.rawConnection.getRepository(Customer).find();
            for (const c of customers) {
                if (c.emailAddress && c.emailAddress.includes('@')) {
                    const name = [c.firstName, c.lastName].filter(Boolean).join(' ') || c.emailAddress;
                    recipientsMap.set(c.emailAddress.toLowerCase(), {
                        email: c.emailAddress,
                        name,
                        role: 'CLIENT',
                    });
                }
            }
        }

        if (target === 'SELLERS' || target === 'ALL') {
            const vendors = await this.connection.rawConnection.getRepository(Vendor).find();
            for (const v of vendors) {
                if (v.email && v.email.includes('@')) {
                    recipientsMap.set(v.email.toLowerCase(), {
                        email: v.email,
                        name: v.name || v.email,
                        role: 'VENDEUR',
                    });
                }
            }
        }

        const recipients = Array.from(recipientsMap.values());
        return {
            target,
            total: recipients.length,
            recipients,
        };
    }

    @Mutation()
    @Allow(manageNotificationsPermission.Permission, Permission.UpdateSettings)
    async sendBulkEmail(
        @Ctx() ctx: RequestContext,
        @Args('target') target: string,
        @Args('subject') subject: string,
        @Args('contentHtml') contentHtml: string,
        @Args('selectedEmails', { nullable: true }) selectedEmails?: string[],
    ): Promise<{ success: boolean; sentCount: number; failedCount: number }> {
        const settings = await this.smsService.getSettings();
        if (!settings) {
            throw new Error('Paramètres Brevo/SMTP introuvables. Veuillez d\'abord enregistrer vos paramètres.');
        }

        let targetList: string[] = [];

        if (selectedEmails && selectedEmails.length > 0) {
            targetList = selectedEmails;
        } else {
            const available = await this.availableRecipientEmails(ctx, target);
            targetList = available.recipients.map(r => r.email);
        }

        let sentCount = 0;
        let failedCount = 0;

        for (const email of targetList) {
            try {
                await this.smsService.sendTransactionalEmail(email, subject, contentHtml, settings);
                sentCount++;
            } catch (err) {
                failedCount++;
            }
        }

        return {
            success: sentCount > 0,
            sentCount,
            failedCount,
        };
    }

    // ─────────────────────────────────────────────
    // Helpers
    // ─────────────────────────────────────────────

    private parseChannels(channel: string): ('IN_APP' | 'PUSH' | 'EMAIL' | 'SMS')[] {
        switch (channel) {
            case 'IN_APP': return ['IN_APP'];
            case 'PUSH':   return ['PUSH'];
            case 'EMAIL':  return ['EMAIL'];
            case 'SMS':    return ['SMS'];
            case 'ALL':    return ['IN_APP', 'PUSH'];
            default:       return ['IN_APP'];
        }
    }
}
