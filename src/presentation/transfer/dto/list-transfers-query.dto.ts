import { IsIn, IsOptional, IsString } from 'class-validator';
import { STOCK_TRANSFER_STATUSES } from '../../../domain/transfer/stock-transfer';
import type { StockTransferStatus } from '../../../domain/transfer/stock-transfer';
import { ListQueryDto } from '../../common/dto/list-query.dto';

export class ListTransfersQueryDto extends ListQueryDto {
  @IsOptional()
  @IsIn(STOCK_TRANSFER_STATUSES)
  status?: StockTransferStatus;

  @IsOptional()
  @IsString()
  fromWarehouseId?: string;

  @IsOptional()
  @IsString()
  toWarehouseId?: string;

  @IsOptional()
  @IsString()
  productId?: string;
}
