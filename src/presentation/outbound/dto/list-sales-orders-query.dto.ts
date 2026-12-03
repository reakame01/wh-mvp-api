import { IsIn, IsOptional, IsString } from 'class-validator';
import { SALES_ORDER_STATUSES } from '../../../domain/outbound/sales-order';
import type { SalesOrderStatus } from '../../../domain/outbound/sales-order';
import { ListQueryDto } from '../../common/dto/list-query.dto';

export class ListSalesOrdersQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(SALES_ORDER_STATUSES)
  status?: SalesOrderStatus;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;
}
