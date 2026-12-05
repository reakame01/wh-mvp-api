import { AuditLogNotFoundError } from '../../domain/audit/audit.errors';
import type { AuditLogView } from '../../domain/audit/audit-log';
import { GetAuditLogUseCase } from './get-audit-log.use-case';
import type { AuditLogRepositoryPort } from './ports/audit-log.repository.port';

const sample: AuditLogView = {
  id: 'a1',
  occurredAt: new Date('2026-12-02T00:00:00.000Z'),
  actor: {
    userId: 'u1',
    email: 'manager@example.test',
    role: 'Manager',
  },
  action: 'SALES_ORDER_SHIPPED',
  entityType: 'SALES_ORDER',
  entityId: 'so-1',
  requestId: 'req-1',
  before: { status: 'PICKED' },
  after: { status: 'SHIPPED' },
  metadata: null,
};

class FakeAuditLogs implements AuditLogRepositoryPort {
  findById(id: string): Promise<AuditLogView | null> {
    return Promise.resolve(id === sample.id ? sample : null);
  }

  list(): Promise<{ items: AuditLogView[]; total: number }> {
    return Promise.resolve({ items: [], total: 0 });
  }
}

describe('GetAuditLogUseCase', () => {
  const useCase = new GetAuditLogUseCase(new FakeAuditLogs());

  it('returns the entry when it exists', async () => {
    await expect(useCase.execute(sample.id)).resolves.toBe(sample);
  });

  it('rejects an unknown id', async () => {
    await expect(useCase.execute('missing')).rejects.toBeInstanceOf(
      AuditLogNotFoundError,
    );
  });
});
