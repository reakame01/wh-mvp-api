import { OutboundInvalidTransitionError } from './outbound.errors';
import { nextStatusOnCancel, nextStatusOnConfirm } from './sales-order';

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

  it.each(['ALLOCATED', 'PICKED', 'SHIPPED', 'CANCELLED'] as const)(
    'rejects cancel from %s',
    (status) => {
      expect(() => nextStatusOnCancel(status)).toThrow(
        OutboundInvalidTransitionError,
      );
    },
  );
});
