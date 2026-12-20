export { checkFeasibility, findGreedyConflictClique } from './feasibility.js';
export { auditLockedAssignments } from './locks.js';
export { validatePlan } from './validatePlan.js';
export { validateAdjustment } from './validateAdjustment.js';
export { scorePlan } from './scorePlan.js';
export { buildValidationContext } from './context.js';
export { HARD_CONSTRAINTS, getHardConstraint, checkMoveAll } from './constraints/index.js';
export { SOFT_PREFERENCES, resolveWeights, combineScores } from './preferences/index.js';
export { makeViolation, sortViolations, violationKey } from './violations.js';
