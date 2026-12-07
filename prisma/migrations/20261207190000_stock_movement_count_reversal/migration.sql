-- Count adjustments store what was counted. Reversals point at one
-- adjustment and must mirror it. Existing rows stay NULL.

ALTER TABLE "stock_movements"
  ADD COLUMN "counted_quantity" DECIMAL(18,4),
  ADD COLUMN "reverses_movement_id" TEXT;

CREATE UNIQUE INDEX "stock_movements_reverses_movement_id_key"
  ON "stock_movements"("reverses_movement_id");

ALTER TABLE "stock_movements"
  ADD CONSTRAINT "stock_movements_reverses_movement_id_fkey"
  FOREIGN KEY ("reverses_movement_id") REFERENCES "stock_movements"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_counted_quantity_check" CHECK (
  "counted_quantity" IS NULL
  OR ("type" = 'ADJUSTMENT' AND "counted_quantity" >= 0)
);

ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_reversal_check" CHECK (
  "reverses_movement_id" IS NULL
  OR (
    "type" = 'ADJUSTMENT'
    AND "counted_quantity" IS NULL
    AND "reverses_movement_id" <> "id"
  )
);

CREATE OR REPLACE FUNCTION check_stock_reversal_shape()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target "stock_movements"%ROWTYPE;
BEGIN
  IF NEW."reverses_movement_id" IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO target FROM "stock_movements" WHERE "id" = NEW."reverses_movement_id";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF target."type" <> 'ADJUSTMENT'
     OR target."reverses_movement_id" IS NOT NULL
     OR target."product_id" <> NEW."product_id"
     OR target."location_id" <> NEW."location_id"
     OR NEW."quantity_delta" <> -target."quantity_delta" THEN
    RAISE EXCEPTION 'STOCK_REVERSAL_SHAPE: reversal must mirror its target adjustment'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER stock_movements_reversal_shape
BEFORE INSERT ON "stock_movements"
FOR EACH ROW
EXECUTE FUNCTION check_stock_reversal_shape();
