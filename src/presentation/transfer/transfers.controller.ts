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
import { CancelTransferUseCase } from '../../application/transfer/cancel-transfer.use-case';
import { CreateTransferUseCase } from '../../application/transfer/create-transfer.use-case';
import { DispatchTransferUseCase } from '../../application/transfer/dispatch-transfer.use-case';
import { GetTransferUseCase } from '../../application/transfer/get-transfer.use-case';
import { ListTransfersUseCase } from '../../application/transfer/list-transfers.use-case';
import { ReceiveTransferUseCase } from '../../application/transfer/receive-transfer.use-case';
import { toAuditActor } from '../common/to-audit-actor';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { RequestUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionsGuard } from '../auth/guards/permissions.guard';
import { CreateTransferDto } from './dto/create-transfer.dto';
import { ListTransfersQueryDto } from './dto/list-transfers-query.dto';

@Controller('transfers')
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class TransfersController {
  constructor(
    private readonly createTransfer: CreateTransferUseCase,
    private readonly cancelTransfer: CancelTransferUseCase,
    private readonly dispatchTransfer: DispatchTransferUseCase,
    private readonly receiveTransfer: ReceiveTransferUseCase,
    private readonly listTransfers: ListTransfersUseCase,
    private readonly getTransfer: GetTransferUseCase,
  ) {}

  @Post()
  @RequirePermissions('transfer:write')
  async create(
    @Body() dto: CreateTransferDto,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @CurrentUser() user: RequestUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.createTransfer.execute({
      fromWarehouseId: dto.fromWarehouseId,
      toWarehouseId: dto.toWarehouseId,
      note: dto.note,
      lines: dto.lines,
      actor: toAuditActor(user),
      idempotencyKey: idempotencyKey ?? '',
    });
    res.status(result.replayed ? 200 : 201);
    return result.transfer;
  }

  @Post(':id/cancel')
  @RequirePermissions('transfer:write')
  cancel(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.cancelTransfer.execute(id, toAuditActor(user));
  }

  @Post(':id/dispatch')
  @RequirePermissions('transfer:fulfil')
  dispatch(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.dispatchTransfer.execute(id, toAuditActor(user));
  }

  @Post(':id/receive')
  @RequirePermissions('transfer:fulfil')
  receive(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.receiveTransfer.execute(id, toAuditActor(user));
  }

  @Get()
  @RequirePermissions('transfer:read')
  list(@Query() query: ListTransfersQueryDto) {
    return this.listTransfers.execute(query);
  }

  @Get(':id')
  @RequirePermissions('transfer:read')
  get(@Param('id') id: string) {
    return this.getTransfer.execute(id);
  }
}
