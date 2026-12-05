import { AuditInvalidFilterError } from '../../domain/audit/audit.errors';
import type { AuditLogView } from '../../domain/audit/audit-log';
import { ListAuditLogsUseCase } from './list-audit-logs.use-case';
import type {
  AuditLogListQuery,
  AuditLogRepositoryPort,
} from './ports/audit-log.repository.port';

const sample: AuditLogView = {
  id: 'a1',
  occurredAt: new Date('2026-12-02T00:00:00.000Z'),
  actor: null,
  action: 'AUTH_LOGIN_FAILED',
  entityType: 'AUTH',
  entityId: null,
  requestId: null,
  before: null,
  after: null,
  metadata: null,
};

class FakeAuditLogs implements AuditLogRepositoryPort {
  query: AuditLogListQuery | null = null;
  calls = 0;

  list(
    query: AuditLogListQuery,
  ): Promise<{ items: AuditLogView[]; total: number }> {
    this.calls += 1;
    this.query = query;
    return Promise.resolve({ items: [sample], total: 3 });
  }

  findById(): Promise<AuditLogView | null> {
    return Promise.resolve(null);
  }
}

describe('ListAuditLogsUseCase', () => {
  const from = new Date('2026-12-01T00:00:00.000Z');
  const to = new Date('2026-12-03T00:00:00.000Z');

  function setup(): { useCase: ListAuditLogsUseCase; repo: FakeAuditLogs } {
    const repo = new FakeAuditLogs();
    const useCase = new ListAuditLogsUseCase(repo);
    return { useCase, repo };
  }

  it('rejects a range whose start is not before its end', async () => {
    const { useCase, repo } = setup();
    await expect(useCase.execute({ from, to: from })).rejects.toBeInstanceOf(
      AuditInvalidFilterError,
    );
    await expect(
      useCase.execute({ from: to, to: from }),
    ).rejects.toBeInstanceOf(AuditInvalidFilterError);
    expect(repo.calls).toBe(0);
  });

  it('accepts an open-ended range and the default page', async () => {
    const { useCase, repo } = setup();
    const result = await useCase.execute({ from, entityId: '  so-1  ' });
    expect(repo.query).toMatchObject({
      page: 1,
      pageSize: 20,
      from,
      to: undefined,
      entityId: 'so-1',
    });
    expect(result).toEqual({
      data: [sample],
      meta: { page: 1, pageSize: 20, total: 3, totalPages: 1 },
    });

    await useCase.execute({ to, page: 2, pageSize: 1 });
    expect(repo.query).toMatchObject({
      page: 2,
      pageSize: 1,
      to,
      from: undefined,
    });
    expect(repo.calls).toBe(2);
  });
});
