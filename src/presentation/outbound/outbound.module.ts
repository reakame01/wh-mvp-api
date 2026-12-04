import { Module } from '@nestjs/common';
import { AllocateSalesOrderUseCase } from '../../application/outbound/allocate-sales-order.use-case';
import { CancelSalesOrderUseCase } from '../../application/outbound/cancel-sales-order.use-case';
import { ConfirmSalesOrderUseCase } from '../../application/outbound/confirm-sales-order.use-case';
import { CreateSalesOrderUseCase } from '../../application/outbound/create-sales-order.use-case';
import { GetPickListUseCase } from '../../application/outbound/get-pick-list.use-case';
import { GetSalesOrderUseCase } from '../../application/outbound/get-sales-order.use-case';
import { ListSalesOrdersUseCase } from '../../application/outbound/list-sales-orders.use-case';
import { PickSalesOrderUseCase } from '../../application/outbound/pick-sales-order.use-case';
import { ShipSalesOrderUseCase } from '../../application/outbound/ship-sales-order.use-case';
import { SALES_ORDER_REPOSITORY } from '../../application/outbound/ports/sales-order.repository.port';
import { PrismaSalesOrderRepository } from '../../infrastructure/outbound/prisma-sales-order.repository';
import { AuthModule } from '../auth/auth.module';
import { SalesOrdersController } from './sales-orders.controller';

@Module({
  imports: [AuthModule],
  controllers: [SalesOrdersController],
  providers: [
    CreateSalesOrderUseCase,
    ConfirmSalesOrderUseCase,
    AllocateSalesOrderUseCase,
    PickSalesOrderUseCase,
    ShipSalesOrderUseCase,
    CancelSalesOrderUseCase,
    GetSalesOrderUseCase,
    GetPickListUseCase,
    ListSalesOrdersUseCase,
    {
      provide: SALES_ORDER_REPOSITORY,
      useClass: PrismaSalesOrderRepository,
    },
  ],
})
export class OutboundModule {}
