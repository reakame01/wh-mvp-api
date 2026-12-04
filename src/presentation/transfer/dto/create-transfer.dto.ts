import { Type } from 'class-transformer';
import {
  IsArray,
  IsOptional,
  IsString,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class CreateTransferLineDto {
  @IsString()
  @MinLength(1)
  productId!: string;

  @IsString()
  @MinLength(1)
  fromLocationId!: string;

  @IsString()
  @MinLength(1)
  toLocationId!: string;

  /** Decimal string — never a JSON number. */
  @IsString()
  @MinLength(1)
  quantity!: string;
}

export class CreateTransferDto {
  @IsString()
  @MinLength(1)
  fromWarehouseId!: string;

  @IsString()
  @MinLength(1)
  toWarehouseId!: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateTransferLineDto)
  lines!: CreateTransferLineDto[];
}
