import { Module } from '@nestjs/common';
import { CancelPurchaseOrderUseCase } from '../../application/inbound/cancel-purchase-order.use-case';
import { CreatePurchaseOrderUseCase } from '../../application/inbound/create-purchase-order.use-case';
import { GetGoodsReceiptUseCase } from '../../application/inbound/get-goods-receipt.use-case';
import { GetPurchaseOrderUseCase } from '../../application/inbound/get-purchase-order.use-case';
import { ListGoodsReceiptsUseCase } from '../../application/inbound/list-goods-receipts.use-case';
import { ListPurchaseOrdersUseCase } from '../../application/inbound/list-purchase-orders.use-case';
import { GOODS_RECEIPT_REPOSITORY } from '../../application/inbound/ports/goods-receipt.repository.port';
import { PURCHASE_ORDER_REPOSITORY } from '../../application/inbound/ports/purchase-order.repository.port';
import { RecordGoodsReceiptUseCase } from '../../application/inbound/record-goods-receipt.use-case';
import { SubmitPurchaseOrderUseCase } from '../../application/inbound/submit-purchase-order.use-case';
import { PrismaGoodsReceiptRepository } from '../../infrastructure/inbound/prisma-goods-receipt.repository';
import { PrismaPurchaseOrderRepository } from '../../infrastructure/inbound/prisma-purchase-order.repository';
import { AuthModule } from '../auth/auth.module';
import { GoodsReceiptsController } from './goods-receipts.controller';
import { PurchaseOrdersController } from './purchase-orders.controller';

@Module({
  imports: [AuthModule],
  controllers: [PurchaseOrdersController, GoodsReceiptsController],
  providers: [
    CreatePurchaseOrderUseCase,
    SubmitPurchaseOrderUseCase,
    CancelPurchaseOrderUseCase,
    GetPurchaseOrderUseCase,
    ListPurchaseOrdersUseCase,
    RecordGoodsReceiptUseCase,
    ListGoodsReceiptsUseCase,
    GetGoodsReceiptUseCase,
    {
      provide: PURCHASE_ORDER_REPOSITORY,
      useClass: PrismaPurchaseOrderRepository,
    },
    {
      provide: GOODS_RECEIPT_REPOSITORY,
      useClass: PrismaGoodsReceiptRepository,
    },
  ],
})
export class InboundModule {}
