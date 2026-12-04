import { TransferInvalidTransitionError } from './transfer.errors';
import {
  nextStatusOnCancel,
  nextStatusOnDispatch,
  nextStatusOnReceive,
} from './stock-transfer';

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

  it('dispatches only from DRAFT to IN_TRANSIT', () => {
    expect(nextStatusOnDispatch('DRAFT')).toBe('IN_TRANSIT');
  });

  it.each(['IN_TRANSIT', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects dispatch from %s',
    (status) => {
      expect(() => nextStatusOnDispatch(status)).toThrow(
        TransferInvalidTransitionError,
      );
    },
  );

  it('receives only from IN_TRANSIT to RECEIVED', () => {
    expect(nextStatusOnReceive('IN_TRANSIT')).toBe('RECEIVED');
  });

  it.each(['DRAFT', 'RECEIVED', 'CANCELLED'] as const)(
    'rejects receive from %s',
    (status) => {
      expect(() => nextStatusOnReceive(status)).toThrow(
        TransferInvalidTransitionError,
      );
    },
  );
});
