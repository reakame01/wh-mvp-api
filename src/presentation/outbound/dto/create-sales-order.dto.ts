import { Type } from 'class-transformer';
import {
  IsArray,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreateSalesOrderLineDto {
  @IsString()
  @MinLength(1)
  productId!: string;

  /** Decimal string — never a JSON number. */
  @IsString()
  @MinLength(1)
  orderedQty!: string;
}

export class CreateSalesOrderDto {
  @IsString()
  @MinLength(1)
  customerId!: string;

  @IsString()
  @MinLength(1)
  warehouseId!: string;

  @IsOptional()
  @IsString()
  requestedShipAt?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderLineDto)
  lines!: CreateSalesOrderLineDto[];
}
