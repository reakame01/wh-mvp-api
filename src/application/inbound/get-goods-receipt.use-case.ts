import { Inject, Injectable } from '@nestjs/common';
import { GoodsReceiptNotFoundError } from '../../domain/inbound/inbound.errors';
import type { GoodsReceipt } from './ports/goods-receipt.repository.port';
import {
  GOODS_RECEIPT_REPOSITORY,
  type GoodsReceiptQueryPort,
} from './ports/goods-receipt.repository.port';

@Injectable()
export class GetGoodsReceiptUseCase {
  constructor(
    @Inject(GOODS_RECEIPT_REPOSITORY)
    private readonly receipts: GoodsReceiptQueryPort,
  ) {}

  async execute(id: string): Promise<GoodsReceipt> {
    const receipt = await this.receipts.findById(id);
    if (!receipt) {
      throw new GoodsReceiptNotFoundError();
    }
    return receipt;
  }
}
