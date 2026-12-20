import { isPlanStale } from '@shaadi/domain';

/** An event as the API returns it: without its owner (always the caller) and its internal plan counter. */
export const eventView = ({ ownerId: _ownerId, planCounter: _planCounter, ...event }) => event;

/** A job without its owner, and without the ARN of its execution, which names the AWS account. */
export const jobView = ({ ownerId: _ownerId, executionArn: _executionArn, ...job }) => job;

/** An import without the fingerprint of its document. */
export const importView = ({ documentHash: _documentHash, ...importJob }) => importJob;

/**
 * A plan with its staleness, which depends on the event (`ADR-010`).
 * @param {import('@shaadi/domain').SeatingPlan} plan
 * @param {import('@shaadi/domain').WeddingEvent} event
 */
export const planView = (plan, event) => ({ ...plan, isStale: isPlanStale(plan, event) });
