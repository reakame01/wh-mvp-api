import { Inject, Injectable } from '@nestjs/common';
import {
  InboundInvalidTransitionError,
  PurchaseOrderNotFoundError,
} from '../../domain/inbound/inbound.errors';
import type { AuditActor } from '../audit/audit-entry';
import {
  nextStatusOnSubmit,
  type PurchaseOrder,
} from '../../domain/inbound/purchase-order';
import {
  PURCHASE_ORDER_REPOSITORY,
  type PurchaseOrderTransitionPort,
} from './ports/purchase-order.repository.port';

@Injectable()
export class SubmitPurchaseOrderUseCase {
  constructor(
    @Inject(PURCHASE_ORDER_REPOSITORY)
    private readonly orders: PurchaseOrderTransitionPort,
  ) {}

  async execute(id: string, actor: AuditActor): Promise<PurchaseOrder> {
    const current = await this.orders.findById(id);
    if (!current) {
      throw new PurchaseOrderNotFoundError();
    }
    nextStatusOnSubmit(current.status);
    const updated = await this.orders.submitIfDraft(id, actor);
    if (!updated) {
      throw new InboundInvalidTransitionError();
    }
    return updated;
  }
}
