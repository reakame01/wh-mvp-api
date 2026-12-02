import { Module } from '@nestjs/common';
import { CancelPurchaseOrderUseCase } from '../../application/inbound/cancel-purchase-order.use-case';
import { CreatePurchaseOrderUseCase } from '../../application/inbound/create-purchase-order.use-case';
import { GetPurchaseOrderUseCase } from '../../application/inbound/get-purchase-order.use-case';
import { ListPurchaseOrdersUseCase } from '../../application/inbound/list-purchase-orders.use-case';
import { PURCHASE_ORDER_REPOSITORY } from '../../application/inbound/ports/purchase-order.repository.port';
import { SubmitPurchaseOrderUseCase } from '../../application/inbound/submit-purchase-order.use-case';
import { PrismaPurchaseOrderRepository } from '../../infrastructure/inbound/prisma-purchase-order.repository';
import { AuthModule } from '../auth/auth.module';
import { PurchaseOrdersController } from './purchase-orders.controller';

@Module({
  imports: [AuthModule],
  controllers: [PurchaseOrdersController],
  providers: [
    CreatePurchaseOrderUseCase,
    SubmitPurchaseOrderUseCase,
    CancelPurchaseOrderUseCase,
    GetPurchaseOrderUseCase,
    ListPurchaseOrdersUseCase,
    {
      provide: PURCHASE_ORDER_REPOSITORY,
      useClass: PrismaPurchaseOrderRepository,
    },
  ],
})
export class InboundModule {}
