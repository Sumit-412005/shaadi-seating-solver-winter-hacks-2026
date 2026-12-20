import { HARD_CONSTRAINT_ID, RELATION_TYPE, VIOLATION_CODE, compareIds } from '@shaadi/domain';
import { makeViolation } from '../violations.js';

export const hc02Conflicts = Object.freeze({
  id: HARD_CONSTRAINT_ID.HC_02,
  codes: Object.freeze([VIOLATION_CODE.CONFLICT_SAME_TABLE]),
  description: 'Guests with a CONFLICT relationship must never share a table.',

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @returns {Array<import('../violations.js').ConstraintViolation>}
   */
  checkPlan(ctx) {
    const violations = [];
    for (const rel of ctx.snapshot.relationships) {
      if (rel.type !== RELATION_TYPE.CONFLICT) continue;
      const listA = ctx.assignmentsByGuest.get(rel.guestIdA);
      const listB = ctx.assignmentsByGuest.get(rel.guestIdB);
      if (!listA || !listB) continue;

      const tablesA = new Set(listA.filter((a) => ctx.tablesById.has(a.tableId)).map((a) => a.tableId));
      const sharedTables = new Set();
      for (const bAssign of listB) {
        if (tablesA.has(bAssign.tableId)) {
          sharedTables.add(bAssign.tableId);
        }
      }

      for (const tableId of [...sharedTables].sort(compareIds)) {
        const table = ctx.tablesById.get(tableId);
        violations.push(
          makeViolation({
            constraintId: HARD_CONSTRAINT_ID.HC_02,
            code: VIOLATION_CODE.CONFLICT_SAME_TABLE,
            tableId,
            guestIds: [rel.guestIdA, rel.guestIdB],
            message: `Conflicting guests "${rel.guestIdA}" and "${rel.guestIdB}" are both seated at table "${table?.label ?? tableId}".`,
          }),
        );
      }
    }
    return violations;
  },

  /**
   * @param {import('../context.js').ValidationContext} ctx
   * @param {{ guestId: string, toTableId: string, tableGuestIds: Array<string> }} move
   * @returns {import('../violations.js').ConstraintViolation | null}
   */
  checkMove(ctx, move) {
    const conflicts = ctx.conflictsByGuest.get(move.guestId);
    if (!conflicts || conflicts.size === 0) return null;

    for (const otherId of move.tableGuestIds) {
      if (conflicts.has(otherId)) {
        const table = ctx.tablesById.get(move.toTableId);
        return makeViolation({
          constraintId: HARD_CONSTRAINT_ID.HC_02,
          code: VIOLATION_CODE.CONFLICT_SAME_TABLE,
          tableId: move.toTableId,
          guestIds: [move.guestId, otherId],
          message: `Guest "${move.guestId}" conflicts with "${otherId}" at table "${table?.label ?? move.toTableId}".`,
        });
      }
    }
    return null;
  },
});
