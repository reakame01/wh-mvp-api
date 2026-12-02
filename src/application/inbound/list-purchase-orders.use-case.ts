import { Inject, Injectable } from '@nestjs/common';
import {
  buildPageMeta,
  normalizePageQuery,
  type PagedResult,
} from '../../domain/master-data/pagination';
import type {
  PurchaseOrderHeader,
  PurchaseOrderStatus,
} from '../../domain/inbound/purchase-order';
import {
  PURCHASE_ORDER_REPOSITORY,
  type PurchaseOrderQueryPort,
} from './ports/purchase-order.repository.port';

@Injectable()
export class ListPurchaseOrdersUseCase {
  constructor(
    @Inject(PURCHASE_ORDER_REPOSITORY)
    private readonly orders: PurchaseOrderQueryPort,
  ) {}

  async execute(input: {
    page?: number;
    pageSize?: number;
    search?: string;
    status?: PurchaseOrderStatus;
    supplierId?: string;
    sort?: string;
  }): Promise<PagedResult<PurchaseOrderHeader>> {
    const { page, pageSize } = normalizePageQuery(input.page, input.pageSize);
    const { items, total } = await this.orders.list({
      page,
      pageSize,
      search: input.search?.trim() || undefined,
      status: input.status,
      supplierId: input.supplierId?.trim() || undefined,
      sort: input.sort,
    });
    return {
      data: items,
      meta: buildPageMeta(page, pageSize, total),
    };
  }
}
