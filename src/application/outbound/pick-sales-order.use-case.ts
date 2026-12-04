import { Inject, Injectable } from '@nestjs/common';
import {
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import {
  nextStatusOnPick,
  type SalesOrder,
} from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderFulfilmentPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class PickSalesOrderUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderFulfilmentPort,
  ) {}

  async execute(id: string): Promise<SalesOrder> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new SalesOrderNotFoundError();
    }
    nextStatusOnPick(current.status);
    const updated = await this.orders.pickIfAllocated(id);
    if (!updated) {
      throw new OutboundInvalidTransitionError();
    }
    return updated;
  }
}
