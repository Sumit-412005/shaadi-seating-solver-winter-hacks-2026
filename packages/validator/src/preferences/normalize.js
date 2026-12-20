import {
  DEFAULT_WEIGHTS,
  ENUM_VALUE_SETS,
  InputValidationError,
  OPTIMIZATION_MODE,
  SOFT_PREFERENCE_ID,
  validateWeights,
} from '@shaadi/domain';

const SP_ORDER = Object.freeze([
  SOFT_PREFERENCE_ID.SP_01,
  SOFT_PREFERENCE_ID.SP_02,
  SOFT_PREFERENCE_ID.SP_03,
  SOFT_PREFERENCE_ID.SP_04,
  SOFT_PREFERENCE_ID.SP_05,
]);

/**
 * Resolve mode default weights merged with optional user overrides, validating 0..100 integer bounds.
 * @param {'FULL'|'INCREMENTAL'} [mode]
 * @param {Record<string, number>} [userWeights]
 * @returns {Record<string, number>}
 */
export function resolveWeights(mode = OPTIMIZATION_MODE.FULL, userWeights) {
  if (!ENUM_VALUE_SETS.OPTIMIZATION_MODE.has(mode)) {
    throw new InputValidationError(`Invalid optimization mode "${mode}".`);
  }

  const resolved = { ...DEFAULT_WEIGHTS[mode] };
  if (userWeights !== undefined && userWeights !== null) {
    const validation = validateWeights(userWeights);
    if (!validation.valid) {
      throw new InputValidationError('Invalid soft preference weights.', validation.errors);
    }
    for (const key of SP_ORDER) {
      if (Object.hasOwn(userWeights, key)) {
        resolved[key] = userWeights[key];
      }
    }
  }
  return resolved;
}

/**
 * Combine applicable soft-preference component scores (`[0, 1]` or `null` when N/A)
 * into a normalized `[0, 100]` score (`PROJECT_REQUIREMENTS.md` §3.1).
 * If no applicable component has positive weight, returns `total = 100` (no penalty for empty data).
 *
 * @param {Record<string, number|null>} components
 * @param {Record<string, number>} weights
 * @returns {{ total: number, applicable: Array<string>, applicableWeightSum: number }}
 */
export function combineScores(components, weights) {
  let weightedSum = 0;
  let applicableWeightSum = 0;
  const applicable = [];

  for (const id of SP_ORDER) {
    const s = components[id];
    const w = weights[id] ?? 0;
    if (s !== null && s !== undefined && w > 0) {
      applicable.push(id);
      applicableWeightSum += w;
      weightedSum += w * s;
    }
  }

  const total = applicableWeightSum === 0 ? 100 : 100 * (weightedSum / applicableWeightSum);
  return { total, applicable, applicableWeightSum };
}
