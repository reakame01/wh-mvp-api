import { TransferInvalidTransitionError } from './transfer.errors';
import { nextStatusOnCancel } from './stock-transfer';

describe('stock transfer state machine', () => {
  it('cancels only from DRAFT to CANCELLED', () => {
    expect(nextStatusOnCancel('DRAFT')).toBe('CANCELLED');
  });

  it.each(['IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects cancel from %s',
    (status) => {
      expect(() => nextStatusOnCancel(status)).toThrow(
        TransferInvalidTransitionError,
      );
    },
  );
});
