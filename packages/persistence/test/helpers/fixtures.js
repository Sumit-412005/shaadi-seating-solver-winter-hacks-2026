import {
  HISTORY_ACTION,
  ID_PREFIX,
  PLAN_STATUS,
  createFamily,
  createGuest,
  createHistoryEntry,
  createImportJob,
  createOptimizationJob,
  createRelationship,
  createSeatAssignment,
  createSeatingPlan,
  createTable,
  createWeddingEvent,
  generateId,
} from '@shaadi/domain';

/** Fixed times: `T0` is when entities are created, `T1` when they are changed. */
export const T0 = '2026-12-18T10:00:00.000Z';
export const T1 = '2026-12-18T11:00:00.000Z';
export const OWNER = 'owner-sub-1';

/** Readable, deterministic ID: the larger `n`, the later it sorts. */
export const id = (prefix, n) => generateId(prefix, { timestampMs: 1_700_000_000_000 + n, randomBytes: new Uint8Array(10) });

export const EVENT_ID = id(ID_PREFIX.EVENT, 1);

export const anEvent = (overrides = {}) => createWeddingEvent({ id: EVENT_ID, ownerId: OWNER, name: 'Test wedding', createdAt: T0, ...overrides });
export const aFamily = (n, overrides = {}) => createFamily({ id: id(ID_PREFIX.FAMILY, n), eventId: EVENT_ID, name: `Family ${n}`, createdAt: T0, ...overrides });
export const aGuest = (n, overrides = {}) => createGuest({ id: id(ID_PREFIX.GUEST, n), eventId: EVENT_ID, firstName: `Guest${n}`, createdAt: T0, ...overrides });
export const aTable = (n, overrides = {}) => createTable({ id: id(ID_PREFIX.TABLE, n), eventId: EVENT_ID, label: `Table ${n}`, createdAt: T0, ...overrides });
export const aRelationship = (a, b, overrides = {}) =>
  createRelationship({ eventId: EVENT_ID, guestIdA: id(ID_PREFIX.GUEST, a), guestIdB: id(ID_PREFIX.GUEST, b), type: 'FRIEND', createdAt: T0, ...overrides });
export const aJob = (n, overrides = {}) => createOptimizationJob({ id: id(ID_PREFIX.JOB, n), eventId: EVENT_ID, ownerId: OWNER, createdAt: T0, ...overrides });
export const aPlan = (n, overrides = {}) =>
  createSeatingPlan({ id: id(ID_PREFIX.PLAN, n), eventId: EVENT_ID, jobId: id(ID_PREFIX.JOB, n), inputDataVersion: 1, createdAt: T0, ...overrides });
export const anImport = (n, overrides = {}) => createImportJob({ id: id(ID_PREFIX.IMPORT, n), eventId: EVENT_ID, createdAt: T0, ...overrides });
export const aHistoryEntry = (n, overrides = {}) =>
  createHistoryEntry({ id: id(ID_PREFIX.HISTORY, n), eventId: EVENT_ID, actorId: OWNER, action: HISTORY_ACTION.RSVP_UPDATED, summary: `Entry ${n}`, createdAt: T0, ...overrides });

export const anAssignment = (plan, n, overrides = {}) =>
  createSeatAssignment({
    planId: plan.id,
    eventId: plan.eventId,
    guestId: id(ID_PREFIX.GUEST, n),
    tableId: id(ID_PREFIX.TABLE, 1),
    seatNumber: n,
    explanations: [{ code: 'FAMILY_COHESION', message: `Sits with family member ${n}.` }],
    explanationSummary: `Guest ${n} sits with their family.`,
    updatedAt: T0,
    ...overrides,
  });

export const A_VALID_SUMMARY = { isValid: true, violationCount: 0, confirmedCount: 3, seatedCount: 3, validatedAtDataVersion: 1 };

/** Stage, write and verify a plan, so that it is a `DRAFT`. */
export async function storeDraft(repositories, n, { assignments = 3, ...overrides } = {}) {
  const plan = aPlan(n, { expectedAssignmentCount: assignments, ...overrides });
  const header = await repositories.plans.stageHeader(plan);
  await repositories.plans.stageAssignments(plan.id, Array.from({ length: assignments }, (_, i) => anAssignment(plan, i + 1)));
  return repositories.plans.promoteToDraft(header, { validationSummary: A_VALID_SUMMARY, now: T1 });
}

/** Activation input for a stored draft. */
export const activationOf = (plan, overrides = {}) => ({
  eventId: plan.eventId,
  planId: plan.id,
  planVersion: plan.version,
  fromStatuses: [PLAN_STATUS.DRAFT],
  previousPlanId: null,
  validatedDataVersion: 1,
  validationSummary: A_VALID_SUMMARY,
  history: aHistoryEntry(900, { action: HISTORY_ACTION.PLAN_ACTIVATED, planId: plan.id }),
  now: T1,
  ...overrides,
});

/**
 * The same table, with chosen methods replaced. A replacement receives the original as first argument.
 * @param {object} table
 * @param {Record<string, (original: Function, ...args: Array<unknown>) => unknown>} replacements
 */
export const intercept = (table, replacements) => ({
  ...table,
  ...Object.fromEntries(Object.entries(replacements).map(([name, replacement]) => [name, (...args) => replacement(table[name], ...args)])),
});
