import { AUDIT_ACTIONS_BY_ENTITY_TYPE } from '../../domain/audit/audit-action';
import { isActionForEntityType } from '../../domain/audit/audit-action';
import { AUDITED_WRITES } from './audited-writes';

const DOCUMENT_ENTITY_TYPES = [
  'STOCK_MOVEMENT',
  'PURCHASE_ORDER',
  'GOODS_RECEIPT',
  'SALES_ORDER',
  'STOCK_TRANSFER',
] as const;

describe('AUDITED_WRITES', () => {
  const entries = Object.values(AUDITED_WRITES);

  it('lists the 15 document writes with a valid action for each entity type', () => {
    expect(entries).toHaveLength(15);
    for (const entry of entries) {
      expect(isActionForEntityType(entry.entityType, entry.action)).toBe(true);
    }
  });

  it('uses each action once', () => {
    const actions = entries.map((entry) => entry.action);
    expect(new Set(actions).size).toBe(actions.length);
  });

  it('covers every action of the five document entity types', () => {
    for (const entityType of DOCUMENT_ENTITY_TYPES) {
      const expected = [...AUDIT_ACTIONS_BY_ENTITY_TYPE[entityType]].sort();
      const covered = entries
        .filter((entry) => entry.entityType === entityType)
        .map((entry) => entry.action)
        .sort();
      expect(covered).toEqual(expected);
    }
  });
});
