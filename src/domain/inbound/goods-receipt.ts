import { InboundOverReceiptError } from './inbound.errors';
import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../stock/quantity';

export type ReceiptQuantityLine = {
  orderedQty: string;
  receivedQty: string;
};

export function receiveQuantity(
  orderedQty: string,
  receivedQty: string,
  quantityReceived: string,
): string {
  const ordered = parseDecimalStringToScaled(orderedQty);
  const received = parseDecimalStringToScaled(receivedQty);
  const incoming = parseDecimalStringToScaled(quantityReceived);
  if (incoming > ordered - received) {
    throw new InboundOverReceiptError();
  }
  return formatScaledToDecimalString(received + incoming);
}

export function statusAfterReceipt(
  lines: ReceiptQuantityLine[],
): 'PARTIALLY_RECEIVED' | 'RECEIVED' {
  const filled = lines.every(
    (line) =>
      parseDecimalStringToScaled(line.receivedQty) ===
      parseDecimalStringToScaled(line.orderedQty),
  );
  return filled ? 'RECEIVED' : 'PARTIALLY_RECEIVED';
}
