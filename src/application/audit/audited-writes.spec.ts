import {
  AUDIT_ACTIONS_BY_ENTITY_TYPE,
  AUDIT_ENTITY_TYPES,
  isActionForEntityType,
} from '../../domain/audit/audit-action';
import { AUDITED_WRITES } from './audited-writes';

describe('AUDITED_WRITES', () => {
  const entries = Object.values(AUDITED_WRITES);

  it('lists the 31 writes with a valid action for each entity type', () => {
    expect(entries).toHaveLength(31);
    for (const entry of entries) {
      expect(isActionForEntityType(entry.entityType, entry.action)).toBe(true);
    }
  });

  it('uses each action once', () => {
    const actions = entries.map((entry) => entry.action);
    expect(new Set(actions).size).toBe(actions.length);
  });

  it('covers every action of every entity type', () => {
    for (const entityType of AUDIT_ENTITY_TYPES) {
      const expected = [...AUDIT_ACTIONS_BY_ENTITY_TYPE[entityType]].sort();
      const covered = entries
        .filter((entry) => entry.entityType === entityType)
        .map((entry) => entry.action)
        .sort();
      expect(covered).toEqual(expected);
    }
  });
});
