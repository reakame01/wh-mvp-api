import { planAllocation } from './allocation-plan';

describe('planAllocation', () => {
  it('takes a whole line from the single bin that can cover it', () => {
    const plan = planAllocation(
      [line('line-1', 1, 'prod-1', '2.0000')],
      [bin('prod-1', 'loc-1', 'A-01', '5.0000')],
    );

    expect(plan).toEqual({
      ok: true,
      allocations: [
        allocation('line-1', 1, 'prod-1', 'loc-1', 'A-01', '2.0000'),
      ],
    });
  });

  it('splits a line across bins in location-code order, not location-id order', () => {
    const plan = planAllocation(
      [line('line-1', 1, 'prod-1', '6.0000')],
      [
        bin('prod-1', 'loc-a', 'A-02', '5.0000'),
        bin('prod-1', 'loc-z', 'A-01', '3.0000'),
      ],
    );

    expect(plan).toEqual({
      ok: true,
      allocations: [
        allocation('line-1', 1, 'prod-1', 'loc-z', 'A-01', '3.0000'),
        allocation('line-1', 1, 'prod-1', 'loc-a', 'A-02', '3.0000'),
      ],
    });
  });

  it('walks lines in lineNumber order and keeps each product on its own bins', () => {
    const plan = planAllocation(
      [
        line('line-2', 2, 'prod-2', '1.0000'),
        line('line-1', 1, 'prod-1', '4.0000'),
      ],
      [
        bin('prod-2', 'loc-b', 'B-01', '9.0000'),
        bin('prod-1', 'loc-a', 'A-01', '4.0000'),
      ],
    );

    expect(plan).toEqual({
      ok: true,
      allocations: [
        allocation('line-1', 1, 'prod-1', 'loc-a', 'A-01', '4.0000'),
        allocation('line-2', 2, 'prod-2', 'loc-b', 'B-01', '1.0000'),
      ],
    });
  });

  it('breaks a location-code tie by location id', () => {
    const plan = planAllocation(
      [line('line-1', 1, 'prod-1', '1.0000')],
      [
        bin('prod-1', 'loc-m', 'A-01', '1.0000'),
        bin('prod-1', 'loc-a', 'A-01', '1.0000'),
      ],
    );

    expect(plan).toEqual({
      ok: true,
      allocations: [
        allocation('line-1', 1, 'prod-1', 'loc-a', 'A-01', '1.0000'),
      ],
    });
  });

  it('skips bins whose available quantity is zero or negative', () => {
    const plan = planAllocation(
      [line('line-1', 1, 'prod-1', '2.0000')],
      [
        bin('prod-1', 'loc-1', 'A-01', '0.0000'),
        bin('prod-1', 'loc-2', 'A-02', '-1.0000'),
        bin('prod-1', 'loc-3', 'A-03', '4.0000'),
      ],
    );

    expect(plan).toEqual({
      ok: true,
      allocations: [
        allocation('line-1', 1, 'prod-1', 'loc-3', 'A-03', '2.0000'),
      ],
    });
  });

  it('rejects the whole plan when a later line is short and returns no allocations', () => {
    const plan = planAllocation(
      [
        line('line-1', 1, 'prod-1', '2.0000'),
        line('line-2', 2, 'prod-2', '4.0000'),
      ],
      [
        bin('prod-1', 'loc-1', 'A-01', '5.0000'),
        bin('prod-2', 'loc-2', 'A-02', '1.0000'),
      ],
    );

    expect(plan).toEqual({ ok: false, shortLineNumber: 2 });
  });

  it('rejects a product that has no candidate bins', () => {
    const plan = planAllocation(
      [line('line-1', 1, 'prod-1', '1.0000')],
      [bin('prod-other', 'loc-1', 'A-01', '9.0000')],
    );

    expect(plan).toEqual({ ok: false, shortLineNumber: 1 });
  });

  it('does not allocate a later bin once the line is covered', () => {
    const plan = planAllocation(
      [line('line-1', 1, 'prod-1', '2.0000')],
      [
        bin('prod-1', 'loc-1', 'A-01', '5.0000'),
        bin('prod-1', 'loc-2', 'A-02', '5.0000'),
      ],
    );

    expect(plan).toEqual({
      ok: true,
      allocations: [
        allocation('line-1', 1, 'prod-1', 'loc-1', 'A-01', '2.0000'),
      ],
    });
  });

  it('keeps four decimal places when a fractional quantity is split', () => {
    const plan = planAllocation(
      [line('line-1', 1, 'prod-1', '0.3000')],
      [
        bin('prod-1', 'loc-1', 'A-01', '0.1000'),
        bin('prod-1', 'loc-2', 'A-02', '0.2000'),
      ],
    );

    expect(plan).toEqual({
      ok: true,
      allocations: [
        allocation('line-1', 1, 'prod-1', 'loc-1', 'A-01', '0.1000'),
        allocation('line-1', 1, 'prod-1', 'loc-2', 'A-02', '0.2000'),
      ],
    });
  });
});

function line(
  salesOrderLineId: string,
  lineNumber: number,
  productId: string,
  orderedQty: string,
) {
  return { salesOrderLineId, lineNumber, productId, orderedQty };
}

function bin(
  productId: string,
  locationId: string,
  locationCode: string,
  available: string,
) {
  return { productId, locationId, locationCode, available };
}

function allocation(
  salesOrderLineId: string,
  lineNumber: number,
  productId: string,
  locationId: string,
  locationCode: string,
  quantity: string,
) {
  return {
    salesOrderLineId,
    lineNumber,
    productId,
    locationId,
    locationCode,
    quantity,
  };
}
