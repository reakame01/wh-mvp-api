import { Type } from 'class-transformer';
import {
  IsArray,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreatePurchaseOrderLineDto {
  @IsString()
  @MinLength(1)
  productId!: string;

  /** Decimal string — never a JSON number. */
  @IsString()
  @MinLength(1)
  orderedQty!: string;
}

export class CreatePurchaseOrderDto {
  @IsString()
  @MinLength(1)
  supplierId!: string;

  @IsOptional()
  @IsString()
  expectedAt?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseOrderLineDto)
  lines!: CreatePurchaseOrderLineDto[];
}
