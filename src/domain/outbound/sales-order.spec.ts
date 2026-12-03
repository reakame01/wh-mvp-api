import { OutboundInvalidTransitionError } from './outbound.errors';
import {
  nextStatusOnAllocate,
  nextStatusOnCancel,
  nextStatusOnConfirm,
} from './sales-order';

describe('sales order state machine', () => {
  it('confirms only from DRAFT to CONFIRMED', () => {
    expect(nextStatusOnConfirm('DRAFT')).toBe('CONFIRMED');
  });

  it.each([
    'CONFIRMED',
    'ALLOCATED',
    'PICKED',
    'SHIPPED',
    'CANCELLED',
  ] as const)('rejects confirm from %s', (status) => {
    expect(() => nextStatusOnConfirm(status)).toThrow(
      OutboundInvalidTransitionError,
    );
  });

  it.each(['DRAFT', 'CONFIRMED'] as const)('cancels from %s', (status) => {
    expect(nextStatusOnCancel(status)).toBe('CANCELLED');
  });

  it.each(['ALLOCATED', 'PICKED'] as const)(
    'cancels from %s so the reservation can be released',
    (status) => {
      expect(nextStatusOnCancel(status)).toBe('CANCELLED');
    },
  );

  it.each(['SHIPPED', 'CANCELLED'] as const)(
    'rejects cancel from %s',
    (status) => {
      expect(() => nextStatusOnCancel(status)).toThrow(
        OutboundInvalidTransitionError,
      );
    },
  );

  it('allocates only from CONFIRMED to ALLOCATED', () => {
    expect(nextStatusOnAllocate('CONFIRMED')).toBe('ALLOCATED');
  });

  it.each(['DRAFT', 'ALLOCATED', 'PICKED', 'SHIPPED', 'CANCELLED'] as const)(
    'rejects allocate from %s',
    (status) => {
      expect(() => nextStatusOnAllocate(status)).toThrow(
        OutboundInvalidTransitionError,
      );
    },
  );
});
