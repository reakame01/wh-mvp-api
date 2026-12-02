import { Inject, Injectable } from '@nestjs/common';
import { PurchaseOrderNotFoundError } from '../../domain/inbound/inbound.errors';
import type { PurchaseOrder } from '../../domain/inbound/purchase-order';
import {
  PURCHASE_ORDER_REPOSITORY,
  type PurchaseOrderQueryPort,
} from './ports/purchase-order.repository.port';

@Injectable()
export class GetPurchaseOrderUseCase {
  constructor(
    @Inject(PURCHASE_ORDER_REPOSITORY)
    private readonly orders: PurchaseOrderQueryPort,
  ) {}

  async execute(id: string): Promise<PurchaseOrder> {
    const order = await this.orders.findById(id);
    if (!order) {
      throw new PurchaseOrderNotFoundError();
    }
    return order;
  }
}
