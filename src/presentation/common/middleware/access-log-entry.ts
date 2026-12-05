export type AccessLogEntry = {
  requestId: string;
  method: string;
  path: string;
  status: number;
  durationMs: number;
  userId: string | null;
};

export type AccessLogInput = {
  requestId: string;
  method: string;
  originalUrl: string;
  status: number;
  durationNs: bigint;
  userId: string | null;
};

/** One decimal place, from nanoseconds. */
function toDurationMs(durationNs: bigint): number {
  return Math.round(Number(durationNs) / 100_000) / 10;
}

function pathWithoutQuery(originalUrl: string): string {
  const queryAt = originalUrl.indexOf('?');
  return queryAt === -1 ? originalUrl : originalUrl.slice(0, queryAt);
}

/**
 * Builds the only object that is logged for a request.
 * Query strings stay out because they can carry tokens.
 */
export function buildAccessLogEntry(input: AccessLogInput): AccessLogEntry {
  return {
    requestId: input.requestId,
    method: input.method,
    path: pathWithoutQuery(input.originalUrl),
    status: input.status,
    durationMs: toDurationMs(input.durationNs),
    userId: input.userId,
  };
}
