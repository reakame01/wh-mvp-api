import { Inject, Injectable } from '@nestjs/common';
import type { StockMovement } from '../../domain/stock/stock-movement';
import { StockMovementNotFoundError } from '../../domain/stock/stock.errors';
import {
  STOCK_MOVEMENT_READER,
  type StockMovementReaderPort,
} from './ports/stock-movement-reader.port';

@Injectable()
export class GetStockMovementUseCase {
  constructor(
    @Inject(STOCK_MOVEMENT_READER)
    private readonly movements: StockMovementReaderPort,
  ) {}

  async execute(id: string): Promise<StockMovement> {
    const movement = await this.movements.findMovementById(id);
    if (!movement) {
      throw new StockMovementNotFoundError();
    }
    return movement;
  }
}
