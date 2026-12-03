import { IsOptional, IsString } from 'class-validator';
import { ListQueryDto } from '../../common/dto/list-query.dto';

export class ListGoodsReceiptsQueryDto extends ListQueryDto {
  @IsOptional()
  @IsString()
  purchaseOrderId?: string;
}
