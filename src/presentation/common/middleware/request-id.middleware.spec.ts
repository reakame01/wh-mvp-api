import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import { requestContext } from '../../../infrastructure/observability/request-context';
import { RequestIdMiddleware } from './request-id.middleware';

type FakeRequest = {
  headers: Record<string, unknown>;
  method: string;
  originalUrl: string;
  user?: { userId: string };
};

type FakeResponse = EventEmitter & {
  statusCode: number;
  headers: Record<string, string>;
  setHeader: (name: string, value: string) => void;
};

function fakeResponse(): FakeResponse {
  const res = new EventEmitter() as FakeResponse;
  res.statusCode = 200;
  res.headers = {};
  res.setHeader = (name, value) => {
    res.headers[name] = value;
  };
  return res;
}

describe('RequestIdMiddleware', () => {
  const log = jest
    .spyOn(Logger.prototype, 'log')
    .mockImplementation(() => undefined);

  afterEach(() => {
    log.mockClear();
  });

  afterAll(() => {
    log.mockRestore();
  });

  it('sets the header before next and logs the same id once on finish', () => {
    const middleware = new RequestIdMiddleware();
    const req: FakeRequest = {
      headers: { 'x-request-id': 'order-sync.1' },
      method: 'GET',
      originalUrl: '/health',
    };
    const res = fakeResponse();
    let headerAtNext: string | undefined;
    let idInside: string | null = null;

    middleware.use(req as never, res as never, () => {
      headerAtNext = res.headers['X-Request-Id'];
      idInside = requestContext.getRequestId();
      req.user = { userId: 'viewer-1' };
    });

    expect(headerAtNext).toBe('order-sync.1');
    expect(idInside).toBe('order-sync.1');
    expect(log).not.toHaveBeenCalled();

    res.statusCode = 200;
    res.emit('finish');

    expect(log).toHaveBeenCalledTimes(1);
    const entry = JSON.parse(String(log.mock.calls[0][0])) as {
      requestId: string;
      userId: string;
    };
    expect(entry.requestId).toBe('order-sync.1');
    expect(entry.userId).toBe('viewer-1');
  });

  it('writes nothing when the response never finishes', () => {
    const middleware = new RequestIdMiddleware();
    const req: FakeRequest = {
      headers: {},
      method: 'GET',
      originalUrl: '/health',
    };
    middleware.use(req as never, fakeResponse() as never, () => undefined);
    expect(log).not.toHaveBeenCalled();
  });

  it('replaces an unsafe header and logs a null user', () => {
    const middleware = new RequestIdMiddleware();
    const req: FakeRequest = {
      headers: { 'x-request-id': 'bad id' },
      method: 'GET',
      originalUrl: '/health?token=abc',
    };
    const res = fakeResponse();
    let idInside: string | null = null;

    middleware.use(req as never, res as never, () => {
      idInside = requestContext.getRequestId();
    });

    expect(res.headers['X-Request-Id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(res.headers['X-Request-Id']).toBe(idInside);
    res.emit('finish');

    const entry = JSON.parse(String(log.mock.calls[0][0])) as {
      path: string;
      userId: string | null;
      requestId: string;
    };
    expect(entry.requestId).toBe(idInside);
    expect(entry.userId).toBeNull();
    expect(entry.path).toBe('/health');
    expect(JSON.stringify(entry)).not.toContain('abc');
  });
});
