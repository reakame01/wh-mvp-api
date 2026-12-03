import { Inject, Injectable } from '@nestjs/common';
import {
  buildPageMeta,
  normalizePageQuery,
  type PagedResult,
} from '../../domain/master-data/pagination';
import type {
  SalesOrderHeader,
  SalesOrderStatus,
} from '../../domain/outbound/sales-order';
import {
  SALES_ORDER_REPOSITORY,
  type SalesOrderQueryPort,
} from './ports/sales-order.repository.port';

@Injectable()
export class ListSalesOrdersUseCase {
  constructor(
    @Inject(SALES_ORDER_REPOSITORY)
    private readonly orders: SalesOrderQueryPort,
  ) {}

  async execute(input: {
    page?: number;
    pageSize?: number;
    search?: string;
    status?: SalesOrderStatus;
    customerId?: string;
    warehouseId?: string;
    sort?: string;
  }): Promise<PagedResult<SalesOrderHeader>> {
    const { page, pageSize } = normalizePageQuery(input.page, input.pageSize);
    const { items, total } = await this.orders.list({
      page,
      pageSize,
      search: input.search?.trim() || undefined,
      status: input.status,
      customerId: input.customerId?.trim() || undefined,
      warehouseId: input.warehouseId?.trim() || undefined,
      sort: input.sort,
    });
    return {
      data: items,
      meta: buildPageMeta(page, pageSize, total),
    };
  }
}
