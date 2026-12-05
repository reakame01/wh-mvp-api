/**
 * Whole-key match, case-insensitive. A longer name such as `tokenCount` is allowed.
 * Confirmed list A-03.
 */
const FORBIDDEN_AUDIT_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'refreshtoken',
  'refresh_token',
  'accesstoken',
  'access_token',
  'token',
  'tokenhash',
  'token_hash',
  'authorization',
  'jwt',
  'secret',
]);

/**
 * Walks objects and arrays and returns forbidden key names as they appear.
 */
export function findSecretKeys(value: unknown): string[] {
  const found: string[] = [];
  walk(value, found);
  return found;
}

function walk(value: unknown, found: string[]): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      walk(item, found);
    }
    return;
  }
  if (value === null || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_AUDIT_KEYS.has(key.toLowerCase())) {
      found.push(key);
    }
    walk(child, found);
  }
}
