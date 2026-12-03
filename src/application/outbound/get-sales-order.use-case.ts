import { Inject, Injectable } from '@nestjs/common';
import { SalesOrderNotFoundError } from '../../domain/outbound/outbound.errors';
import type { SalesOrder } from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderQueryPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class GetSalesOrderUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderQueryPort,
  ) {}

  async execute(id: string): Promise<SalesOrder> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new SalesOrderNotFoundError();
    }
    return current;
  }
}
