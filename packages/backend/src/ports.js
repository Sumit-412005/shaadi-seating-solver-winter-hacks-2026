import { InternalInvariantError } from '@shaadi/domain';

/**
 * What the services need from the outside (`ARCHITECTURE.md` §2.1). `@shaadi/persistence` implements the
 * repositories on DynamoDB and, for tests and local development, in memory.
 *
 * Methods that change an entity take it as it was read: its `version` is the expected one, and they reject
 * with a `ConflictError` when the stored entity has moved on. `now` is an ISO timestamp.
 *
 * @typedef {{ limit: number, cursor?: string|null }} PageRequest
 * @typedef {{ event: object, families: Array<object>, guests: Array<object>, relationships: Array<object>, tables: Array<object> }} Snapshot
 *
 * @typedef {Object} EventRepository
 * @property {(eventId: string) => Promise<object|null>} get  In any status.
 * @property {(event: object) => Promise<object>} create
 * @property {(ownerId: string, page: PageRequest) => Promise<{ items: Array<object>, nextCursor: string|null }>} listByOwner
 * @property {(event: object, changes: object, options: { now: string }) => Promise<object>} update
 * @property {(eventId: string) => Promise<{ families: number, guests: number, relationships: number, tables: number }>} countEntities
 * @property {(eventId: string) => Promise<Snapshot|null>} loadSnapshot  One consistent state of the seating input.
 * @property {(eventId: string, options: { now: string }) => Promise<object>} markDeleting
 * @property {(eventId: string) => Promise<{ deletedItems: number }>} purge
 *
 * @typedef {Object} EntityReader
 * @property {(eventId: string, id: string) => Promise<object|null>} get
 * @property {(eventId: string) => Promise<Array<object>>} listAll
 * @property {(eventId: string) => Promise<number>} count
 *
 * @typedef {EntityReader & {
 *   create: (family: object, options: { now: string }) => Promise<object>,
 *   update: (family: object, changes: object, options: { now: string }) => Promise<object>,
 *   changeMembers: (family: object, members: { join: Array<object>, leave: Array<object> }, options: { now: string }) => Promise<Array<object>>,
 *   remove: (eventId: string, familyId: string, options: { now: string }) => Promise<{ unlinkedGuestIds: Array<string> }>
 * }} FamilyRepository
 *
 * @typedef {EntityReader & {
 *   create: (guest: object, options: { now: string }) => Promise<object>,
 *   update: (guest: object, changes: object, options: { now: string, history?: object|null }) => Promise<object>,
 *   updateRsvpBatch: (eventId: string, updates: Array<{ guest: object, rsvpStatus: string }>, options: { now: string, history: object }) => Promise<Array<object>>,
 *   remove: (eventId: string, guestId: string, options: { now: string }) => Promise<{ deletedRelationshipIds: Array<string> }>
 * }} GuestRepository
 *
 * @typedef {EntityReader & {
 *   create: (relationship: object, options: { now: string }) => Promise<object>,
 *   update: (relationship: object, changes: object, options: { now: string }) => Promise<object>,
 *   remove: (relationship: object, options: { now: string }) => Promise<void>
 * }} RelationshipRepository
 *
 * @typedef {EntityReader & {
 *   create: (table: object, options: { now: string }) => Promise<object>,
 *   update: (table: object, changes: object, options: { now: string }) => Promise<object>,
 *   remove: (table: object, options: { now: string, unusedBy?: { activePlanId: string|null, planVersion: number|null } }) => Promise<void>
 * }} TableRepository
 *
 * @typedef {Object} PlanRepository
 * @property {(eventId: string, planId: string) => Promise<object|null>} get
 * @property {(eventId: string, page: PageRequest) => Promise<{ items: Array<object>, nextCursor: string|null }>} listNewestFirst
 * @property {(planId: string) => Promise<Array<object>>} getAssignments
 * @property {(plan: object) => Promise<object>} stageHeader
 * @property {(planId: string, assignments: Array<object>) => Promise<void>} stageAssignments
 * @property {(plan: object, options: { validationSummary: object, now: string }) => Promise<object>} promoteToDraft
 * @property {(eventId: string, planId: string, options: { now: string }) => Promise<object|null>} abandon
 * @property {(activation: object) => Promise<object>} activate
 * @property {(plan: object, adjustment: object) => Promise<object>} saveAdjustment
 * @property {(planId: string) => Promise<void>} deleteAssignments
 *
 * @typedef {Object} JobRepository
 * @property {(eventId: string, jobId: string) => Promise<object|null>} get
 * @property {(eventId: string, page: PageRequest) => Promise<{ items: Array<object>, nextCursor: string|null }>} listNewestFirst
 * @property {(job: object) => Promise<object>} create
 * @property {(eventId: string, jobId: string, step: { from: Array<string>, to: string, changes?: object, now: string }) => Promise<object>} advance
 * @property {(eventId: string, jobId: string, result: object) => Promise<object>} finish
 *
 * @typedef {Object} ImportRepository
 * @property {(eventId: string, importId: string) => Promise<object|null>} get
 * @property {(importJob: object, options: { now: string }) => Promise<{ importJob: object, isNew: boolean }>} begin
 * @property {(importJob: object, options: { now: string }) => Promise<object>} resume
 * @property {(entityType: string, entities: Array<object>) => Promise<{ failedIds: Set<string> }>} writeEntities
 * @property {(importJob: object, options: { history: object, now: string }) => Promise<object>} finish
 *
 * @typedef {Object} HistoryRepository
 * @property {(eventId: string, page: PageRequest) => Promise<{ items: Array<object>, nextCursor: string|null }>} listNewestFirst
 *
 * @typedef {Object} Repositories
 * @property {EventRepository} events
 * @property {FamilyRepository} families
 * @property {GuestRepository} guests
 * @property {RelationshipRepository} relationships
 * @property {TableRepository} tables
 * @property {PlanRepository} plans
 * @property {JobRepository} jobs
 * @property {ImportRepository} imports
 * @property {HistoryRepository} history
 *
 * Starts the optimization workflow of a stored job and returns without waiting for it. Step Functions in
 * AWS (`aws/ports.js`), `local/localWorkflow.js` in development.
 * @typedef {{ start: (input: { eventId: string, jobId: string }) => Promise<void> }} WorkflowStarter
 *
 * Requests the deletion of all records of an event in status `DELETING`, without waiting for it.
 * @typedef {{ request: (eventId: string) => Promise<void> }} CleanupRequester
 */

const READER = ['get', 'listAll', 'count'];

const REPOSITORY_METHODS = Object.freeze({
  events: ['get', 'create', 'listByOwner', 'update', 'countEntities', 'loadSnapshot', 'markDeleting', 'purge'],
  families: [...READER, 'create', 'update', 'changeMembers', 'remove'],
  guests: [...READER, 'create', 'update', 'updateRsvpBatch', 'remove'],
  relationships: [...READER, 'create', 'update', 'remove'],
  tables: [...READER, 'create', 'update', 'remove'],
  plans: ['get', 'listNewestFirst', 'getAssignments', 'stageHeader', 'stageAssignments', 'promoteToDraft', 'abandon', 'activate', 'saveAdjustment', 'deleteAssignments'],
  jobs: ['get', 'listNewestFirst', 'create', 'advance', 'finish'],
  imports: ['get', 'begin', 'resume', 'writeEntities', 'finish'],
  history: ['listNewestFirst'],
});

/**
 * Fail when the application is put together, not on the first request that needs the missing part.
 * @param {string} name
 * @param {object|undefined} port
 * @param {Array<string>} methods
 */
export function assertPort(name, port, methods) {
  const missing = methods.filter((method) => typeof port?.[method] !== 'function');
  if (missing.length > 0) throw new InternalInvariantError(`The port "${name}" lacks: ${missing.join(', ')}.`);
}

/** @param {Repositories} repositories */
export function assertRepositories(repositories) {
  for (const [name, methods] of Object.entries(REPOSITORY_METHODS)) assertPort(name, repositories?.[name], methods);
}
