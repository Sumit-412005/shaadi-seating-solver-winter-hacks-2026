import { ConflictError, ENTITY_TYPE, EVENT_STATUS, JOB_STATUS, PLAN_STATUS, isTerminalJobStatus } from '@shaadi/domain';
import { SK_PREFIX, eventKey, fromItem, jobKey, planKey } from '../keys.js';
import { equals, isOneOf } from '../table/actions.js';
import { activationActions, appendHistory, commit, eventNotFound } from '../transactions.js';
import { createEntityStore } from './entityStore.js';

const OPEN_STATUSES = Object.values(JOB_STATUS).filter((status) => !isTerminalJobStatus(status));

/**
 * Optimization jobs. A job only moves forward, and every step can be repeated: Step Functions may run a
 * task twice (`ARCHITECTURE.md` §11.3).
 * @param {import('../table/actions.js').TableGateway} table
 */
export function createJobRepository(table) {
  const jobs = createEntityStore(table, { type: ENTITY_TYPE.JOB, label: 'Optimization job', skPrefix: SK_PREFIX.JOB, keyOf: jobKey });

  const explainStatus = (eventId, jobId) => async () => {
    const current = await jobs.get(eventId, jobId);
    if (!current) return jobs.notFound(jobId);
    return new ConflictError(`The optimization job is already ${current.status}.`, {
      code: 'JOB_STATUS_CONFLICT',
      details: { entityType: ENTITY_TYPE.JOB, entityId: jobId, currentStatus: current.status },
    });
  };

  return {
    get: jobs.get,
    listNewestFirst: jobs.listNewestFirst,

    async create(job) {
      await commit(table, [
        { kind: 'check', key: eventKey(job.eventId), condition: equals('status', EVENT_STATUS.ACTIVE), onConditionFailed: () => eventNotFound(job.eventId) },
        jobs.createAction(job),
      ]);
      return job;
    },

    /**
     * Change an open job. `from` lists the statuses the step may start in; including `to` makes the step
     * repeatable.
     * @param {string} eventId
     * @param {string} jobId
     * @param {{ from: Array<string>, to: string, changes?: object, now: string }} step
     * @returns {Promise<import('@shaadi/domain').OptimizationJob>}
     */
    async advance(eventId, jobId, { from, to, changes = {}, now }) {
      const item = await commit(table, [
        {
          kind: 'update',
          key: jobKey(eventId, jobId),
          set: { ...changes, status: to, updatedAt: now },
          condition: isOneOf('status', from),
          onConditionFailed: explainStatus(eventId, jobId),
        },
      ]);
      return fromItem(item);
    },

    /**
     * Give a job its final status, in one transaction with what depends on it (§5.4): the check that its
     * plan is a `DRAFT`, or the activation of that plan, and the history entries. A job that is already
     * finished stays as it is.
     *
     * @param {string} eventId
     * @param {string} jobId
     * @param {{
     *   status: string, changes?: object, draftPlanId?: string|null,
     *   activation?: Parameters<typeof activationActions>[1]|null,
     *   history?: Array<import('@shaadi/domain').HistoryEntry>, now: string
     * }} result
     * @returns {Promise<import('@shaadi/domain').OptimizationJob>}
     */
    async finish(eventId, jobId, { status, changes = {}, draftPlanId = null, activation = null, history = [], now }) {
      const planActions = activation
        ? activationActions(table, activation)
        : draftPlanId
          ? [
              {
                kind: 'check',
                key: planKey(eventId, draftPlanId),
                condition: equals('status', PLAN_STATUS.DRAFT),
                onConditionFailed: () => new ConflictError('The plan of the job is not a draft.', { details: { entityType: ENTITY_TYPE.PLAN, entityId: draftPlanId } }),
              },
            ]
          : [];
      try {
        await commit(table, [
          ...planActions,
          {
            kind: 'update',
            key: jobKey(eventId, jobId),
            set: { ...changes, status, updatedAt: now },
            condition: isOneOf('status', OPEN_STATUSES),
            onConditionFailed: explainStatus(eventId, jobId),
          },
          ...history.map(appendHistory),
        ]);
      } catch (error) {
        // Either this is a repetition, or the transaction went through although its answer got lost.
        const current = await jobs.get(eventId, jobId);
        if (current && isTerminalJobStatus(current.status)) return current;
        throw error;
      }
      return jobs.get(eventId, jobId);
    },
  };
}
