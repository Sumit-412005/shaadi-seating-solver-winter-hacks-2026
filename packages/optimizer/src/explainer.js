import { EXPLANATION_TAG } from '@shaadi/domain';

/**
 * Generic fallback for guests without a specific reason (`ADR-014`). The text must be true for every
 * guest who gets it, including one whose preference was missed or whom a conflict kept elsewhere: it
 * states only what the `validatePlan` postcondition guarantees and names no reason.
 */
const GENERAL_CLAUSE = 'seat meets all required seating rules; no more specific reason was identified';

/**
 * One sentence from one or more clauses: capital first letter, clauses separated by "; ", final period.
 * @param {...string} clauses
 * @returns {string}
 */
function sentence(...clauses) {
  const text = clauses.join('; ');
  return `${text[0].toUpperCase()}${text.slice(1)}.`;
}

/**
 * Phase 4 — structured explanations and a one-sentence summary per assignment (`FR-13`, `AC-14`,
 * `ARCHITECTURE.md` §8.6), using only the domain's `EXPLANATION_TAG` values. Tags appear in a fixed
 * order. Every guest gets at least one: when no specific tag applies, the only entry is
 * `GENERAL_PLACEMENT`.
 *
 * Each reason is written once, as a clause. Its tag's message is that clause as a sentence, and the
 * summary is all clauses of the guest, in tag order, as one sentence (`ADR-015`). So a summary never
 * says more, or less, than the tags.
 *
 * @param {import('./model.js').SolverModel} model
 * @param {Int32Array|Array<number>} tableOf
 * @param {Int32Array} seatOf
 * @param {{ familyNameById: Map<string, string>, hasBaseline: boolean }} options
 * @returns {{ explanations: Array<Array<{ code: string, message: string }>>, summaries: Array<string|null> }}
 *   Both indexed by guest. A guest without a table (`tableOf[g] < 0`, never in optimizer output) gets
 *   `[]` and `null`.
 */
export function buildExplanations(model, tableOf, seatOf, { familyNameById, hasBaseline }) {
  const { G, T } = model;
  const famAtTable = new Int32Array(model.F * T);
  for (let g = 0; g < G; g++) {
    const f = model.family[g];
    if (f >= 0 && tableOf[g] >= 0) famAtTable[f * T + tableOf[g]] += 1;
  }

  const explanations = new Array(G);
  const summaries = new Array(G);
  for (let g = 0; g < G; g++) {
    const t = tableOf[g];
    if (t < 0) {
      explanations[g] = [];
      summaries[g] = null;
      continue;
    }
    const table = model.tables[t];
    const guest = model.guests[g];
    const items = [];
    const clauses = [];
    const explain = (code, clause) => {
      items.push({ code, message: sentence(clause) });
      clauses.push(clause);
    };

    if (model.locked[g]) explain(EXPLANATION_TAG.LOCKED_BY_PLANNER, 'seat locked by the planner');
    if (model.isWarm[g]) {
      explain(EXPLANATION_TAG.WARM_ZONE_REQUIRED, `requires warm seating; placed at WARM table ${table.label}`);
    }
    if (model.isWc[g]) {
      explain(EXPLANATION_TAG.WHEELCHAIR_SEAT_ASSIGNED, `requires wheelchair access; placed in wheelchair seat ${seatOf[g]}`);
    }
    const f = model.family[g];
    if (f >= 0) {
      const together = famAtTable[f * T + t];
      if (together >= 2) {
        const name = familyNameById.get(guest.familyId) ?? 'family';
        explain(EXPLANATION_TAG.FAMILY_COHESION, `seated with ${together - 1} of ${model.famK[f] - 1} other ${name} members`);
      }
    }
    const fi = model.friendIdx[g];
    let friendsHere = 0;
    for (let k = 0; k < fi.length; k++) if (tableOf[fi[k]] === t) friendsHere += 1;
    if (friendsHere > 0) {
      explain(EXPLANATION_TAG.FRIEND_GROUP, `seated with ${friendsHere} friend${friendsHere === 1 ? '' : 's'} at this table`);
    }
    if (model.prefZone[g] >= 0 && model.zone[t] === model.prefZone[g]) {
      explain(EXPLANATION_TAG.PREFERRED_ZONE_MATCH, `seated in the preferred ${table.zone} zone`);
    }
    if (hasBaseline && model.inR[g] && model.baseTable[g] === t) {
      const sameSeat = model.baseSeat[g] === seatOf[g];
      explain(
        EXPLANATION_TAG.PRESERVED_FROM_PREVIOUS_PLAN,
        sameSeat ? 'kept at the same table and seat as the previous plan' : 'kept at the same table as the previous plan',
      );
    }
    if (items.length === 0) explain(EXPLANATION_TAG.GENERAL_PLACEMENT, GENERAL_CLAUSE);

    explanations[g] = items;
    summaries[g] = sentence(...clauses);
  }
  return { explanations, summaries };
}
