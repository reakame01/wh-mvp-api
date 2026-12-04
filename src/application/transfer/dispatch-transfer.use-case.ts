import { Inject, Injectable } from '@nestjs/common';
import { nextStatusOnDispatch } from '../../domain/transfer/stock-transfer';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import {
  LocationInactiveError,
  ProductInactiveError,
  TransferInsufficientStockError,
  TransferInvalidTransitionError,
  TransferNotFoundError,
} from '../../domain/transfer/transfer.errors';
import {
  STOCK_TRANSFER_REPOSITORY,
  type StockTransferFulfilmentPort,
} from './ports/stock-transfer.repository.port';

@Injectable()
export class DispatchTransferUseCase {
  constructor(
    @Inject(STOCK_TRANSFER_REPOSITORY)
    private readonly transfers: StockTransferFulfilmentPort,
  ) {}

  async execute(id: string, userId: string): Promise<StockTransfer> {
    const current = await this.transfers.findById(id);
    if (!current) {
      throw new TransferNotFoundError();
    }
    nextStatusOnDispatch(current.status);
    const result = await this.transfers.dispatchIfDraft(id, userId);
    if (!result) {
      throw new TransferInvalidTransitionError();
    }
    if (!result.ok) {
      if (result.reason === 'product_inactive') {
        throw new ProductInactiveError();
      }
      if (result.reason === 'location_inactive') {
        throw new LocationInactiveError();
      }
      throw new TransferInsufficientStockError();
    }
    return result.transfer;
  }
}
