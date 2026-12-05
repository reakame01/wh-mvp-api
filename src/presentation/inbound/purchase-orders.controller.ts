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
import { CancelPurchaseOrderUseCase } from '../../application/inbound/cancel-purchase-order.use-case';
import { CreatePurchaseOrderUseCase } from '../../application/inbound/create-purchase-order.use-case';
import { GetPurchaseOrderUseCase } from '../../application/inbound/get-purchase-order.use-case';
import { ListPurchaseOrdersUseCase } from '../../application/inbound/list-purchase-orders.use-case';
import { SubmitPurchaseOrderUseCase } from '../../application/inbound/submit-purchase-order.use-case';
import { toAuditActor } from '../common/to-audit-actor';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { RequestUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';
import { ListPurchaseOrdersQueryDto } from './dto/list-purchase-orders-query.dto';

@Controller('purchase-orders')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class PurchaseOrdersController {
  constructor(
    private readonly createPurchaseOrder: CreatePurchaseOrderUseCase,
    private readonly submitPurchaseOrder: SubmitPurchaseOrderUseCase,
    private readonly cancelPurchaseOrder: CancelPurchaseOrderUseCase,
    private readonly listPurchaseOrders: ListPurchaseOrdersUseCase,
    private readonly getPurchaseOrder: GetPurchaseOrderUseCase,
  ) {}

  @Post()
  @RequirePermissions('inbound:write')
  async create(
    @Body() dto: CreatePurchaseOrderDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.createPurchaseOrder.execute({
      supplierId: dto.supplierId,
      expectedAt: dto.expectedAt,
      lines: dto.lines,
      actor: toAuditActor(user),
      idempotencyKey: idempotencyKey ?? '',
    });
    res.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Post(':id/submit')
  @RequirePermissions('inbound:write')
  submit(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.submitPurchaseOrder.execute(id, toAuditActor(user));
  }

  @Post(':id/cancel')
  @RequirePermissions('inbound:write')
  cancel(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.cancelPurchaseOrder.execute(id, toAuditActor(user));
  }

  @Get()
  @RequirePermissions('inbound:read')
  list(@Query() query: ListPurchaseOrdersQueryDto) {
    return this.listPurchaseOrders.execute(query);
  }

  @Get(':id')
  @RequirePermissions('inbound:read')
  get(@Param('id') id: string) {
    return this.getPurchaseOrder.execute(id);
  }
}
