import { Inject, Injectable } from '@nestjs/common';
import {
  CustomerInactiveError,
  OutboundInvalidTransitionError,
  ProductInactiveError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { AuditActor } from '../audit/audit-entry';
import {
  nextStatusOnConfirm,
  type SalesOrder,
} from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderTransitionPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class ConfirmSalesOrderUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderTransitionPort,
  ) {}

  async execute(id: string, actor: AuditActor): Promise<SalesOrder> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new SalesOrderNotFoundError();
    }
    nextStatusOnConfirm(current.status);
    const result = await this.orders.confirmIfDraft(id, actor);
    if (!result) {
      throw new OutboundInvalidTransitionError();
    }
    if (!result.ok) {
      if (result.reason === 'customer_inactive') {
        throw new CustomerInactiveError();
      }
      throw new ProductInactiveError();
    }
    return result.order;
  }
}
