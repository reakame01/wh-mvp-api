import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { GetGoodsReceiptUseCase } from '../../application/inbound/get-goods-receipt.use-case';
import { ListGoodsReceiptsUseCase } from '../../application/inbound/list-goods-receipts.use-case';
import { RecordGoodsReceiptUseCase } from '../../application/inbound/record-goods-receipt.use-case';
import { toAuditActor } from '../common/to-audit-actor';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { RequestUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { CreateGoodsReceiptDto } from './dto/create-goods-receipt.dto';
import { ListGoodsReceiptsQueryDto } from './dto/list-goods-receipts-query.dto';

@Controller('goods-receipts')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class GoodsReceiptsController {
  constructor(
    private readonly recordGoodsReceipt: RecordGoodsReceiptUseCase,
    private readonly listGoodsReceipts: ListGoodsReceiptsUseCase,
    private readonly getGoodsReceipt: GetGoodsReceiptUseCase,
  ) {}

  @Post()
  @RequirePermissions('inbound:write')
  async create(
    @Body() dto: CreateGoodsReceiptDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.recordGoodsReceipt.execute({
      purchaseOrderId: dto.purchaseOrderId,
      lines: dto.lines,
      actor: toAuditActor(user),
      idempotencyKey: idempotencyKey ?? '',
    });
    res.status(result.replayed ? 200 : 201);
    return result.receipt;
  }

  @Get()
  @RequirePermissions('inbound:read')
  list(@Query() query: ListGoodsReceiptsQueryDto) {
    return this.listGoodsReceipts.execute(query);
  }

  @Get(':id')
  @RequirePermissions('inbound:read')
  get(@Param('id') id: string) {
    return this.getGoodsReceipt.execute(id);
  }
}
