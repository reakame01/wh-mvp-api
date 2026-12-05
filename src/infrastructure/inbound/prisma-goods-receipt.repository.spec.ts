import { Role } from '../../domain/auth/role';
import { Prisma } from '@prisma/client';
import { InboundConcurrencyConflictError } from '../../domain/inbound/inbound.errors';
import type { PrismaService } from '../prisma/prisma.service';
import { PrismaGoodsReceiptRepository } from './prisma-goods-receipt.repository';

describe('PrismaGoodsReceiptRepository', () => {
  it('reports a concurrency conflict when the receipt number keeps colliding', async () => {
    const collision = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      { code: 'P2002', clientVersion: 'test', meta: { target: ['number'] } },
    );
    const transaction = jest.fn().mockRejectedValue(collision);
    const repository = new PrismaGoodsReceiptRepository({
      $transaction: transaction,
    } as unknown as PrismaService);

    await expect(
      repository.record({
        purchaseOrderId: 'po1',
        actor: { userId: 'u1', role: Role.Staff },
        idempotencyKey: 'key-1',
        lines: [
          {
            purchaseOrderLineId: 'line1',
            locationId: 'loc1',
            quantityReceived: '1.0000',
          },
        ],
      }),
    ).rejects.toBeInstanceOf(InboundConcurrencyConflictError);
    expect(transaction).toHaveBeenCalledTimes(3);
  });
});
