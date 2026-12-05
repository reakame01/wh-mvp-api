import { Inject, Injectable } from '@nestjs/common';
import type { AuditActor } from '../audit/audit-entry';
import { nextStatusOnReceive } from '../../domain/transfer/stock-transfer';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import {
  TransferInvalidTransitionError,
  TransferNotFoundError,
} from '../../domain/transfer/transfer.errors';
import {
  STOCK_TRANSFER_REPOSITORY,
  type StockTransferFulfilmentPort,
} from './ports/stock-transfer.repository.port';

@Injectable()
export class ReceiveTransferUseCase {
  constructor(
    @Inject(STOCK_TRANSFER_REPOSITORY)
    private readonly transfers: StockTransferFulfilmentPort,
  ) {}

  async execute(id: string, actor: AuditActor): Promise<StockTransfer> {
    const current = await this.transfers.findById(id);
    if (!current) {
      throw new TransferNotFoundError();
    }
    nextStatusOnReceive(current.status);
    const received = await this.transfers.receiveIfInTransit(id, actor);
    if (!received) {
      throw new TransferInvalidTransitionError();
    }
    return received;
  }
}
