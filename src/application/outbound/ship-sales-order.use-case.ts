import { Inject, Injectable } from '@nestjs/common';
import {
  OutboundInvalidTransitionError,
  SalesOrderNotFoundError,
} from '../../domain/outbound/outbound.errors';
import type { AuditActor } from '../audit/audit-entry';
import {
  nextStatusOnShip,
  type SalesOrderShipment,
} from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderFulfilmentPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class ShipSalesOrderUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderFulfilmentPort,
  ) {}

  async execute(id: string, actor: AuditActor): Promise<SalesOrderShipment> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new SalesOrderNotFoundError();
    }
    nextStatusOnShip(current.status);
    const shipped = await this.orders.shipIfPicked(id, actor);
    if (!shipped) {
      throw new OutboundInvalidTransitionError();
    }
    return shipped;
  }
}
