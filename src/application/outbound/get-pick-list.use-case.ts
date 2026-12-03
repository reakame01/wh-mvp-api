import { Inject, Injectable } from '@nestjs/common';
import { SalesOrderNotFoundError } from '../../domain/outbound/outbound.errors';
import type { PickList } from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderPickListPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class GetPickListUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderPickListPort,
  ) {}

  async execute(id: string): Promise<PickList> {
    const pickList = await this.orders.findPickList(id);
    if (!pickList) {
      throw new SalesOrderNotFoundError();
    }
    return pickList;
  }
}
