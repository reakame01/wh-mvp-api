import { Inject, Injectable } from '@nestjs/common';
import {
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { AuditActor } from '../audit/audit-entry';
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

  async execute(id: string, actor: AuditActor): Promise<SalesOrder> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new SalesOrderNotFoundError();
    }
    nextStatusOnPick(current.status);
    const updated = await this.orders.pickIfAllocated(id, actor);
    if (!updated) {
      throw new OutboundInvalidTransitionError();
    }
    return updated;
  }
}
