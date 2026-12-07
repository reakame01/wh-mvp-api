import { IsOptional, IsString } from 'class-validator';

export class ReverseAdjustmentDto {
  /** Required by the use case so a missing note is STOCK_INVALID_INPUT. */
  @IsOptional()
  @IsString()
  note?: string;
}
