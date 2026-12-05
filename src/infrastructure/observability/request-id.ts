import { randomUUID } from 'node:crypto';

/** Client ids are restricted so a header cannot inject extra log lines. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Keeps a single well-formed `X-Request-Id` and replaces anything else
 * (missing, repeated, or unsafe) with a new UUID.
 */
export function resolveRequestId(header: unknown): string {
  if (typeof header === 'string' && REQUEST_ID_PATTERN.test(header)) {
    return header;
  }
  return randomUUID();
}
