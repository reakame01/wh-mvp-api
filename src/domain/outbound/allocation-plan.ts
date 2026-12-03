import {
  formatScaledToDecimalString,
  parseDecimalStringToScaled,
} from '../stock/quantity';

export type AllocationRequestLine = {
  salesOrderLineId: string;
  lineNumber: number;
  productId: string;
  orderedQty: string;
};

export type AllocationCandidate = {
  productId: string;
  locationId: string;
  locationCode: string;
  /** on_hand − reserved, as a decimal string. */
  available: string;
};

export type PlannedAllocation = {
  salesOrderLineId: string;
  lineNumber: number;
  productId: string;
  locationId: string;
  locationCode: string;
  quantity: string;
};

export type AllocationPlan =
  | { ok: true; allocations: PlannedAllocation[] }
  | { ok: false; shortLineNumber: number };

type WorkingBin = AllocationCandidate & { availableScaled: bigint };

/**
 * Decides which bins cover each sales order line. Pure: it does not lock or
 * write. Callers must pass only bins already locked inside the ship-from
 * warehouse. A short line rejects the whole plan, so nothing is reserved.
 */
export function planAllocation(
  lines: AllocationRequestLine[],
  candidates: AllocationCandidate[],
): AllocationPlan {
  const binsByProduct = groupBins(candidates);
  const allocations: PlannedAllocation[] = [];

  const orderedLines = [...lines].sort((a, b) => a.lineNumber - b.lineNumber);
  for (const line of orderedLines) {
    let remaining = parseDecimalStringToScaled(line.orderedQty);
    const bins = binsByProduct.get(line.productId) ?? [];

    for (const bin of bins) {
      if (remaining === 0n) {
        break;
      }
      if (bin.availableScaled <= 0n) {
        continue;
      }
      const take =
        bin.availableScaled < remaining ? bin.availableScaled : remaining;
      bin.availableScaled -= take;
      remaining -= take;
      allocations.push({
        salesOrderLineId: line.salesOrderLineId,
        lineNumber: line.lineNumber,
        productId: line.productId,
        locationId: bin.locationId,
        locationCode: bin.locationCode,
        quantity: formatScaledToDecimalString(take),
      });
    }

    if (remaining > 0n) {
      return { ok: false, shortLineNumber: line.lineNumber };
    }
  }

  return { ok: true, allocations };
}

function groupBins(
  candidates: AllocationCandidate[],
): Map<string, WorkingBin[]> {
  const groups = new Map<string, WorkingBin[]>();
  for (const candidate of candidates) {
    const bin: WorkingBin = {
      ...candidate,
      availableScaled: parseDecimalStringToScaled(candidate.available),
    };
    const bins = groups.get(candidate.productId);
    if (bins) {
      bins.push(bin);
    } else {
      groups.set(candidate.productId, [bin]);
    }
  }
  for (const bins of groups.values()) {
    bins.sort(compareBins);
  }
  return groups;
}

/** Location code, then location id. Lock order is a separate concern. */
function compareBins(a: WorkingBin, b: WorkingBin): number {
  if (a.locationCode < b.locationCode) {
    return -1;
  }
  if (a.locationCode > b.locationCode) {
    return 1;
  }
  if (a.locationId < b.locationId) {
    return -1;
  }
  if (a.locationId > b.locationId) {
    return 1;
  }
  return 0;
}
