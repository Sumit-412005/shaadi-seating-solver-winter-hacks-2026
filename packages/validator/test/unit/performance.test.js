import { describe, expect, it } from 'vitest';
import {
  FEASIBILITY_WARNING_CODE,
  generateSampleWedding,
} from '@shaadi/domain';
import {
  checkFeasibility,
  scorePlan,
  validateAdjustment,
  validatePlan,
} from '../../src/index.js';
import { makeTestAssignment } from '../helpers/builders.js';

function buildNaivePlan(sample) {
  const confirmed = sample.guests.filter((g) => g.rsvpStatus === 'CONFIRMED');
  const assignments = [];
  let gIdx = 0;
  for (const table of sample.tables) {
    for (let seat = 1; seat <= table.capacity && gIdx < confirmed.length; seat++) {
      assignments.push(
        makeTestAssignment({
          eventId: sample.event.id,
          guestId: confirmed[gIdx++].id,
          table,
          seatNumber: seat,
        }),
      );
    }
  }
  return assignments;
}

describe('400-guest sample wedding validator integration & determinism', () => {
  it('verifies default 400-guest sample wedding is FEASIBLE with expected warm preference warning', () => {
    const sample = generateSampleWedding({ seed: 20261218 });
    const feasibility = checkFeasibility({ snapshot: sample });

    expect(feasibility.outcome).toBe('FEASIBLE');
    expect(feasibility.feasible).toBe(true);
    expect(feasibility.blockers).toEqual([]);
    expect(
      feasibility.warnings.some(
        (w) => w.code === FEASIBILITY_WARNING_CODE.WARM_PREFERENCE_DEMAND_EXCEEDS_SUPPLY,
      ),
    ).toBe(true);
  });

  it('runs checkFeasibility, validatePlan, scorePlan, and validateAdjustment deterministically within loose bounds', () => {
    const sample = generateSampleWedding({ seed: 20261218 });
    const assignments = buildNaivePlan(sample);

    const t0 = performance.now();
    const f1 = checkFeasibility({ snapshot: sample });
    const f2 = checkFeasibility({ snapshot: sample });
    const v1 = validatePlan({ snapshot: sample, assignments });
    const v2 = validatePlan({ snapshot: sample, assignments });
    const s1 = scorePlan({ snapshot: sample, assignments });
    const adj = validateAdjustment({
      snapshot: sample,
      assignments,
      adjustment: {
        type: 'TOGGLE_LOCK',
        guestId: assignments[0].guestId,
        isLocked: true,
      },
    });
    const elapsedMs = performance.now() - t0;

    expect(f1).toEqual(f2);
    expect(v1).toEqual(v2);
    expect(v1.scoreBreakdown).toEqual(s1);
    expect(adj.errors).toEqual([]);
    expect(elapsedMs).toBeLessThan(2000);
  });
});
