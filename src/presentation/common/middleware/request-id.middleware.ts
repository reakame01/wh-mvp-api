import { Injectable, Logger, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { requestContext } from '../../../infrastructure/observability/request-context';
import { resolveRequestId } from '../../../infrastructure/observability/request-id';
import { buildAccessLogEntry } from './access-log-entry';

type RequestWithUser = Request & {
  user?: { userId?: string };
};

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  private readonly logger = new Logger('HTTP');

  use(req: RequestWithUser, res: Response, next: NextFunction): void {
    const requestId = resolveRequestId(req.headers['x-request-id']);
    res.setHeader('X-Request-Id', requestId);
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const entry = buildAccessLogEntry({
        requestId,
        method: req.method,
        originalUrl: req.originalUrl,
        status: res.statusCode,
        durationNs: process.hrtime.bigint() - startedAt,
        userId: req.user?.userId ?? null,
      });
      this.logger.log(JSON.stringify(entry));
    });

    requestContext.run({ requestId }, () => next());
  }
}
