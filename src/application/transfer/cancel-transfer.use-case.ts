import { Inject, Injectable } from '@nestjs/common';
import type { AuditActor } from '../audit/audit-entry';
import { nextStatusOnCancel } from '../../domain/transfer/stock-transfer';
import type { StockTransfer } from '../../domain/transfer/stock-transfer';
import {
  TransferInvalidTransitionError,
  TransferNotFoundError,
} from '../../domain/transfer/transfer.errors';
import {
  STOCK_TRANSFER_REPOSITORY,
  type StockTransferTransitionPort,
} from './ports/stock-transfer.repository.port';

@Injectable()
export class CancelTransferUseCase {
  constructor(
    @Inject(STOCK_TRANSFER_REPOSITORY)
    private readonly transfers: StockTransferTransitionPort,
  ) {}

  async execute(id: string, actor: AuditActor): Promise<StockTransfer> {
    const current = await this.transfers.findById(id);
    if (!current) {
      throw new TransferNotFoundError();
    }
    nextStatusOnCancel(current.status);
    const updated = await this.transfers.cancelIfDraft(id, actor);
    if (!updated) {
      throw new TransferInvalidTransitionError();
    }
    return updated;
  }
}
