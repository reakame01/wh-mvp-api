import type { StockMovement } from '../../../domain/stock/stock-movement';

export const STOCK_MOVEMENT_READER = Symbol('STOCK_MOVEMENT_READER');

export interface StockMovementReaderPort {
  findMovementById(id: string): Promise<StockMovement | null>;
}
