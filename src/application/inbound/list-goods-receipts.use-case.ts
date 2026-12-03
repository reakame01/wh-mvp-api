import { Inject, Injectable } from '@nestjs/common';
import {
  buildPageMeta,
  normalizePageQuery,
  type PagedResult,
} from '../../domain/master-data/pagination';
import {
  GOODS_RECEIPT_REPOSITORY,
  type GoodsReceiptHeader,
  type GoodsReceiptQueryPort,
} from './ports/goods-receipt.repository.port';

@Injectable()
export class ListGoodsReceiptsUseCase {
  constructor(
    @Inject(GOODS_RECEIPT_REPOSITORY)
    private readonly receipts: GoodsReceiptQueryPort,
  ) {}

  async execute(input: {
    page?: number;
    pageSize?: number;
    search?: string;
    purchaseOrderId?: string;
    sort?: string;
  }): Promise<PagedResult<GoodsReceiptHeader>> {
    const { page, pageSize } = normalizePageQuery(input.page, input.pageSize);
    const { items, total } = await this.receipts.list({
      page,
      pageSize,
      search: input.search?.trim() || undefined,
      purchaseOrderId: input.purchaseOrderId?.trim() || undefined,
      sort: input.sort,
    });
    return {
      data: items,
      meta: buildPageMeta(page, pageSize, total),
    };
  }
}
