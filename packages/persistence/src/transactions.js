import { ACTIVATABLE_PLAN_STATUSES, ConflictError, ENTITY_TYPE, EVENT_STATUS, InternalInvariantError, NotFoundError, PLAN_STATUS } from '@shaadi/domain';
import { eventKey, fromItem, historyKey, planKey, toItem } from './keys.js';
import { ConditionFailedError, WriteContentionError, actionKey, allOf, equals, isOneOf } from './table/actions.js';

/** Verified `TransactWriteItems` limit (`ARCHITECTURE.md` §5.4). */
export const MAX_TRANSACTION_ACTIONS = 100;

/**
 * DynamoDB rejects a transaction with more than 100 actions, or with two actions on one item. Checking it
 * here makes both a programming error that every test run sees.
 * @param {Array<import('./table/actions.js').WriteAction>} actions
 */
export function assertTransaction(actions) {
  if (!Array.isArray(actions) || actions.length === 0) {
    throw new InternalInvariantError('A transaction needs at least one action.');
  }
  if (actions.length > MAX_TRANSACTION_ACTIONS) {
    throw new InternalInvariantError(`A transaction has at most ${MAX_TRANSACTION_ACTIONS} actions (got ${actions.length}).`);
  }
  const seen = new Set();
  for (const action of actions) {
    const { PK, SK } = actionKey(action);
    const id = `${PK} ${SK}`;
    if (seen.has(id)) throw new InternalInvariantError('A transaction cannot target the same item twice.', { PK, SK });
    seen.add(id);
  }
}

/**
 * Write one or more actions, all or nothing, and translate a failed condition into the domain error that
 * the action itself names. When several conditions fail, the first action in the list decides, so callers
 * put the event first ("the event is gone" matters more than "the guest changed").
 *
 * @param {import('./table/actions.js').TableGateway} table
 * @param {Array<import('./table/actions.js').WriteAction>} actions
 * @param {{ explain?: (failed: Array<import('./table/actions.js').WriteAction>) => Error|undefined|Promise<Error|undefined> }} [options]
 *   `explain` sees every failed action and may return one error for all of them.
 * @returns {Promise<object|null>} The new item for a single update, otherwise `null`.
 */
export async function commit(table, actions, { explain } = {}) {
  assertTransaction(actions);
  try {
    if (actions.length === 1) return await table.write(actions[0]);
    await table.transact(actions);
    return null;
  } catch (error) {
    if (error instanceof WriteContentionError) {
      throw new ConflictError('Another change to this event is being saved. Reload and try again.');
    }
    if (!(error instanceof ConditionFailedError)) throw error;
    const failed = error.failedIndexes.map((i) => actions[i]);
    throw (await explain?.(failed)) ?? (await failed[0].onConditionFailed?.()) ?? error;
  }
}

/** Raised when the event moved on between a read and the transaction built on it; see `retryOnEventChange`. */
export class EventChangedError extends Error {
  constructor() {
    super('The event data changed in the meantime.');
    this.name = 'EventChangedError';
  }
}

/**
 * Run a read-then-write operation again when the event changed in between. Nothing has been written by a
 * failed attempt, so repeating it is safe.
 * @template T
 * @param {() => Promise<T>} operation
 * @param {number} [attempts]
 * @returns {Promise<T>}
 */
export async function retryOnEventChange(operation, attempts = 4) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (!(error instanceof EventChangedError)) throw error;
      if (attempt >= attempts) throw new ConflictError('The event data keeps changing. Reload and try again.');
    }
  }
}

/**
 * An event that is being deleted counts as not found (§5.8).
 * @param {string} eventId
 * @returns {NotFoundError}
 */
export const eventNotFound = (eventId) => new NotFoundError('Event not found.', { entityType: ENTITY_TYPE.EVENT, entityId: eventId });

/**
 * The event, if it exists and is not being deleted.
 * @param {import('./table/actions.js').TableGateway} table
 * @param {string} eventId
 * @returns {Promise<import('@shaadi/domain').WeddingEvent>}
 */
export async function readActiveEvent(table, eventId) {
  const event = fromItem(await table.get(eventKey(eventId)));
  if (event?.status !== EVENT_STATUS.ACTIVE) throw eventNotFound(eventId);
  return event;
}

/**
 * Why a condition on the event item failed: the event is gone (or being deleted), or it has moved on.
 * @param {import('./table/actions.js').TableGateway} table
 * @param {string} eventId
 * @param {(event: object) => Error} whenChanged
 * @returns {Promise<Error>}
 */
export async function explainEventCondition(table, eventId, whenChanged) {
  const event = await table.get(eventKey(eventId));
  return event?.status === EVENT_STATUS.ACTIVE ? whenChanged(event) : eventNotFound(eventId);
}

/**
 * Count one change of seating input (`ADR-010`): part of every transaction that changes a guest, family,
 * table or relationship, so a plan can never look fresh when its input has changed.
 *
 * @param {import('./table/actions.js').TableGateway} table
 * @param {string} eventId
 * @param {{ now: string, expectedDataVersion?: number, expectedActivePlanId?: string|null }} options
 *   With an expectation, the transaction fails with `EventChangedError` when the event has moved on.
 * @returns {import('./table/actions.js').WriteAction}
 */
export function bumpDataVersion(table, eventId, { now, expectedDataVersion, expectedActivePlanId }) {
  return {
    kind: 'update',
    key: eventKey(eventId),
    set: { updatedAt: now },
    add: { dataVersion: 1 },
    condition: allOf(
      equals('status', EVENT_STATUS.ACTIVE),
      ...(expectedDataVersion === undefined ? [] : [equals('dataVersion', expectedDataVersion)]),
      ...(expectedActivePlanId === undefined ? [] : [equals('activePlanId', expectedActivePlanId)]),
    ),
    onConditionFailed: () => explainEventCondition(table, eventId, () => new EventChangedError()),
  };
}

/**
 * @param {import('@shaadi/domain').HistoryEntry} entry
 * @returns {import('./table/actions.js').WriteAction}
 */
export function appendHistory(entry) {
  return { kind: 'put', item: toItem(ENTITY_TYPE.HISTORY, historyKey(entry.eventId, entry.id), entry) };
}

/**
 * The activation actions of §5.4: the event points to the new plan, the new plan becomes `ACTIVE` and the
 * previous one `ARCHIVED`. Conditions: the data is still the version the plan was validated against, the
 * active plan is still the one the caller saw, and the plan is still the one that was validated.
 *
 * @param {import('./table/actions.js').TableGateway} table
 * @param {{
 *   eventId: string, planId: string, planVersion: number, fromStatuses: Array<string>,
 *   previousPlanId: string|null, validatedDataVersion: number, validationSummary: object, now: string
 * }} activation
 * @returns {Array<import('./table/actions.js').WriteAction>}
 */
export function activationActions(table, { eventId, planId, planVersion, fromStatuses, previousPlanId, validatedDataVersion, validationSummary, now }) {
  // Whatever a caller asks for: STAGING and ABANDONED plans never become active (`ADR-008`).
  if (fromStatuses.length === 0 || !fromStatuses.every((status) => ACTIVATABLE_PLAN_STATUSES.has(status))) {
    throw new InternalInvariantError('A plan cannot be activated from this status.', { fromStatuses });
  }
  const changed = () => new ConflictError('The event or its active plan changed while the plan was being activated. Reload and try again.', { details: { eventId, planId } });
  return [
    {
      kind: 'update',
      key: eventKey(eventId),
      set: { activePlanId: planId, updatedAt: now },
      condition: allOf(
        equals('status', EVENT_STATUS.ACTIVE),
        equals('dataVersion', validatedDataVersion),
        equals('activePlanId', previousPlanId),
      ),
      onConditionFailed: () => explainEventCondition(table, eventId, changed),
    },
    {
      kind: 'update',
      key: planKey(eventId, planId),
      set: { status: PLAN_STATUS.ACTIVE, validationSummary, updatedAt: now },
      condition: allOf(isOneOf('status', fromStatuses), equals('version', planVersion)),
      onConditionFailed: changed,
    },
    ...(previousPlanId === null
      ? []
      : [
          {
            kind: 'update',
            key: planKey(eventId, previousPlanId),
            set: { status: PLAN_STATUS.ARCHIVED, updatedAt: now },
            condition: equals('status', PLAN_STATUS.ACTIVE),
            onConditionFailed: changed,
          },
        ]),
  ];
}
