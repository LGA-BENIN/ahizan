import {
    OrderProcess,
    OrderState,
    OrderTransitionData,
    Injector,
    OrderService,
    EntityHydrator,
    TransactionalConnection,
    Order,
    Logger,
} from '@vendure/core';
import { SettlementService } from './settlement.service';

/**
 * Custom OrderProcess for Vendure v3 Multi-Vendor Marketplace.
 * Synchronizes the state of the parent Aggregate Order when child Seller Orders transition
 * between states (Shipped, Delivered, Cancelled).
 */
export class MultivendorOrderProcess implements OrderProcess<OrderState> {
    private orderService: OrderService;
    private entityHydrator: EntityHydrator;
    private connection: TransactionalConnection;
    private settlementService: SettlementService;

    init(injector: Injector) {
        this.orderService = injector.get(OrderService);
        this.entityHydrator = injector.get(EntityHydrator);
        this.connection = injector.get(TransactionalConnection);
        this.settlementService = injector.get(SettlementService);
    }

    async onTransitionEnd(
        fromState: OrderState,
        toState: OrderState,
        data: OrderTransitionData
    ) {
        const { ctx, order } = data;

        // If this order is a Seller Order (has aggregateOrderId), check if sibling sub-orders
        // allow transitioning the Aggregate Order (Parent Order)
        if (order.aggregateOrderId) {
            const aggregateOrder = await this.connection.getRepository(ctx, Order).findOne({
                where: { id: order.aggregateOrderId },
                relations: ['sellerOrders'],
            });

            if (!aggregateOrder || !aggregateOrder.sellerOrders || aggregateOrder.sellerOrders.length === 0) {
                return;
            }

            const allSellerOrders = aggregateOrder.sellerOrders;

            // 1. Shipped / PartiallyShipped synchronization:
            if (toState === 'Shipped') {
                const allShippedOrDelivered = allSellerOrders.every(
                    so => so.id === order.id || so.state === 'Shipped' || so.state === 'Delivered'
                );
                if (allShippedOrDelivered && aggregateOrder.state !== 'Shipped' && aggregateOrder.state !== 'Delivered') {
                    await this.orderService.transitionToState(ctx, aggregateOrder.id, 'Shipped').catch(err => {
                        Logger.warn(`Aggregate order transition to Shipped failed: ${err?.message || err}`, 'MultivendorOrderProcess');
                    });
                } else if (!allShippedOrDelivered && aggregateOrder.state !== 'PartiallyShipped' && aggregateOrder.state !== 'Shipped' && aggregateOrder.state !== 'Delivered') {
                    await this.orderService.transitionToState(ctx, aggregateOrder.id, 'PartiallyShipped').catch(err => {
                        Logger.warn(`Aggregate order transition to PartiallyShipped failed: ${err?.message || err}`, 'MultivendorOrderProcess');
                    });
                }
            }

            // 2. Delivered / PartiallyDelivered synchronization:
            if (toState === 'Delivered') {
                const allDelivered = allSellerOrders.every(
                    so => so.id === order.id || so.state === 'Delivered'
                );
                if (allDelivered && aggregateOrder.state !== 'Delivered') {
                    await this.orderService.transitionToState(ctx, aggregateOrder.id, 'Delivered').catch(err => {
                        Logger.warn(`Aggregate order transition to Delivered failed: ${err?.message || err}`, 'MultivendorOrderProcess');
                    });
                } else if (!allDelivered && aggregateOrder.state !== 'PartiallyDelivered' && aggregateOrder.state !== 'Delivered') {
                    await this.orderService.transitionToState(ctx, aggregateOrder.id, 'PartiallyDelivered').catch(err => {
                        Logger.warn(`Aggregate order transition to PartiallyDelivered failed: ${err?.message || err}`, 'MultivendorOrderProcess');
                    });
                }
            }

            // 3. Cancelled synchronization: restore SellerOffer stock for this seller order,
            // and if all seller orders are Cancelled, transition aggregate order to Cancelled
            if (toState === 'Cancelled' && fromState !== 'Cancelled') {
                await this.restoreSellerOfferStock(ctx, order);

                const allCancelled = allSellerOrders.every(
                    so => so.id === order.id || so.state === 'Cancelled'
                );
                if (allCancelled && aggregateOrder.state !== 'Cancelled') {
                    await this.orderService.transitionToState(ctx, aggregateOrder.id, 'Cancelled').catch(err => {
                        Logger.warn(`Aggregate order transition to Cancelled failed: ${err?.message || err}`, 'MultivendorOrderProcess');
                    });
                }
            }
        } else if (toState === 'Delivered') {
            // Trigger settlement creation idempotently whenever an aggregate/standalone order reaches Delivered
            try {
                await this.settlementService.createSettlementsForDeliveredOrder(ctx, order);
            } catch (err: any) {
                Logger.error(
                    `Failed to create settlements for delivered order #${order.code || order.id}: ${err?.message || err}`,
                    'MultivendorOrderProcess',
                    err?.stack
                );
            }
        }
    }

    private async restoreSellerOfferStock(ctx: any, order: Order): Promise<void> {
        try {
            await this.entityHydrator.hydrate(ctx, order, {
                relations: ['lines', 'lines.productVariant'],
            });
            for (const line of order.lines || []) {
                const qty = Number(line.quantity || 0);
                const sellerOfferId = (line.customFields as any)?.sellerOfferId;
                if (qty <= 0 || !sellerOfferId || !line.productVariant?.id) {
                    continue;
                }
                await this.connection.rawConnection.query(
                    `UPDATE seller_offer SET stock = stock + $1, "updatedAt" = NOW()
                     WHERE id = $2 AND "productVariantId" = $3`,
                    [qty, Number(sellerOfferId), Number(line.productVariant.id)]
                );
            }
        } catch (err: any) {
            Logger.error(
                `Failed to restore SellerOffer stock for cancelled order #${order.code || order.id}: ${err?.message || err}`,
                'MultivendorOrderProcess',
                err?.stack
            );
        }
    }
}

export const multivendorOrderProcess = new MultivendorOrderProcess();
