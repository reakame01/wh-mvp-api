-- Reference unit cost for the dashboard. Not a costing method.
ALTER TABLE "products" ADD COLUMN "standard_cost" DECIMAL(18,4) NOT NULL DEFAULT 0;

ALTER TABLE "products"
  ADD CONSTRAINT "products_standard_cost_check" CHECK ("standard_cost" >= 0);
