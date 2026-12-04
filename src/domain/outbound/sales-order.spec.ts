import { OutboundInvalidTransitionError } from './outbound.errors';
import {
  nextStatusOnAllocate,
  nextStatusOnCancel,
  nextStatusOnConfirm,
  nextStatusOnPick,
  nextStatusOnShip,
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

  it('picks only from ALLOCATED to PICKED', () => {
    expect(nextStatusOnPick('ALLOCATED')).toBe('PICKED');
  });

  it.each(['DRAFT', 'CONFIRMED', 'PICKED', 'SHIPPED', 'CANCELLED'] as const)(
    'rejects pick from %s',
    (status) => {
      expect(() => nextStatusOnPick(status)).toThrow(
        OutboundInvalidTransitionError,
      );
    },
  );

  it('ships only from PICKED to SHIPPED', () => {
    expect(nextStatusOnShip('PICKED')).toBe('SHIPPED');
  });

  it.each(['DRAFT', 'CONFIRMED', 'ALLOCATED', 'SHIPPED', 'CANCELLED'] as const)(
    'rejects ship from %s',
    (status) => {
      expect(() => nextStatusOnShip(status)).toThrow(
        OutboundInvalidTransitionError,
      );
    },
  );
});
