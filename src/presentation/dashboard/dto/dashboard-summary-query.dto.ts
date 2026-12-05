import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class DashboardSummaryQueryDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  warehouseId?: string;
}
