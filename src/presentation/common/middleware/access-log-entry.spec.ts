import { buildAccessLogEntry } from './access-log-entry';

const ENTRY_KEYS = [
  'durationMs',
  'method',
  'path',
  'requestId',
  'status',
  'userId',
];

describe('buildAccessLogEntry', () => {
  it('keeps only the access-log fields and drops the query string', () => {
    const entry = buildAccessLogEntry({
      requestId: 'r-1',
      method: 'GET',
      originalUrl: '/stock/balances?token=abc&authorization=Bearer%20secret',
      status: 200,
      durationNs: 12_400_000n,
      userId: 'user-1',
    });

    expect(Object.keys(entry).sort()).toEqual(ENTRY_KEYS);
    expect(entry).toEqual({
      requestId: 'r-1',
      method: 'GET',
      path: '/stock/balances',
      status: 200,
      durationMs: 12.4,
      userId: 'user-1',
    });

    const line = JSON.stringify(entry);
    expect(line).not.toContain('abc');
    expect(line).not.toContain('Bearer');
    expect(line.toLowerCase()).not.toContain('authorization');
  });

  it('records a null user and rounds duration to one decimal', () => {
    const entry = buildAccessLogEntry({
      requestId: 'r-2',
      method: 'POST',
      originalUrl: '/health',
      status: 401,
      durationNs: 1_050_000n,
      userId: null,
    });

    expect(entry.path).toBe('/health');
    expect(entry.userId).toBeNull();
    expect(entry.durationMs).toBe(1.1);
  });

  it('treats a bare query and a zero duration as empty path and zero', () => {
    const entry = buildAccessLogEntry({
      requestId: 'r-3',
      method: 'GET',
      originalUrl: '?token=abc',
      status: 400,
      durationNs: 0n,
      userId: null,
    });

    expect(entry.path).toBe('');
    expect(entry.durationMs).toBe(0);
    expect(JSON.stringify(entry)).not.toContain('abc');
  });
});
