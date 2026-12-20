import os from 'node:os';
import { performance } from 'node:perf_hooks';
import {
  RSVP_STATUS,
  createSeatAssignment,
  deriveSlotType,
  generateSampleWedding,
} from '@shaadi/domain';
import {
  checkFeasibility,
  scorePlan,
  validateAdjustment,
  validatePlan,
} from '../src/index.js';

function buildNaivePlan(sample) {
  const confirmed = sample.guests.filter((g) => g.rsvpStatus === RSVP_STATUS.CONFIRMED);
  const assignments = [];
  let gIdx = 0;
  for (const table of sample.tables) {
    for (let seat = 1; seat <= table.capacity && gIdx < confirmed.length; seat++) {
      assignments.push(
        createSeatAssignment({
          planId: 'pln_01J00000000000000000000000',
          eventId: sample.event.id,
          guestId: confirmed[gIdx++].id,
          tableId: table.id,
          seatNumber: seat,
          slotType: deriveSlotType(seat, table.wheelchairSlots),
          isLocked: false,
        }),
      );
    }
  }
  return assignments;
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const p95Idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return {
    runs: sorted.length,
    medianMs: Number(median.toFixed(3)),
    p95Ms: Number(sorted[p95Idx].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
  };
}

function measure(fn, warmup = 3, iterations = 20) {
  let lastResult;
  for (let i = 0; i < warmup; i++) {
    lastResult = fn();
  }
  const times = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    lastResult = fn();
    times.push(performance.now() - start);
  }
  return { stats: summarize(times), lastResult };
}

const sample = generateSampleWedding({ seed: 20261218 });
const naiveAssignments = buildNaivePlan(sample);
const moveGuestId = naiveAssignments[0].guestId;
const targetTable = sample.tables[sample.tables.length - 1];

const feasRun = measure(() => checkFeasibility({ snapshot: sample }));
const valRun = measure(() => validatePlan({ snapshot: sample, assignments: naiveAssignments }));
const scoreRun = measure(() => scorePlan({ snapshot: sample, assignments: naiveAssignments }));
const adjRun = measure(() =>
  validateAdjustment({
    snapshot: sample,
    assignments: naiveAssignments,
    adjustment: {
      type: 'MOVE',
      guestId: moveGuestId,
      toTableId: targetTable.id,
      toSeatNumber: targetTable.capacity,
    },
  }),
);

console.log(
  JSON.stringify(
    {
      nodeVersion: process.version,
      cpuModel: os.cpus()[0]?.model ?? 'unknown',
      dataset: {
        confirmedGuests: sample.summary.demand.confirmedCount,
        totalGuests: sample.guests.length,
        tables: sample.tables.length,
        relationships: sample.relationships.length,
      },
      naivePlanViolations: valRun.lastResult.violations.length,
      feasibilityOutcome: feasRun.lastResult.outcome,
      timings: {
        checkFeasibility: feasRun.stats,
        validatePlan: valRun.stats,
        scorePlan: scoreRun.stats,
        validateAdjustment: adjRun.stats,
      },
    },
    null,
    2,
  ),
);
