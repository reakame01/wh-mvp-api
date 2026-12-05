import { requestContext } from './request-context';

describe('requestContext', () => {
  it('returns null outside a run', () => {
    expect(requestContext.getRequestId()).toBeNull();
  });

  it('keeps the id across several awaits', async () => {
    const seen: Array<string | null> = [];
    await requestContext.run({ requestId: 'r-1' }, async () => {
      seen.push(requestContext.getRequestId());
      await Promise.resolve();
      seen.push(requestContext.getRequestId());
      await new Promise((resolve) => setTimeout(resolve, 1));
      seen.push(requestContext.getRequestId());
    });
    expect(seen).toEqual(['r-1', 'r-1', 'r-1']);
  });

  it('keeps interleaved runs on their own ids', async () => {
    let releaseFirst: () => void = () => undefined;
    const firstMayContinue = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const first = requestContext.run({ requestId: 'r-1' }, async () => {
      await firstMayContinue;
      expect(requestContext.getRequestId()).toBe('r-1');
    });
    const second = requestContext.run({ requestId: 'r-2' }, async () => {
      expect(requestContext.getRequestId()).toBe('r-2');
      releaseFirst();
      await Promise.resolve();
      expect(requestContext.getRequestId()).toBe('r-2');
    });

    await Promise.all([first, second]);
  });
});
