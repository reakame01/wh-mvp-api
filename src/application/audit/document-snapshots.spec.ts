import { findSecretKeys } from '../../domain/audit/audit-secret-keys';
import {
  adjustmentSnapshot,
  goodsReceiptSnapshot,
  purchaseOrderCancelledSnapshot,
  purchaseOrderCreatedSnapshot,
  purchaseOrderStatusMetadata,
  purchaseOrderSubmittedSnapshot,
  salesOrderAllocatedSnapshot,
  salesOrderCancelledSnapshot,
  salesOrderConfirmedSnapshot,
  salesOrderCreatedSnapshot,
  salesOrderPickedSnapshot,
  salesOrderShippedSnapshot,
  stockTransferCancelledSnapshot,
  stockTransferCreatedSnapshot,
  stockTransferDispatchedSnapshot,
  stockTransferReceivedSnapshot,
  type AuditSnapshot,
} from './document-snapshots';

const AT = new Date('2026-12-06T03:15:00.000Z');

function expectNoSecrets(snapshot: AuditSnapshot): void {
  expect(findSecretKeys(snapshot.before)).toEqual([]);
  expect(findSecretKeys(snapshot.after)).toEqual([]);
}

describe('document audit snapshots', () => {
  const snapshots: AuditSnapshot[] = [];

  it('records an adjustment with a null before and the movement fields after', () => {
    const snapshot = adjustmentSnapshot({
      productId: 'p1',
      locationId: 'l1',
      type: 'ADJUSTMENT',
      quantityDelta: '-3.0000',
      reasonCode: 'DAMAGE',
      note: null,
    });
    expect(snapshot).toEqual({
      before: null,
      after: {
        productId: 'p1',
        locationId: 'l1',
        type: 'ADJUSTMENT',
        quantityDelta: '-3.0000',
        reasonCode: 'DAMAGE',
        note: null,
      },
    });
    snapshots.push(snapshot);
  });

  it('records the counted quantity on a count adjustment', () => {
    const snapshot = adjustmentSnapshot({
      productId: 'p1',
      locationId: 'l1',
      type: 'ADJUSTMENT',
      quantityDelta: '-3.0000',
      countedQuantity: '7.0000',
      reasonCode: 'MISCOUNT',
      note: 'Aisle B recount',
    });
    expect(snapshot.before).toBeNull();
    expect(snapshot.after).toEqual({
      productId: 'p1',
      locationId: 'l1',
      type: 'ADJUSTMENT',
      quantityDelta: '-3.0000',
      countedQuantity: '7.0000',
      reasonCode: 'MISCOUNT',
      note: 'Aisle B recount',
    });
    expectNoSecrets(snapshot);
  });

  it('records the reversed movement on a reversal and omits it otherwise', () => {
    const snapshot = adjustmentSnapshot({
      productId: 'p1',
      locationId: 'l1',
      type: 'ADJUSTMENT',
      quantityDelta: '-5.0000',
      reasonCode: 'FOUND',
      note: 'Wrong bin',
      reversesMovementId: 'm-original',
    });
    expect(snapshot.before).toBeNull();
    expect(snapshot.after).toEqual({
      productId: 'p1',
      locationId: 'l1',
      type: 'ADJUSTMENT',
      quantityDelta: '-5.0000',
      reasonCode: 'FOUND',
      note: 'Wrong bin',
      reversesMovementId: 'm-original',
    });
    expectNoSecrets(snapshot);

    const plain = adjustmentSnapshot({
      productId: 'p1',
      locationId: 'l1',
      type: 'ADJUSTMENT',
      quantityDelta: '1.0000',
      reasonCode: 'FOUND',
      note: null,
      reversesMovementId: null,
    });
    expect(plain.after).not.toHaveProperty('reversesMovementId');
  });

  it('records a created purchase order as header fields plus a line count', () => {
    const snapshot = purchaseOrderCreatedSnapshot({
      number: 'PO-000001',
      supplierId: 's1',
      status: 'DRAFT',
      expectedAt: AT,
      lineCount: 2,
    });
    expect(snapshot.after).toEqual({
      number: 'PO-000001',
      supplierId: 's1',
      status: 'DRAFT',
      expectedAt: '2026-12-06T03:15:00.000Z',
      lineCount: 2,
    });
    expect(
      purchaseOrderCreatedSnapshot({
        number: 'PO-000001',
        supplierId: 's1',
        status: 'DRAFT',
        expectedAt: null,
        lineCount: 1,
      }).after,
    ).toMatchObject({ expectedAt: null });
    snapshots.push(snapshot);
  });

  it('records purchase order submit and cancel as a status change', () => {
    expect(purchaseOrderSubmittedSnapshot()).toEqual({
      before: { status: 'DRAFT' },
      after: { status: 'ORDERED' },
    });
    expect(purchaseOrderCancelledSnapshot('ORDERED')).toEqual({
      before: { status: 'ORDERED' },
      after: { status: 'CANCELLED' },
    });
    snapshots.push(
      purchaseOrderSubmittedSnapshot(),
      purchaseOrderCancelledSnapshot('DRAFT'),
    );
  });

  it('records a goods receipt by purchase order and received lines', () => {
    const snapshot = goodsReceiptSnapshot({
      purchaseOrderId: 'po1',
      lines: [
        { productId: 'p1', locationId: 'l1', quantity: '2.0000' },
        { productId: 'p2', locationId: 'l1', quantity: '1.5000' },
      ],
    });
    expect(snapshot).toEqual({
      before: null,
      after: {
        purchaseOrderId: 'po1',
        lines: [
          { productId: 'p1', locationId: 'l1', quantity: '2.0000' },
          { productId: 'p2', locationId: 'l1', quantity: '1.5000' },
        ],
      },
    });
    expect(purchaseOrderStatusMetadata('ORDERED', 'RECEIVED')).toEqual({
      before: 'ORDERED',
      after: 'RECEIVED',
    });
    snapshots.push(snapshot);
  });

  it('records a created sales order and each later status', () => {
    const created = salesOrderCreatedSnapshot({
      number: 'SO-000001',
      customerId: 'c1',
      warehouseId: 'w1',
      status: 'DRAFT',
      requestedShipAt: null,
      lineCount: 1,
    });
    expect(created.before).toBeNull();
    expect(created.after).toMatchObject({
      number: 'SO-000001',
      requestedShipAt: null,
      lineCount: 1,
    });
    expect(salesOrderConfirmedSnapshot().after).toEqual({
      status: 'CONFIRMED',
    });
    expect(salesOrderAllocatedSnapshot().before).toEqual({
      status: 'CONFIRMED',
    });
    expect(salesOrderPickedSnapshot()).toEqual({
      before: { status: 'ALLOCATED' },
      after: { status: 'PICKED' },
    });
    expect(salesOrderShippedSnapshot()).toEqual({
      before: { status: 'PICKED' },
      after: { status: 'SHIPPED' },
    });
    expect(salesOrderCancelledSnapshot('ALLOCATED').before).toEqual({
      status: 'ALLOCATED',
    });
    snapshots.push(
      created,
      salesOrderConfirmedSnapshot(),
      salesOrderAllocatedSnapshot(),
      salesOrderPickedSnapshot(),
      salesOrderShippedSnapshot(),
      salesOrderCancelledSnapshot('DRAFT'),
    );
  });

  it('records a transfer header and the fields each step sets', () => {
    const created = stockTransferCreatedSnapshot({
      number: 'TR-000001',
      fromWarehouseId: 'w1',
      toWarehouseId: 'w2',
      status: 'DRAFT',
      note: 'move',
      lineCount: 1,
    });
    expect(created.after).toEqual({
      number: 'TR-000001',
      fromWarehouseId: 'w1',
      toWarehouseId: 'w2',
      status: 'DRAFT',
      note: 'move',
      lineCount: 1,
    });
    expect(
      stockTransferDispatchedSnapshot({
        dispatchedByUserId: 'u1',
        dispatchedAt: AT,
      }),
    ).toEqual({
      before: {
        status: 'DRAFT',
        dispatchedByUserId: null,
        dispatchedAt: null,
      },
      after: {
        status: 'IN_TRANSIT',
        dispatchedByUserId: 'u1',
        dispatchedAt: '2026-12-06T03:15:00.000Z',
      },
    });
    expect(
      stockTransferReceivedSnapshot({ receivedByUserId: 'u1', receivedAt: AT })
        .after,
    ).toMatchObject({
      status: 'RECEIVED',
      receivedAt: '2026-12-06T03:15:00.000Z',
    });
    expect(
      stockTransferCancelledSnapshot({
        cancelledByUserId: 'u1',
        cancelledAt: AT,
      }).before,
    ).toEqual({
      status: 'DRAFT',
      cancelledByUserId: null,
      cancelledAt: null,
    });
    snapshots.push(
      created,
      stockTransferDispatchedSnapshot({
        dispatchedByUserId: 'u1',
        dispatchedAt: AT,
      }),
      stockTransferReceivedSnapshot({ receivedByUserId: 'u1', receivedAt: AT }),
      stockTransferCancelledSnapshot({
        cancelledByUserId: 'u1',
        cancelledAt: AT,
      }),
    );
  });

  it('keeps secrets out of every document snapshot', () => {
    expect(snapshots).toHaveLength(15);
    for (const snapshot of snapshots) {
      expectNoSecrets(snapshot);
    }
  });
});
