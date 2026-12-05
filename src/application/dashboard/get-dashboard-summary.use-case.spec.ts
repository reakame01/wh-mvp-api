import { WarehouseNotFoundError } from '../../domain/master-data/master-data.errors';
import type { DashboardRawSummary } from '../../domain/dashboard/dashboard-summary';
import { GetDashboardSummaryUseCase } from './get-dashboard-summary.use-case';
import type { DashboardRepositoryPort } from './ports/dashboard.repository.port';

const raw: DashboardRawSummary = {
  asOf: new Date('2026-12-06T03:15:00.000Z'),
  warehouseId: null,
  onHandValue: '59.9999',
  inTransitValue: '0.005',
  productsWithStockWithoutCost: 2,
  lowStock: { count: 1, items: [] },
  recentMovements: [],
  openDocuments: {
    purchaseOrders: { ORDERED: 3 },
    salesOrders: {},
    transfers: { IN_TRANSIT: 1 },
  },
  consistency: { isolation: 'repeatable read', readOnly: 'on' },
};

describe('GetDashboardSummaryUseCase', () => {
  const dashboard: jest.Mocked<DashboardRepositoryPort> = {
    readSummary: jest.fn(),
  };
  const useCase = new GetDashboardSummaryUseCase(dashboard);

  beforeEach(() => jest.clearAllMocks());

  it('rounds values, fills empty document buckets, and keeps the snapshot time', async () => {
    dashboard.readSummary.mockResolvedValue(raw);

    await expect(useCase.execute({})).resolves.toEqual({
      asOf: '2026-12-06T03:15:00.000Z',
      currency: 'THB',
      warehouseId: null,
      stockValue: {
        onHand: '60.00',
        inTransit: '0.01',
        productsWithStockWithoutCost: 2,
      },
      lowStock: raw.lowStock,
      recentMovements: [],
      openDocuments: {
        purchaseOrders: { ORDERED: 3, PARTIALLY_RECEIVED: 0 },
        salesOrders: { CONFIRMED: 0, ALLOCATED: 0, PICKED: 0 },
        transfers: { DRAFT: 0, IN_TRANSIT: 1 },
      },
    });
    expect(dashboard.readSummary).toHaveBeenCalledWith(undefined);
  });

  it('echoes a warehouse id and formats movement times', async () => {
    dashboard.readSummary.mockResolvedValue({
      ...raw,
      warehouseId: 'wh-1',
      recentMovements: [
        {
          id: 'mv-1',
          type: 'ADJUSTMENT',
          quantityDelta: '4.0000',
          productId: 'p1',
          sku: 'SKU-1',
          locationId: 'bin-1',
          locationCode: 'A1',
          createdAt: new Date('2026-06-01T00:00:00.000Z'),
        },
      ],
    });

    const summary = await useCase.execute({ warehouseId: 'wh-1' });
    expect(dashboard.readSummary).toHaveBeenCalledWith('wh-1');
    expect(summary.warehouseId).toBe('wh-1');
    expect(summary.recentMovements[0].createdAt).toBe(
      '2026-06-01T00:00:00.000Z',
    );
  });

  it('rejects an unknown warehouse', async () => {
    dashboard.readSummary.mockResolvedValue(null);

    await expect(
      useCase.execute({ warehouseId: 'missing' }),
    ).rejects.toBeInstanceOf(WarehouseNotFoundError);
  });
});
