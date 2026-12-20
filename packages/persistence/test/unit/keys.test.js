import { describe, expect, test } from 'vitest';
import * as keys from '../../src/keys.js';
import { OWNER, T0, aGuest, aRelationship, anEvent, id } from '../helpers/fixtures.js';

const evt = id('evt', 1);

describe('keys (ARCHITECTURE.md §5.1)', () => {
  test.each([
    ['event', keys.eventKey(evt), 'METADATA'],
    ['family', keys.familyKey(evt, 'fam_1'), 'FAMILY#fam_1'],
    ['guest', keys.guestKey(evt, 'gst_1'), 'GUEST#gst_1'],
    ['table', keys.tableKey(evt, 'tbl_1'), 'TABLE#tbl_1'],
    ['plan', keys.planKey(evt, 'pln_1'), 'PLAN#pln_1'],
    ['job', keys.jobKey(evt, 'job_1'), 'JOB#job_1'],
    ['import', keys.importKey(evt, 'imp_1'), 'IMPORT#imp_1'],
    ['history', keys.historyKey(evt, 'his_1'), 'HISTORY#his_1'],
  ])('%s items live in the partition of their event', (_, key, SK) => {
    expect(key).toEqual({ PK: `EVENT#${evt}`, SK });
  });

  test('assignments live in the partition of their plan', () => {
    expect(keys.assignmentKey('pln_1', 'gst_1')).toEqual({ PK: 'PLAN#pln_1', SK: 'ASSIGN#gst_1' });
  });

  test('a relationship key is its ordered guest pair', () => {
    const { id: relationshipId, guestIdA, guestIdB } = aRelationship(2, 1);
    expect(guestIdA < guestIdB).toBe(true);
    expect(keys.relationshipKey(evt, relationshipId)).toEqual({ PK: `EVENT#${evt}`, SK: `REL#${guestIdA}#${guestIdB}` });
    expect(() => keys.relationshipKey(evt, `rel_${guestIdB}__${guestIdA}`)).toThrow(/canonical/);
  });

  test('an event is listed under its owner by creation time', () => {
    expect(keys.eventItem(anEvent())).toMatchObject({ PK: `EVENT#${evt}`, SK: 'METADATA', GSI1PK: `OWNER#${OWNER}`, GSI1SK: `EVENT#${T0}#${evt}`, entityType: 'EVENT' });
  });

  test('storage attributes are added and removed again without touching the entity', () => {
    const guest = aGuest(1);
    const item = keys.toItem('GUEST', keys.guestKey(evt, guest.id), guest);
    expect(item).toEqual({ ...guest, PK: `EVENT#${evt}`, SK: `GUEST#${guest.id}`, entityType: 'GUEST' });
    expect(keys.fromItem(item)).toEqual(guest);
    expect(keys.fromItem(keys.eventItem(anEvent()))).toEqual(anEvent());
    expect(keys.fromItem(null)).toBeNull();
  });

  test('an entity cannot override its key', () => {
    expect(keys.toItem('GUEST', { PK: 'P', SK: 'S' }, { PK: 'evil', SK: 'evil', entityType: 'EVENT', a: 1 })).toEqual({ PK: 'P', SK: 'S', entityType: 'GUEST', a: 1 });
  });
});
