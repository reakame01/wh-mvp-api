-- CreateEnum
CREATE TYPE "StockTransferStatus" AS ENUM (
  'DRAFT',
  'IN_TRANSIT',
  'RECEIVED',
  'CANCELLED'
);

-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN "stock_transfer_line_id" TEXT;

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "from_warehouse_id" TEXT NOT NULL,
    "to_warehouse_id" TEXT NOT NULL,
    "status" "StockTransferStatus" NOT NULL,
    "note" TEXT,
    "created_by_user_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "dispatched_by_user_id" TEXT,
    "dispatched_at" TIMESTAMPTZ(3),
    "received_by_user_id" TEXT,
    "received_at" TIMESTAMPTZ(3),
    "cancelled_by_user_id" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_lines" (
    "id" TEXT NOT NULL,
    "stock_transfer_id" TEXT NOT NULL,
    "line_number" INTEGER NOT NULL,
    "product_id" TEXT NOT NULL,
    "from_location_id" TEXT NOT NULL,
    "to_location_id" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_number_key" ON "stock_transfers"("number");

-- CreateIndex
CREATE INDEX "stock_transfers_from_warehouse_id_idx" ON "stock_transfers"("from_warehouse_id");

-- CreateIndex
CREATE INDEX "stock_transfers_to_warehouse_id_idx" ON "stock_transfers"("to_warehouse_id");

-- CreateIndex
CREATE INDEX "stock_transfers_status_idx" ON "stock_transfers"("status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_created_by_user_id_idempotency_key_key" ON "stock_transfers"("created_by_user_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_product_id_to_location_id_idx" ON "stock_transfer_lines"("product_id", "to_location_id");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_from_location_id_idx" ON "stock_transfer_lines"("from_location_id");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_to_location_id_idx" ON "stock_transfer_lines"("to_location_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfer_lines_stock_transfer_id_line_number_key" ON "stock_transfer_lines"("stock_transfer_id", "line_number");

-- PostgreSQL identifiers are 63 bytes. Prisma shortens this one to fit.
CREATE UNIQUE INDEX "stock_transfer_lines_stock_transfer_id_product_id_from_loca_key" ON "stock_transfer_lines"("stock_transfer_id", "product_id", "from_location_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_stock_transfer_line_id_type_key" ON "stock_movements"("stock_transfer_line_id", "type");

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_stock_transfer_line_id_fkey" FOREIGN KEY ("stock_transfer_line_id") REFERENCES "stock_transfer_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_from_warehouse_id_fkey" FOREIGN KEY ("from_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_to_warehouse_id_fkey" FOREIGN KEY ("to_warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_dispatched_by_user_id_fkey" FOREIGN KEY ("dispatched_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_by_user_id_fkey" FOREIGN KEY ("received_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_cancelled_by_user_id_fkey" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_stock_transfer_id_fkey" FOREIGN KEY ("stock_transfer_id") REFERENCES "stock_transfers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_from_location_id_fkey" FOREIGN KEY ("from_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_to_location_id_fkey" FOREIGN KEY ("to_location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Quantity, distinct bins, and the interim evidence of each transition.
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_quantity_check" CHECK ("quantity" > 0);

ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_locations_check" CHECK (
  "from_location_id" <> "to_location_id"
);

ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_dispatched_at_check" CHECK (
  ("status" IN ('IN_TRANSIT', 'RECEIVED')) = ("dispatched_at" IS NOT NULL)
);

ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_at_check" CHECK (
  ("status" = 'RECEIVED') = ("received_at" IS NOT NULL)
);

ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_cancelled_at_check" CHECK (
  ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
);

ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_dispatched_by_check" CHECK (
  ("dispatched_at" IS NULL) = ("dispatched_by_user_id" IS NULL)
);

ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_received_by_check" CHECK (
  ("received_at" IS NULL) = ("received_by_user_id" IS NULL)
);

ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_cancelled_by_check" CHECK (
  ("cancelled_at" IS NULL) = ("cancelled_by_user_id" IS NULL)
);

-- Transfer movements point at one line. Existing rows keep a null link.
-- Replace the shape check in place: inbound and outbound tests match this name.
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_type_shape_check";

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_type_shape_check" CHECK (
  (
    "type" = 'ADJUSTMENT'
    AND "reason_code" IS NOT NULL
    AND "goods_receipt_line_id" IS NULL
    AND "stock_allocation_id" IS NULL
    AND "stock_transfer_line_id" IS NULL
  )
  OR (
    "type" = 'RECEIPT'
    AND "reason_code" IS NULL
    AND "quantity_delta" > 0
    AND "goods_receipt_line_id" IS NOT NULL
    AND "stock_allocation_id" IS NULL
    AND "stock_transfer_line_id" IS NULL
  )
  OR (
    "type" = 'ISSUE'
    AND "reason_code" IS NULL
    AND "quantity_delta" < 0
    AND "goods_receipt_line_id" IS NULL
    AND "stock_allocation_id" IS NOT NULL
    AND "stock_transfer_line_id" IS NULL
  )
  OR (
    "type" = 'TRANSFER_OUT'
    AND "reason_code" IS NULL
    AND "quantity_delta" < 0
    AND "goods_receipt_line_id" IS NULL
    AND "stock_allocation_id" IS NULL
    AND "stock_transfer_line_id" IS NOT NULL
  )
  OR (
    "type" = 'TRANSFER_IN'
    AND "reason_code" IS NULL
    AND "quantity_delta" > 0
    AND "goods_receipt_line_id" IS NULL
    AND "stock_allocation_id" IS NULL
    AND "stock_transfer_line_id" IS NOT NULL
  )
);

-- In-transit quantity, derived from documents. Not a table, so dispatch and receive do not update it.
CREATE VIEW "stock_in_transit" AS
SELECT
    "l"."product_id",
    "t"."to_warehouse_id",
    "l"."to_location_id",
    SUM("l"."quantity") AS "quantity",
    COUNT(DISTINCT "t"."id") AS "transfer_count",
    MIN("t"."dispatched_at") AS "oldest_dispatched_at"
FROM "stock_transfer_lines" AS "l"
JOIN "stock_transfers" AS "t" ON "t"."id" = "l"."stock_transfer_id"
WHERE "t"."status" = 'IN_TRANSIT'
GROUP BY "l"."product_id", "t"."to_warehouse_id", "l"."to_location_id";
