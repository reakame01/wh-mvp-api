import { Inject, Injectable } from '@nestjs/common';
import {
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { AuditActor } from '../audit/audit-entry';
import {
  nextStatusOnCancel,
  type SalesOrder,
} from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderTransitionPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class CancelSalesOrderUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderTransitionPort,
  ) {}

  async execute(id: string, actor: AuditActor): Promise<SalesOrder> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new SalesOrderNotFoundError();
    }
    nextStatusOnCancel(current.status);
    const updated = await this.orders.cancelIfAllowed(id, actor);
    if (!updated) {
      throw new OutboundInvalidTransitionError();
    }
    return updated;
  }
}
