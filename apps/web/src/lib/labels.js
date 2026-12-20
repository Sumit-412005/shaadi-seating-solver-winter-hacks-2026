/** Words for the values of the backend. */
export const RSVP_LABEL = Object.freeze({ CONFIRMED: 'Confirmed', PENDING: 'Pending', DECLINED: 'Declined' });

export const ZONE_LABEL = Object.freeze({ WARM: 'Warm', NEUTRAL: 'Neutral', DRAFT_PRONE: 'Draughty' });

export const SHAPE_LABEL = Object.freeze({ ROUND: 'Round', RECTANGLE: 'Rectangular', HEAD: 'Head table' });

export const SIDE_LABEL = Object.freeze({ BRIDE: "Bride's side", GROOM: "Groom's side", MUTUAL: 'Both sides', OTHER: 'Other' });

export const VIP_LABEL = Object.freeze({ NONE: 'None', VIP: 'VIP', HEAD_TABLE: 'Head table' });

export const PRIORITY_LABEL = Object.freeze({ 1: 'Normal', 2: 'High', 3: 'Very high' });

export const PLAN_STATUS_LABEL = Object.freeze({ STAGING: 'Being stored', DRAFT: 'Draft', ACTIVE: 'Active', ARCHIVED: 'Earlier plan', ABANDONED: 'Not usable' });

export const MODE_LABEL = Object.freeze({ FULL: 'Full optimization', INCREMENTAL: 'Re-optimization' });

export const JOB_STATUS_LABEL = Object.freeze({
  QUEUED: 'Waiting to start',
  VALIDATING: 'Checking guests and tables',
  RUNNING: 'Finding seats',
  VERIFYING: 'Verifying the stored plan',
  SUCCEEDED: 'Finished',
  INVALID_INPUT: 'The event data is not valid',
  INFEASIBLE: 'No plan is possible',
  NO_SOLUTION_FOUND: 'No plan was found',
  FAILED: 'Failed',
});

/** The hard constraints that the backend checks, in the order of their IDs. */
export const HARD_RULES = Object.freeze([
  ['HC-01', 'No table is over its capacity'],
  ['HC-02', 'Guests in conflict sit at different tables'],
  ['HC-03', 'Wheelchair users have a wheelchair seat'],
  ['HC-04', 'Guests who need warmth sit at warm tables'],
  ['HC-05', 'Every confirmed guest has exactly one seat'],
  ['HC-06', 'Pending and declined guests have no seat'],
  ['HC-07', 'Every seat exists and is used once'],
]);

export const SOFT_PREFERENCES = Object.freeze([
  ['SP-01', 'Families together'],
  ['SP-02', 'Friends together'],
  ['SP-03', 'Preferred zones'],
  ['SP-04', 'Comfortable table fill'],
  ['SP-05', 'Guests stay where they were'],
]);

export const FEASIBILITY_LABEL = Object.freeze({
  F1: 'Seats for everyone',
  F2: 'Wheelchair seats',
  F3: 'Seats at warm tables',
  F4: 'Wheelchair seats at warm tables',
  F5: 'Seats at warm tables, with wheelchair users who only fit there',
  F6: 'Tables to separate conflicts',
  F7: 'Warm tables to separate conflicts',
  F8: 'Wheelchair tables to separate conflicts',
});

export const HISTORY_LABEL = Object.freeze({
  PLAN_GENERATED: 'Plan generated',
  PLAN_REOPTIMIZED: 'Plan re-optimized',
  PLAN_ACTIVATED: 'Plan activated',
  MANUAL_MOVE: 'Guest moved by hand',
  MANUAL_SWAP: 'Guests swapped by hand',
  SEAT_LOCK_TOGGLED: 'Seat lock changed',
  RSVP_UPDATED: 'RSVP updated',
  DATA_IMPORTED: 'Data imported',
});
