import { Inject, Injectable } from '@nestjs/common';
import {
  buildPageMeta,
  normalizePageQuery,
  type PagedResult,
} from '../../domain/master-data/pagination';
import type {
  StockTransferHeader,
  StockTransferStatus,
} from '../../domain/transfer/stock-transfer';
import {
  STOCK_TRANSFER_REPOSITORY,
  type StockTransferQueryPort,
} from './ports/stock-transfer.repository.port';

@Injectable()
export class ListTransfersUseCase {
  constructor(
    @Inject(STOCK_TRANSFER_REPOSITORY)
    private readonly transfers: StockTransferQueryPort,
  ) {}

  async execute(input: {
    page?: number;
    pageSize?: number;
    search?: string;
    status?: StockTransferStatus;
    fromWarehouseId?: string;
    toWarehouseId?: string;
    productId?: string;
    sort?: string;
  }): Promise<PagedResult<StockTransferHeader>> {
    const { page, pageSize } = normalizePageQuery(input.page, input.pageSize);
    const { items, total } = await this.transfers.list({
      page,
      pageSize,
      search: input.search?.trim() || undefined,
      status: input.status,
      fromWarehouseId: input.fromWarehouseId?.trim() || undefined,
      toWarehouseId: input.toWarehouseId?.trim() || undefined,
      productId: input.productId?.trim() || undefined,
      sort: input.sort,
    });
    return {
      data: items,
      meta: buildPageMeta(page, pageSize, total),
    };
  }
}
