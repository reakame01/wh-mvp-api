import { Type } from 'class-transformer';
import { IsArray, IsString, MinLength, ValidateNested } from 'class-validator';

export class CreateGoodsReceiptLineDto {
  @IsString()
  @MinLength(1)
  purchaseOrderLineId!: string;

  @IsString()
  @MinLength(1)
  locationId!: string;

  /** Decimal string — never a JSON number. */
  @IsString()
  @MinLength(1)
  quantityReceived!: string;
}

export class CreateGoodsReceiptDto {
  @IsString()
  @MinLength(1)
  purchaseOrderId!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateGoodsReceiptLineDto)
  lines!: CreateGoodsReceiptLineDto[];
}
