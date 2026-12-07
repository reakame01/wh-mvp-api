import { Type } from 'class-transformer';
import { IsDate, IsIn, IsOptional, IsString } from 'class-validator';
import {
  ADJUSTMENT_REASON_CODES,
  type AdjustmentReasonCode,
} from '../../../domain/stock/adjustment-reason';
import type { StockMovementType } from '../../../domain/stock/stock-movement';
import { ListQueryDto } from '../../common/dto/list-query.dto';

const STOCK_MOVEMENT_TYPES: StockMovementType[] = [
  'ADJUSTMENT',
  'RECEIPT',
  'ISSUE',
  'TRANSFER_OUT',
  'TRANSFER_IN',
];

export class ListStockMovementsQueryDto extends ListQueryDto {
  @IsOptional()
  @IsString()
  productId?: string;

  @IsOptional()
  @IsString()
  locationId?: string;

  @IsOptional()
  @IsString()
  warehouseId?: string;

  @IsOptional()
  @IsIn(STOCK_MOVEMENT_TYPES)
  type?: StockMovementType;

  @IsOptional()
  @IsIn([...ADJUSTMENT_REASON_CODES])
  reasonCode?: AdjustmentReasonCode;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  createdFrom?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  createdTo?: Date;
}
