/** Server-side maxima for optimizer budgets. A larger request is reduced to them (`ARCHITECTURE.md` §6.2). */
export const BUDGET_MAXIMA = Object.freeze({
  restarts: 10,
  iterationsPerRestart: 500_000,
  incrementalIterations: 200_000,
  plateauIterations: 200_000,
  maxRepairSteps: 20_000,
});

/** Largest request body in bytes. Only the import endpoint accepts more than the default. */
export const MAX_BODY_BYTES = 64 * 1024;
export const MAX_IMPORT_BODY_BYTES = 1024 * 1024;

/** Page sizes of the lists that grow without a limit: events, plans, jobs and history. */
export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;

/** Guests that one request can add to or remove from a family. */
export const MAX_MEMBER_CHANGES = 50;

/** Size limits of stored reports, far below DynamoDB's 400 KB per item (`ARCHITECTURE.md` §11.2). */
export const MAX_REPORT_BYTES = 64 * 1024;
export const MAX_HISTORY_DETAILS_BYTES = 32 * 1024;

/** Rows listed in an import error response, and failures stored with an import. The totals are always exact. */
export const MAX_LISTED_ROWS = 200;
