import { Inject, Injectable } from '@nestjs/common';
import {
  OutboundInsufficientStockError,
  OutboundInvalidTransitionError,
  ProductInactiveError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { AuditActor } from '../audit/audit-entry';
import {
  nextStatusOnAllocate,
  type SalesOrderWithAllocations,
} from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderAllocationPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class AllocateSalesOrderUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderAllocationPort,
  ) {}

  async execute(
    id: string,
    actor: AuditActor,
  ): Promise<SalesOrderWithAllocations> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new SalesOrderNotFoundError();
    }
    nextStatusOnAllocate(current.status);
    const result = await this.orders.allocateIfConfirmed(id, actor);
    if (!result) {
      throw new OutboundInvalidTransitionError();
    }
    if (!result.ok) {
      if (result.reason === 'product_inactive') {
        throw new ProductInactiveError();
      }
      throw new OutboundInsufficientStockError();
    }
    return result.order;
  }
}
