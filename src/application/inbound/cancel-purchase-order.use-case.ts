import { Inject, Injectable } from '@nestjs/common';
import {
  InboundInvalidTransitionError,
  PurchaseOrderNotFoundError,
} from '../../domain/inbound/inbound.errors';
import {
  nextStatusOnCancel,
  type PurchaseOrder,
} from '../../domain/inbound/purchase-order';
import {
  PURCHASE_ORDER_REPOSITORY,
  type PurchaseOrderTransitionPort,
} from './ports/purchase-order.repository.port';

@Injectable()
export class CancelPurchaseOrderUseCase {
  constructor(
    @Inject(PURCHASE_ORDER_REPOSITORY)
    private readonly orders: PurchaseOrderTransitionPort,
  ) {}

  async execute(id: string): Promise<PurchaseOrder> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new PurchaseOrderNotFoundError();
    }
    const hasGoodsReceipt =
      current.status === 'ORDERED'
        ? await this.orders.hasGoodsReceipt(id)
        : false;
    nextStatusOnCancel(current.status, hasGoodsReceipt);
    const updated = await this.orders.cancelIfAllowed(id);
    if (!updated) {
      throw new InboundInvalidTransitionError();
    }
    return updated;
  }
}
