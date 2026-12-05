import { Prisma } from '@prisma/client';
import type { OpenPurchaseOrderRef } from '../../domain/master-data/deactivation-guard';
import type { StockHoldDetails } from '../../domain/master-data/master-data.errors';

type HoldRow = {
  on_hand: Prisma.Decimal | string | number;
  reserved: Prisma.Decimal | string | number;
  in_transit: Prisma.Decimal | string | number;
};

function toHold(row: HoldRow): StockHoldDetails {
  return {
    onHand: new Prisma.Decimal(row.on_hand).toFixed(4),
    reserved: new Prisma.Decimal(row.reserved).toFixed(4),
    inTransit: new Prisma.Decimal(row.in_transit).toFixed(4),
  };
}

/** Plain reads. The caller already holds the product or location row lock. */
export async function readProductHold(
  tx: Prisma.TransactionClient,
  productId: string,
): Promise<StockHoldDetails> {
  const rows = await tx.$queryRaw<HoldRow[]>`
    SELECT
      COALESCE((SELECT SUM(on_hand) FROM stock_balances WHERE product_id = ${productId}), 0) AS on_hand,
      COALESCE((SELECT SUM(reserved) FROM stock_balances WHERE product_id = ${productId}), 0) AS reserved,
      COALESCE((SELECT SUM(quantity) FROM stock_in_transit WHERE product_id = ${productId}), 0) AS in_transit
  `;
  return toHold(rows[0]);
}

export async function readLocationHold(
  tx: Prisma.TransactionClient,
  locationId: string,
): Promise<StockHoldDetails> {
  const rows = await tx.$queryRaw<HoldRow[]>`
    SELECT
      COALESCE((SELECT SUM(on_hand) FROM stock_balances WHERE location_id = ${locationId}), 0) AS on_hand,
      COALESCE((SELECT SUM(reserved) FROM stock_balances WHERE location_id = ${locationId}), 0) AS reserved,
      COALESCE((SELECT SUM(quantity) FROM stock_in_transit WHERE to_location_id = ${locationId}), 0) AS in_transit
  `;
  return toHold(rows[0]);
}

export async function readOpenPurchaseOrders(
  tx: Prisma.TransactionClient,
  productId: string,
): Promise<OpenPurchaseOrderRef[]> {
  return tx.$queryRaw<OpenPurchaseOrderRef[]>`
    SELECT DISTINCT po.id, po.number
    FROM purchase_orders po
    JOIN purchase_order_lines pol ON pol.purchase_order_id = po.id
    WHERE pol.product_id = ${productId}
      AND po.status IN ('ORDERED', 'PARTIALLY_RECEIVED')
      AND pol.received_qty < pol.ordered_qty
    ORDER BY po.number
  `;
}
