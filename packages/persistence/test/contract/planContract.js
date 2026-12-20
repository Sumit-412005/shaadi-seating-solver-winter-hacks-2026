import { ConflictError, ENTITY_TYPE, IMPORT_STATUS, JOB_STATUS, NotFoundError, PLAN_STATUS } from '@shaadi/domain';
import { beforeEach, describe, expect, test } from 'vitest';
import { PartialWriteError } from '../../src/index.js';
import {
  A_VALID_SUMMARY,
  EVENT_ID,
  T1,
  aGuest,
  aHistoryEntry,
  aJob,
  aPlan,
  activationOf,
  anAssignment,
  anImport,
  id,
  storeDraft,
} from '../helpers/fixtures.js';
import { failure, useRepositories } from './harness.js';

const now = T1;
const LATER = '2026-12-18T12:00:00.000Z';

/** Staged plans, activation, manual adjustments, optimization jobs and imports. */
export function definePlanContract(createTable) {
  const db = useRepositories(createTable);
  const activePlanId = async () => (await db.event()).activePlanId;

  describe('plan staging', () => {
    test('a plan is staged, verified and becomes a draft, with every explanation', async () => {
      const plan = aPlan(1, {
        expectedAssignmentCount: 60,
        scoreBreakdown: { total: 87.5, components: { 'SP-01': 0.9, 'SP-05': null }, weights: { 'SP-01': 40 } },
        diffSummary: { added: 1 },
      });
      const header = await db.plans.stageHeader(plan);
      expect(header).toEqual({ ...plan, planNumber: 1, status: PLAN_STATUS.STAGING });
      const assignments = Array.from({ length: 60 }, (_, i) => anAssignment(plan, i + 1, { isLocked: i === 3 }));
      await db.plans.stageAssignments(plan.id, assignments);
      expect(await db.plans.getAssignments(plan.id)).toEqual(assignments);

      const draft = await db.plans.promoteToDraft(header, { validationSummary: A_VALID_SUMMARY, now });
      expect(draft).toEqual({ ...header, status: PLAN_STATUS.DRAFT, validationSummary: A_VALID_SUMMARY, updatedAt: T1 });
      expect(await db.plans.get(EVENT_ID, plan.id)).toEqual(draft);
    });

    test('plans are numbered without gaps or duplicates, also when they are staged at the same time', async () => {
      const headers = await Promise.all([1, 2, 3].map((n) => db.plans.stageHeader(aPlan(n))));
      expect(headers.map((h) => h.planNumber).sort()).toEqual([1, 2, 3]);
      const event = await db.event();
      expect([event.planCounter, event.dataVersion, event.version]).toEqual([3, 1, 1]);
    });

    test('a repeated attempt keeps the plan number and replaces the result of the first one', async () => {
      const first = await db.plans.stageHeader(aPlan(1, { expectedAssignmentCount: 30 }));
      await db.plans.stageAssignments(first.id, Array.from({ length: 30 }, (_, i) => anAssignment(first, i + 1)));
      const second = await db.plans.stageHeader(aPlan(1, { expectedAssignmentCount: 2, inputDataVersion: 5 }));
      expect(second).toMatchObject({ planNumber: 1, expectedAssignmentCount: 2, inputDataVersion: 5 });
      const assignments = [anAssignment(second, 2, { seatNumber: 9 }), anAssignment(second, 40)];
      await db.plans.stageAssignments(second.id, assignments);
      expect(await db.plans.getAssignments(second.id)).toEqual(assignments);

      // Whoever verified the first attempt must not promote the second one.
      expect(await failure(db.plans.promoteToDraft(first, { validationSummary: A_VALID_SUMMARY, now }))).toBeInstanceOf(ConflictError);
      expect((await db.plans.get(EVENT_ID, first.id)).status).toBe(PLAN_STATUS.STAGING);
    });

    test('a plan that is already verified is not staged again', async () => {
      const draft = await storeDraft(db, 1);
      expect(await db.plans.stageHeader(aPlan(1, { expectedAssignmentCount: 99 }))).toEqual(draft);
      expect(await db.plans.get(EVENT_ID, draft.id)).toEqual(draft);
    });

    test('a partial write names the missing items, leaves the plan in STAGING, and can be repeated', async () => {
      const plan = aPlan(1, { expectedAssignmentCount: 60 });
      const header = await db.plans.stageHeader(plan);
      const assignments = Array.from({ length: 60 }, (_, i) => anAssignment(plan, i + 1));
      let calls = 0;
      const failing = db.withTable({
        async batchWrite(batchWrite, requests) {
          calls += 1;
          if (calls === 2) throw new Error('connection lost');
          return batchWrite(requests);
        },
      });
      const error = await failure(failing.plans.stageAssignments(plan.id, assignments));
      expect(error).toBeInstanceOf(PartialWriteError);
      expect(error.written).toBe(35);
      expect(error.failedKeys.map((key) => key.SK)).toEqual(assignments.slice(25, 50).map((a) => `ASSIGN#${a.guestId}`));
      expect(await db.plans.getAssignments(plan.id)).toHaveLength(35);
      expect(await db.plans.get(EVENT_ID, plan.id)).toEqual(header);

      await db.plans.stageAssignments(plan.id, assignments);
      expect(await db.plans.getAssignments(plan.id)).toEqual(assignments);
    });

    test('only a STAGING plan can be abandoned, and an abandoned plan stays abandoned', async () => {
      const header = await db.plans.stageHeader(aPlan(1));
      expect((await db.plans.abandon(EVENT_ID, header.id, { now })).status).toBe(PLAN_STATUS.ABANDONED);
      expect((await db.plans.abandon(EVENT_ID, header.id, { now })).status).toBe(PLAN_STATUS.ABANDONED);
      expect(await failure(db.plans.promoteToDraft(header, { validationSummary: A_VALID_SUMMARY, now }))).toBeInstanceOf(ConflictError);
      expect((await db.plans.stageHeader(aPlan(1))).status).toBe(PLAN_STATUS.ABANDONED);

      const draft = await storeDraft(db, 2);
      expect(await db.plans.abandon(EVENT_ID, draft.id, { now })).toEqual(draft);
      expect(await db.plans.abandon(EVENT_ID, id('pln', 9), { now })).toBeNull();
    });

    test('a returned plan is a copy: changing it does not change the stored one', async () => {
      const draft = await storeDraft(db, 1);
      draft.scoreBreakdown.total = -1;
      const [assignment] = await db.plans.getAssignments(draft.id);
      assignment.explanations[0].message = 'changed';
      expect((await db.plans.get(EVENT_ID, draft.id)).scoreBreakdown.total).toBe(0);
      expect(await db.plans.getAssignments(draft.id)).toEqual([1, 2, 3].map((n) => anAssignment(draft, n)));
    });
  });

  describe('plan activation', () => {
    const statuses = async () =>
      Object.fromEntries((await db.plans.listNewestFirst(EVENT_ID, { limit: 50 })).items.map((plan) => [plan.planNumber, plan.status]));

    test('activates a draft, archives the previous plan and records it, in one step', async () => {
      const first = await storeDraft(db, 1);
      const second = await storeDraft(db, 2);
      expect(await db.plans.activate(activationOf(first))).toEqual({ ...first, status: PLAN_STATUS.ACTIVE, updatedAt: T1 });
      expect(await activePlanId()).toBe(first.id);

      await db.plans.activate(activationOf(second, { previousPlanId: first.id, history: aHistoryEntry(901) }));
      expect(await statuses()).toEqual({ 1: 'ARCHIVED', 2: 'ACTIVE' });
      expect(await activePlanId()).toBe(second.id);
      expect((await db.historyEntries()).map((h) => h.id)).toEqual([id('his', 901), id('his', 900)]);
    });

    test('returns the plan as it is stored, also when nothing can be read after the activation', async () => {
      const draft = await storeDraft(db, 1);
      let isActivated = false;
      const breaking = db.withTable({
        async transact(transact, actions) {
          await transact(actions);
          isActivated = true;
        },
        get: (get, key) => (isActivated ? Promise.reject(new Error('connection lost')) : get(key)),
      });
      const validationSummary = { ...A_VALID_SUMMARY, confirmedCount: 2, seatedCount: 2 };
      const activated = await breaking.plans.activate(activationOf(draft, { validationSummary, now: LATER }));
      expect(activated).toMatchObject({ status: PLAN_STATUS.ACTIVE, validationSummary, updatedAt: LATER });
      expect(await db.plans.get(EVENT_ID, draft.id)).toEqual(activated);
    });

    test.each([
      ['the event data changed after the validation', { validatedDataVersion: 2 }],
      ['another plan was activated meanwhile', { previousPlanId: null }],
      ['the plan was edited after the validation', { planVersion: 4 }],
    ])('fails when %s, and the previous plan stays active', async (_, wrong) => {
      const first = await storeDraft(db, 1);
      const second = await storeDraft(db, 2);
      await db.plans.activate(activationOf(first));
      const attempt = db.plans.activate(activationOf(second, { previousPlanId: first.id, history: aHistoryEntry(901), ...wrong }));
      expect(await failure(attempt)).toMatchObject({ code: 'VERSION_CONFLICT', statusCode: 409 });
      expect(await statuses()).toEqual({ 1: 'ACTIVE', 2: 'DRAFT' });
      expect(await activePlanId()).toBe(first.id);
      expect(await db.historyEntries()).toHaveLength(1);
    });

    test('fails when a guest is changed between the validation and the activation', async () => {
      await db.guests.create(aGuest(1), { now });
      const draft = await storeDraft(db, 1);
      const racing = db.withInterference(() => db.guests.update(aGuest(1), { rsvpStatus: 'DECLINED' }, { now }));
      expect(await failure(racing.plans.activate(activationOf(draft, { validatedDataVersion: 2 })))).toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(await activePlanId()).toBeNull();
      expect(await statuses()).toEqual({ 1: 'DRAFT' });
    });

    test.each([PLAN_STATUS.STAGING, PLAN_STATUS.ABANDONED])('a plan in %s never becomes active, whatever the caller asks for', async (status) => {
      const header = await db.plans.stageHeader(aPlan(1));
      if (status === PLAN_STATUS.ABANDONED) await db.plans.abandon(EVENT_ID, header.id, { now });
      expect(await failure(db.plans.activate(activationOf(header)))).toBeInstanceOf(ConflictError);
      expect(await failure(db.plans.activate(activationOf(header, { fromStatuses: [status] })))).toMatchObject({ code: 'INTERNAL_INVARIANT_ERROR' });
      expect((await db.plans.get(EVENT_ID, header.id)).status).toBe(status);
      expect(await activePlanId()).toBeNull();
    });

    test('of two simultaneous activations one wins, and exactly one plan is active', async () => {
      const drafts = [await storeDraft(db, 1), await storeDraft(db, 2)];
      const results = await Promise.allSettled(drafts.map((draft, i) => db.plans.activate(activationOf(draft, { history: aHistoryEntry(900 + i) }))));
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await activePlanId()).toBe(drafts[results.findIndex((r) => r.status === 'fulfilled')].id);
      expect(Object.values(await statuses()).sort()).toEqual(['ACTIVE', 'DRAFT']);
      expect(await db.historyEntries()).toHaveLength(1);
    });
  });

  describe('manual adjustments', () => {
    let draft;
    const newScore = { total: 50, components: {}, weights: {} };
    const adjust = ({ plan = draft, ...overrides } = {}) =>
      db.plans.saveAdjustment(plan, {
        changes: { scoreBreakdown: newScore },
        assignments: [anAssignment(draft, 1, { seatNumber: 8, explanations: [], explanationSummary: null })],
        validatedDataVersion: 1,
        history: aHistoryEntry(1, { action: 'MANUAL_MOVE', planId: draft.id }),
        now,
        ...overrides,
      });
    beforeEach(async () => {
      draft = await storeDraft(db, 1);
    });

    test('saves the plan figures, the changed seats and the history together', async () => {
      const saved = await adjust();
      expect(saved).toEqual({ ...draft, version: 2, scoreBreakdown: newScore, updatedAt: T1 });
      expect(await db.plans.get(EVENT_ID, draft.id)).toEqual(saved);
      expect(await db.plans.getAssignments(draft.id)).toEqual([
        anAssignment(draft, 1, { seatNumber: 8, explanations: [], explanationSummary: null, updatedAt: T1 }),
        anAssignment(draft, 2),
        anAssignment(draft, 3),
      ]);
      expect((await db.historyEntries()).map((h) => h.action)).toEqual(['MANUAL_MOVE']);
      expect((await db.event()).dataVersion).toBe(1);
    });

    test.each([
      ['the plan was edited meanwhile', () => ({ plan: { ...draft, version: 3 } })],
      ['the event data changed meanwhile', () => ({ validatedDataVersion: 4 })],
      ['a seat belongs to a guest who is not in the plan', () => ({ assignments: [anAssignment(draft, 1), anAssignment(draft, 77)] })],
    ])('changes nothing when %s', async (_, overrides) => {
      expect(await failure(adjust(overrides()))).toMatchObject({ code: 'VERSION_CONFLICT' });
      expect(await db.plans.get(EVENT_ID, draft.id)).toEqual(draft);
      expect(await db.plans.getAssignments(draft.id)).toEqual([1, 2, 3].map((n) => anAssignment(draft, n)));
      expect(await db.historyEntries()).toEqual([]);
    });

    test('of two simultaneous edits one wins', async () => {
      const results = await Promise.allSettled([1, 2].map((n) => adjust({ history: aHistoryEntry(n) })));
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect((await db.plans.get(EVENT_ID, draft.id)).version).toBe(2);
      expect(await db.historyEntries()).toHaveLength(1);
    });

    test('a plan that is neither a draft nor active cannot be edited', async () => {
      const staged = await db.plans.stageHeader(aPlan(2));
      expect(await failure(adjust({ plan: staged, assignments: [] }))).toBeInstanceOf(ConflictError);
    });
  });

  describe('optimization jobs', () => {
    const jobId = id('job', 1);
    const advance = (from, to, changes) => db.jobs.advance(EVENT_ID, jobId, { from: [from, to], to, changes, now });
    beforeEach(async () => {
      await db.jobs.create(aJob(1));
    });

    test('move forward, and every step can be repeated', async () => {
      expect(await db.jobs.get(EVENT_ID, jobId)).toEqual(aJob(1));
      expect((await advance('QUEUED', 'VALIDATING')).status).toBe('VALIDATING');
      expect((await advance('QUEUED', 'VALIDATING', { feasibilityReport: { feasible: true } })).feasibilityReport).toEqual({ feasible: true });
      expect((await advance('VALIDATING', 'RUNNING')).status).toBe('RUNNING');
      expect(await failure(advance('QUEUED', 'VALIDATING'))).toMatchObject({ code: 'JOB_STATUS_CONFLICT', statusCode: 409, details: { currentStatus: 'RUNNING' } });
      expect(await failure(db.jobs.advance(EVENT_ID, id('job', 9), { from: ['QUEUED'], to: 'VALIDATING', now }))).toBeInstanceOf(NotFoundError);
    });

    test('finish once: a later result does not replace the first one', async () => {
      const finished = await db.jobs.finish(EVENT_ID, jobId, { status: JOB_STATUS.INFEASIBLE, changes: { errorMessage: 'too many guests' }, history: [aHistoryEntry(1)], now });
      expect(finished).toMatchObject({ status: 'INFEASIBLE', errorMessage: 'too many guests' });
      expect(await db.jobs.finish(EVENT_ID, jobId, { status: JOB_STATUS.FAILED, history: [aHistoryEntry(2)], now })).toEqual(finished);
      expect(await failure(advance('QUEUED', 'VALIDATING'))).toBeInstanceOf(ConflictError);
      expect(await db.historyEntries()).toHaveLength(1);
    });

    test('succeed only together with a verified plan', async () => {
      const success = { status: JOB_STATUS.SUCCEEDED, changes: { resultPlanId: id('pln', 1) }, draftPlanId: id('pln', 1), now };
      const header = await db.plans.stageHeader(aPlan(1));
      expect(await failure(db.jobs.finish(EVENT_ID, jobId, success))).toBeInstanceOf(ConflictError);
      expect((await db.jobs.get(EVENT_ID, jobId)).status).toBe('QUEUED');
      await db.plans.promoteToDraft(header, { validationSummary: A_VALID_SUMMARY, now });
      expect(await db.jobs.finish(EVENT_ID, jobId, success)).toMatchObject({ status: 'SUCCEEDED', resultPlanId: id('pln', 1) });
    });

    test('can activate their plan in the same transaction, or else finish nothing', async () => {
      const draft = await storeDraft(db, 1);
      const { history: entry, ...activation } = activationOf(draft);
      const finish = (overrides) => db.jobs.finish(EVENT_ID, jobId, { status: JOB_STATUS.SUCCEEDED, activation: { ...activation, ...overrides }, history: [entry], now });
      expect(await failure(finish({ validatedDataVersion: 9 }))).toBeInstanceOf(ConflictError);
      expect((await db.jobs.get(EVENT_ID, jobId)).status).toBe('QUEUED');
      expect(await activePlanId()).toBeNull();

      expect((await finish()).status).toBe('SUCCEEDED');
      expect((await finish()).status).toBe('SUCCEEDED');
      expect(await activePlanId()).toBe(draft.id);
      expect(await db.historyEntries()).toHaveLength(1);
    });

    test('a result whose confirmation got lost still counts', async () => {
      const lossy = db.withTable({
        async write(write, action) {
          await write(action);
          throw new Error('connection lost');
        },
      });
      expect((await lossy.jobs.finish(EVENT_ID, jobId, { status: JOB_STATUS.NO_SOLUTION_FOUND, now })).status).toBe('NO_SOLUTION_FOUND');
    });

    test('are listed newest first', async () => {
      for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) await db.jobs.create(aJob(n));
      const first = await db.jobs.listNewestFirst(EVENT_ID, { limit: 8 });
      expect(first.items.map((job) => job.id)).toEqual([10, 9, 8, 7, 6, 5, 4, 3].map((n) => id('job', n)));
      expect(await db.jobs.listNewestFirst(EVENT_ID, { limit: 8, cursor: first.nextCursor })).toEqual({ items: [aJob(2), aJob(1)], nextCursor: null });
    });
  });

  describe('imports', () => {
    const dataVersion = async () => (await db.event()).dataVersion;

    test('make plans stale when they begin and again when they end', async () => {
      expect(await db.imports.begin(anImport(1), { now })).toEqual({ importJob: anImport(1), isNew: true });
      expect(await dataVersion()).toBe(2);
      const guests = Array.from({ length: 30 }, (_, i) => aGuest(i + 1));
      expect((await db.imports.writeEntities(ENTITY_TYPE.GUEST, guests)).failedIds.size).toBe(0);
      expect(await db.guests.listAll(EVENT_ID)).toEqual(guests);
      expect(await dataVersion()).toBe(2);
      const finished = await db.imports.finish(anImport(1, { status: IMPORT_STATUS.COMPLETED }), { history: aHistoryEntry(1), now });
      expect(await db.imports.get(EVENT_ID, id('imp', 1))).toEqual(finished);
      expect(await dataVersion()).toBe(3);
      expect(await db.historyEntries()).toHaveLength(1);
    });

    test('beginning the same import again returns the stored one and changes nothing', async () => {
      const stored = anImport(1, { documentHash: 'abc' });
      await db.imports.begin(stored, { now });
      expect(await db.imports.begin(anImport(1, { documentHash: 'other' }), { now })).toEqual({ importJob: stored, isNew: false });
      expect(await dataVersion()).toBe(2);
    });

    test('a resumed import makes plans stale before it writes its first row', async () => {
      await db.imports.begin(anImport(1), { now });
      await db.imports.finish(anImport(1, { status: IMPORT_STATUS.PARTIAL_FAILURE }), { history: aHistoryEntry(1), now });
      expect(await dataVersion()).toBe(3);
      const resumed = await db.imports.resume(await db.imports.get(EVENT_ID, id('imp', 1)), { now: LATER });
      expect(resumed).toMatchObject({ id: id('imp', 1), status: 'IN_PROGRESS', updatedAt: LATER });
      expect(await db.imports.get(EVENT_ID, id('imp', 1))).toEqual(resumed);
      expect(await dataVersion()).toBe(4);
      // An attempt that was cut short left the import in progress. It can be resumed as well.
      await db.imports.resume(resumed, { now: LATER });
      expect(await dataVersion()).toBe(5);
    });

    test('a completed or unknown import cannot be resumed, and nothing changes', async () => {
      await db.imports.begin(anImport(1), { now });
      await db.imports.finish(anImport(1, { status: IMPORT_STATUS.COMPLETED }), { history: aHistoryEntry(1), now });
      expect(await failure(db.imports.resume(anImport(1), { now }))).toBeInstanceOf(ConflictError);
      expect(await failure(db.imports.resume(anImport(2), { now }))).toBeInstanceOf(NotFoundError);
      expect(await dataVersion()).toBe(3);
      expect((await db.imports.get(EVENT_ID, id('imp', 1))).status).toBe('COMPLETED');
      expect(await db.imports.get(EVENT_ID, id('imp', 2))).toBeNull();
    });

    test('report exactly the entities that could not be written', async () => {
      let calls = 0;
      const failing = db.withTable({
        async batchWrite(batchWrite, requests) {
          calls += 1;
          return calls === 1 ? batchWrite(requests) : { unprocessed: requests };
        },
      });
      const guests = Array.from({ length: 30 }, (_, i) => aGuest(i + 1));
      const { failedIds } = await failing.imports.writeEntities(ENTITY_TYPE.GUEST, guests);
      expect([...failedIds]).toEqual(guests.slice(25).map((g) => g.id));
      expect(await db.guests.listAll(EVENT_ID)).toEqual(guests.slice(0, 25));
    });

    test('a partial failure can be completed later, but a completed import is final', async () => {
      await db.imports.begin(anImport(1), { now });
      const finish = (status, n) => db.imports.finish(anImport(1, { status }), { history: aHistoryEntry(n), now });
      await finish(IMPORT_STATUS.PARTIAL_FAILURE, 1);
      await finish(IMPORT_STATUS.COMPLETED, 2);
      expect(await failure(finish(IMPORT_STATUS.PARTIAL_FAILURE, 3))).toBeInstanceOf(ConflictError);
      expect((await db.imports.get(EVENT_ID, id('imp', 1))).status).toBe('COMPLETED');
      expect(await db.historyEntries()).toHaveLength(2);
    });
  });
}
