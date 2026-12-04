import { Module } from '@nestjs/common';
import { CancelTransferUseCase } from '../../application/transfer/cancel-transfer.use-case';
import { CreateTransferUseCase } from '../../application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../../application/transfer/dispatch-transfer.use-case';
import { GetTransferUseCase } from '../../application/transfer/get-transfer.use-case';
import { ListTransfersUseCase } from '../../application/transfer/list-transfers.use-case';
import { ReceiveTransferUseCase } from '../../application/transfer/receive-transfer.use-case';
import { STOCK_TRANSFER_REPOSITORY } from '../../application/transfer/ports/stock-transfer.repository.port';
import { PrismaStockTransferRepository } from '../../infrastructure/transfer/prisma-stock-transfer.repository';
import { AuthModule } from '../auth/auth.module';
import { TransfersController } from './transfers.controller';

@Module({
  imports: [AuthModule],
  controllers: [TransfersController],
  providers: [
    CreateTransferUseCase,
    CancelTransferUseCase,
    DispatchTransferUseCase,
    ReceiveTransferUseCase,
    GetTransferUseCase,
    ListTransfersUseCase,
    {
      provide: STOCK_TRANSFER_REPOSITORY,
      useClass: PrismaStockTransferRepository,
    },
  ],
})
export class TransferModule {}
