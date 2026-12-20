import { describe, expect, it } from 'vitest';
import {
  ID_PREFIX,
  RELATION_TYPE,
  SLOT_TYPE,
  TABLE_ZONE,
  canonicalizeAssignments,
  canonicalizeRelationship,
  canonicalizeSnapshot,
  compareIds,
  createFamily,
  createGuest,
  createRelationship,
  createSeatAssignment,
  createTable,
  createWeddingEvent,
  generateId,
  sortAssignmentsBySeat,
} from '../src/index.js';

describe('canonicalization and deterministic sorting', () => {
  it('compares IDs strictly by UTF-16 code unit', () => {
    expect(compareIds('a', 'b')).toBe(-1);
    expect(compareIds('b', 'a')).toBe(1);
    expect(compareIds('a', 'a')).toBe(0);
  });

  it('normalizes relationship endpoints without mutating the input', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const g1 = generateId(ID_PREFIX.GUEST, { timestampMs: 1_700_000_000_000, randomBytes: new Uint8Array(10).fill(1) });
    const g2 = generateId(ID_PREFIX.GUEST, { timestampMs: 1_700_000_002_000, randomBytes: new Uint8Array(10).fill(2) });
    const raw = {
      id: `rel_${g2}__${g1}`,
      eventId,
      guestIdA: g2,
      guestIdB: g1,
      type: RELATION_TYPE.FRIEND,
      priority: 2,
      notes: '',
      createdAt: '2026-12-18T00:00:00.000Z',
    };
    const normalized = canonicalizeRelationship(raw);
    expect(normalized.guestIdA).toBe(g1);
    expect(normalized.guestIdB).toBe(g2);
    expect(normalized.id).toBe(`rel_${g1}__${g2}`);
    expect(raw.guestIdA).toBe(g2); // input untouched
  });

  it('produces identical canonical snapshots regardless of input array order', () => {
    const event = createWeddingEvent({ ownerId: 'sub_1', name: 'Sort Test' });
    const fam1 = createFamily({ eventId: event.id, name: 'A' });
    const fam2 = createFamily({ eventId: event.id, name: 'B' });
    const t1 = createTable({ eventId: event.id, label: 'T1', zone: TABLE_ZONE.WARM });
    const t2 = createTable({ eventId: event.id, label: 'T2', zone: TABLE_ZONE.NEUTRAL });
    const g1 = createGuest({ eventId: event.id, firstName: 'G1', familyId: fam1.id });
    const g2 = createGuest({ eventId: event.id, firstName: 'G2', familyId: fam2.id });
    const g3 = createGuest({ eventId: event.id, firstName: 'G3', familyId: fam1.id });
    const r1 = createRelationship({ eventId: event.id, guestIdA: g1.id, guestIdB: g2.id, type: RELATION_TYPE.CONFLICT });
    const r2 = createRelationship({ eventId: event.id, guestIdA: g2.id, guestIdB: g3.id, type: RELATION_TYPE.FRIEND, priority: 3 });

    const snapA = canonicalizeSnapshot({
      event,
      families: [fam1, fam2],
      tables: [t1, t2],
      guests: [g1, g2, g3],
      relationships: [r1, r2],
    });
    const snapB = canonicalizeSnapshot({
      event,
      families: [fam2, fam1],
      tables: [t2, t1],
      guests: [g3, g1, g2],
      relationships: [{ ...r2, guestIdA: r2.guestIdB, guestIdB: r2.guestIdA }, r1],
    });

    expect(snapA).toEqual(snapB);
    expect(snapA.guests).not.toBe(snapB.guests);
  });

  it('sorts assignments deterministically by guest or by seat', () => {
    const eventId = generateId(ID_PREFIX.EVENT);
    const planId = generateId(ID_PREFIX.PLAN);
    const tA = generateId(ID_PREFIX.TABLE, { timestampMs: 1_700_000_000_000, randomBytes: new Uint8Array(10).fill(1) });
    const tB = generateId(ID_PREFIX.TABLE, { timestampMs: 1_700_000_001_000, randomBytes: new Uint8Array(10).fill(2) });
    const g1 = generateId(ID_PREFIX.GUEST, { timestampMs: 1_700_000_000_000, randomBytes: new Uint8Array(10).fill(1) });
    const g2 = generateId(ID_PREFIX.GUEST, { timestampMs: 1_700_000_001_000, randomBytes: new Uint8Array(10).fill(2) });

    const a1 = createSeatAssignment({ planId, eventId, guestId: g2, tableId: tA, seatNumber: 1, slotType: SLOT_TYPE.STANDARD });
    const a2 = createSeatAssignment({ planId, eventId, guestId: g1, tableId: tB, seatNumber: 2, slotType: SLOT_TYPE.STANDARD });

    expect(canonicalizeAssignments([a1, a2]).map((a) => a.guestId)).toEqual([g1, g2]);
    expect(sortAssignmentsBySeat([a2, a1]).map((a) => a.tableId)).toEqual([tA, tB]);

    // A null entry must not crash the sort. It stays visible as an entry without IDs, so that the
    // validator can report it; it is not dropped silently.
    for (const hole of [null, undefined]) {
      expect(canonicalizeAssignments([a1, hole])).toEqual([{ explanations: [] }, a1]);
      expect(sortAssignmentsBySeat([a1, hole])).toEqual([{ explanations: [] }, a1]);
    }
  });

  it('gives one order to malformed duplicates of an assignment, whatever the input order', () => {
    const base = { planId: 'p', eventId: 'e', guestId: 'g', tableId: 't', isLocked: false, explanations: [] };
    const seats = [0, null, undefined].flatMap((seatNumber) => [SLOT_TYPE.STANDARD, SLOT_TYPE.WHEELCHAIR].map((slotType) => ({ ...base, seatNumber, slotType })));
    const duplicates = [...seats, { ...seats[0], isLocked: true }];
    for (const sort of [canonicalizeAssignments, sortAssignmentsBySeat]) {
      const expected = sort(duplicates);
      expect(expected).toHaveLength(duplicates.length);
      for (let i = 0; i < duplicates.length; i++) {
        const rotated = [...duplicates.slice(i), ...duplicates.slice(0, i)];
        expect(sort(rotated)).toStrictEqual(expected);
        expect(sort(rotated.reverse())).toStrictEqual(expected);
      }
    }
  });
});
