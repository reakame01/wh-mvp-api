-- CreateEnum
CREATE TYPE "SalesOrderStatus" AS ENUM (
  'DRAFT',
  'CONFIRMED',
  'ALLOCATED',
  'PICKED',
  'SHIPPED',
  'CANCELLED'
);

-- CreateEnum
CREATE TYPE "StockAllocationStatus" AS ENUM (
  'ACTIVE',
  'RELEASED',
  'CONSUMED'
);

-- CreateTable
CREATE TABLE "customers" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_orders" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" TEXT NOT NULL,
    "warehouse_id" TEXT NOT NULL,
    "status" "SalesOrderStatus" NOT NULL,
    "requested_ship_at" TIMESTAMPTZ(3),
    "created_by_user_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sales_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order_lines" (
    "id" TEXT NOT NULL,
    "sales_order_id" TEXT NOT NULL,
    "line_number" INTEGER NOT NULL,
    "product_id" TEXT NOT NULL,
    "ordered_qty" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "sales_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_allocations" (
    "id" TEXT NOT NULL,
    "sales_order_id" TEXT NOT NULL,
    "sales_order_line_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "location_id" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "status" "StockAllocationStatus" NOT NULL,
    "created_by_user_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMPTZ(3),

    CONSTRAINT "stock_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customers_code_key" ON "customers"("code");

-- CreateIndex
CREATE UNIQUE INDEX "sales_orders_number_key" ON "sales_orders"("number");

-- CreateIndex
CREATE INDEX "sales_orders_customer_id_idx" ON "sales_orders"("customer_id");

-- CreateIndex
CREATE INDEX "sales_orders_warehouse_id_idx" ON "sales_orders"("warehouse_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_orders_created_by_user_id_idempotency_key_key" ON "sales_orders"("created_by_user_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "sales_order_lines_product_id_idx" ON "sales_order_lines"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_lines_sales_order_id_line_number_key" ON "sales_order_lines"("sales_order_id", "line_number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_lines_sales_order_id_product_id_key" ON "sales_order_lines"("sales_order_id", "product_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_order_lines_id_sales_order_id_product_id_key" ON "sales_order_lines"("id", "sales_order_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_allocations_sales_order_id_idx" ON "stock_allocations"("sales_order_id");

-- CreateIndex
CREATE INDEX "stock_allocations_product_id_location_id_status_idx" ON "stock_allocations"("product_id", "location_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "stock_allocations_sales_order_line_id_location_id_key" ON "stock_allocations"("sales_order_line_id", "location_id");

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_so_line_fkey" FOREIGN KEY ("sales_order_line_id", "sales_order_id", "product_id") REFERENCES "sales_order_lines"("id", "sales_order_id", "product_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_balance_fkey" FOREIGN KEY ("product_id", "location_id") REFERENCES "stock_balances"("product_id", "location_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Quantity and lifecycle checks
ALTER TABLE "sales_order_lines" ADD CONSTRAINT "sales_order_lines_ordered_qty_check" CHECK ("ordered_qty" > 0);

ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_quantity_check" CHECK ("quantity" > 0);

ALTER TABLE "stock_allocations" ADD CONSTRAINT "stock_allocations_closed_at_check" CHECK (
  ("status" = 'ACTIVE') = ("closed_at" IS NULL)
);

-- Issue movements point at one allocation. Existing ADJUSTMENT and RECEIPT rows keep a null link.
ALTER TABLE "stock_movements" ADD COLUMN "stock_allocation_id" TEXT;

CREATE UNIQUE INDEX "stock_movements_stock_allocation_id_key" ON "stock_movements"("stock_allocation_id");

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_stock_allocation_id_fkey" FOREIGN KEY ("stock_allocation_id") REFERENCES "stock_allocations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_type_shape_check";

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_type_shape_check" CHECK (
  (
    "type" = 'ADJUSTMENT'
    AND "reason_code" IS NOT NULL
    AND "goods_receipt_line_id" IS NULL
    AND "stock_allocation_id" IS NULL
  )
  OR (
    "type" = 'RECEIPT'
    AND "reason_code" IS NULL
    AND "quantity_delta" > 0
    AND "goods_receipt_line_id" IS NOT NULL
    AND "stock_allocation_id" IS NULL
  )
  OR (
    "type" = 'ISSUE'
    AND "reason_code" IS NULL
    AND "quantity_delta" < 0
    AND "goods_receipt_line_id" IS NULL
    AND "stock_allocation_id" IS NOT NULL
  )
);
