import { Type } from 'class-transformer';
import {
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  AUDIT_ACTIONS,
  AUDIT_ENTITY_TYPES,
} from '../../../domain/audit/audit-action';
import { REQUEST_ID_PATTERN } from '../../../infrastructure/observability/request-id';

/**
 * Does not extend ListQueryDto: `search` and `isActive` are not audit filters,
 * so forbidNonWhitelisted rejects them.
 */
export class ListAuditLogsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @IsString()
  sort?: string;

  @IsOptional()
  @IsIn(AUDIT_ENTITY_TYPES)
  entityType?: (typeof AUDIT_ENTITY_TYPES)[number];

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  entityId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  actorUserId?: string;

  @IsOptional()
  @IsIn(AUDIT_ACTIONS)
  action?: (typeof AUDIT_ACTIONS)[number];

  @IsOptional()
  @Matches(REQUEST_ID_PATTERN)
  requestId?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}
