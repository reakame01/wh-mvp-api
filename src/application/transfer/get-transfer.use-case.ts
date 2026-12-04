import { Inject, Injectable } from '@nestjs/common';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import { TransferNotFoundError } from '../../domain/transfer/transfer.errors';
import {
  STOCK_TRANSFER_REPOSITORY,
  type StockTransferQueryPort,
} from './ports/stock-transfer.repository.port';

@Injectable()
export class GetTransferUseCase {
  constructor(
    @Inject(STOCK_TRANSFER_REPOSITORY)
    private readonly transfers: StockTransferQueryPort,
  ) {}

  async execute(id: string): Promise<StockTransfer> {
    const current = await this.transfers.findById(id);
    if (!current) {
      throw new TransferNotFoundError();
    }
    return current;
  }
}
