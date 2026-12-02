import { IsIn, IsOptional, IsString } from 'class-validator';
import { PURCHASE_ORDER_STATUSES } from '../../../domain/inbound/purchase-order';
import type { PurchaseOrderStatus } from '../../../domain/inbound/purchase-order';
import { ListQueryDto } from '../../common/dto/list-query.dto';

export class ListPurchaseOrdersQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(PURCHASE_ORDER_STATUSES)
  status?: PurchaseOrderStatus;

  @IsOptional()
  @IsString()
  supplierId?: string;
}
