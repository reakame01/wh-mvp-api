import { Module } from '@nestjs/common';
import { GetStockBalanceUseCase } from '../../application/stock/get-stock-balance.use-case';
import { GetStockMovementUseCase } from '../../application/stock/get-stock-movement.use-case';
import { ListStockBalancesUseCase } from '../../application/stock/list-stock-balances.use-case';
import { ListStockMovementsUseCase } from '../../application/stock/list-stock-movements.use-case';
import { STOCK_LEDGER_REPOSITORY } from '../../application/stock/ports/stock-ledger.repository.port';
import { STOCK_MOVEMENT_READER } from '../../application/stock/ports/stock-movement-reader.port';
import { STOCK_REVERSAL_REPOSITORY } from '../../application/stock/ports/stock-reversal.repository.port';
import { RecordAdjustmentUseCase } from '../../application/stock/record-adjustment.use-case';
import { ReverseAdjustmentUseCase } from '../../application/stock/reverse-adjustment.use-case';
import { PrismaStockLedgerRepository } from '../../infrastructure/stock/prisma-stock-ledger.repository';
import { AuthModule } from '../auth/auth.module';
import { StockController } from './stock.controller';

@Module({
  imports: [AuthModule],
  controllers: [StockController],
  providers: [
    RecordAdjustmentUseCase,
    ReverseAdjustmentUseCase,
    ListStockBalancesUseCase,
    GetStockBalanceUseCase,
    GetStockMovementUseCase,
    ListStockMovementsUseCase,
    { provide: STOCK_LEDGER_REPOSITORY, useClass: PrismaStockLedgerRepository },
    {
      provide: STOCK_REVERSAL_REPOSITORY,
      useExisting: STOCK_LEDGER_REPOSITORY,
    },
    {
      provide: STOCK_MOVEMENT_READER,
      useExisting: STOCK_LEDGER_REPOSITORY,
    },
  ],
})
export class StockModule {}
