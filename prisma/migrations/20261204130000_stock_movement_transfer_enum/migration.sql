-- PostgreSQL cannot use a newly added enum value in the same transaction.
-- Keep this migration to the ADD VALUE only.

ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_OUT';
ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_IN';
