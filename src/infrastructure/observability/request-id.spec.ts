import { resolveRequestId } from './request-id';

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('resolveRequestId', () => {
  it('keeps a header that matches the allowed pattern', () => {
    expect(resolveRequestId('order-sync.2026-12-05_01')).toBe(
      'order-sync.2026-12-05_01',
    );
  });

  it('keeps a header made only of the allowed punctuation', () => {
    expect(resolveRequestId('._-')).toBe('._-');
  });

  it('keeps a header of exactly 128 allowed characters', () => {
    const header = 'a'.repeat(128);
    expect(resolveRequestId(header)).toBe(header);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['129 characters', 'a'.repeat(129)],
    ['contains a space', 'order sync'],
    ['contains a newline', 'order\nsync'],
    ['contains a comma from a repeated header', 'one, two'],
    ['is an array of values', ['one', 'two']],
  ])('replaces a %s header with a new uuid v4', (_label, header) => {
    const resolved = resolveRequestId(header);
    expect(resolved).not.toBe(header);
    expect(resolved).toMatch(UUID_V4);
  });
});
