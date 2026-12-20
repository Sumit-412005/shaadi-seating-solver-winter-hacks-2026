import { HARD_CONSTRAINT_ID, compareIds } from '@shaadi/domain';

const CONSTRAINT_ORDER = new Map([
  [HARD_CONSTRAINT_ID.HC_01, 1],
  [HARD_CONSTRAINT_ID.HC_02, 2],
  [HARD_CONSTRAINT_ID.HC_03, 3],
  [HARD_CONSTRAINT_ID.HC_04, 4],
  [HARD_CONSTRAINT_ID.HC_05, 5],
  [HARD_CONSTRAINT_ID.HC_06, 6],
  [HARD_CONSTRAINT_ID.HC_07, 7],
]);

/**
 * @typedef {Object} ConstraintViolation
 * @property {string} constraintId
 * @property {string} code
 * @property {string} message
 * @property {Array<string>} guestIds
 * @property {string|null} tableId
 * @property {number|null} seatNumber
 */

/**
 * Construct a normalized ConstraintViolation object with deterministically sorted guestIds.
 * @param {{
 *   constraintId: string,
 *   code: string,
 *   message: string,
 *   guestIds?: Array<string>,
 *   tableId?: string|null,
 *   seatNumber?: number|null
 * }} input
 * @returns {ConstraintViolation}
 */
export function makeViolation({
  constraintId,
  code,
  message,
  guestIds = [],
  tableId = null,
  seatNumber = null,
}) {
  return {
    constraintId,
    code,
    message,
    guestIds: [...guestIds].sort(compareIds),
    tableId: tableId ?? null,
    seatNumber: seatNumber ?? null,
  };
}

/**
 * Build a stable unique string key for a ConstraintViolation.
 * @param {ConstraintViolation} violation
 * @returns {string}
 */
export function violationKey(violation) {
  const t = violation.tableId === null || violation.tableId === undefined ? 'null' : violation.tableId;
  const s = violation.seatNumber === null || violation.seatNumber === undefined ? 'null' : String(violation.seatNumber);
  const g = (violation.guestIds ?? []).join(',');
  return `${violation.constraintId}|${violation.code}|${t}|${s}|${g}`;
}

/**
 * Return a new array of violations sorted deterministically by constraintId, code, tableId, seatNumber, guestIds.
 * @param {Array<ConstraintViolation>} violations
 * @returns {Array<ConstraintViolation>}
 */
export function sortViolations(violations = []) {
  return [...violations].sort((a, b) => {
    const ca = CONSTRAINT_ORDER.get(a.constraintId) ?? 99;
    const cb = CONSTRAINT_ORDER.get(b.constraintId) ?? 99;
    if (ca !== cb) return ca - cb;

    const byCode = compareIds(a.code ?? '', b.code ?? '');
    if (byCode !== 0) return byCode;

    if (a.tableId !== b.tableId) {
      if (a.tableId === null) return -1;
      if (b.tableId === null) return 1;
      const byTable = compareIds(a.tableId, b.tableId);
      if (byTable !== 0) return byTable;
    }

    if (a.seatNumber !== b.seatNumber) {
      if (a.seatNumber === null) return -1;
      if (b.seatNumber === null) return 1;
      return a.seatNumber - b.seatNumber;
    }

    return compareIds((a.guestIds ?? []).join(','), (b.guestIds ?? []).join(','));
  });
}
