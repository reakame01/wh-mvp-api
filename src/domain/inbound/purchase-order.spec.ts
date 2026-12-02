import { InboundInvalidTransitionError } from './inbound.errors';
import { nextStatusOnCancel, nextStatusOnSubmit } from './purchase-order';

describe('purchase order state machine', () => {
  it('submits only from DRAFT to ORDERED', () => {
    expect(nextStatusOnSubmit('DRAFT')).toBe('ORDERED');
  });

  it.each(['ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects submit from %s',
    (status) => {
      expect(() => nextStatusOnSubmit(status)).toThrow(
        InboundInvalidTransitionError,
      );
    },
  );

  it('cancels a DRAFT', () => {
    expect(nextStatusOnCancel('DRAFT', false)).toBe('CANCELLED');
  });

  it('cancels an ORDERED purchase order that has no goods receipt', () => {
    expect(nextStatusOnCancel('ORDERED', false)).toBe('CANCELLED');
  });

  it('rejects cancel of an ORDERED purchase order that already has a goods receipt', () => {
    expect(() => nextStatusOnCancel('ORDERED', true)).toThrow(
      InboundInvalidTransitionError,
    );
  });

  it.each(['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects cancel from %s',
    (status) => {
      expect(() => nextStatusOnCancel(status, false)).toThrow(
        InboundInvalidTransitionError,
      );
    },
  );
});
