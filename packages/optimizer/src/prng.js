/**
 * Seeded pseudo-random number generation for the optimizer (`ARCHITECTURE.md` §8.2, `ADR-009`).
 * All optimizer randomness flows through this module; `Math.random()` is never used.
 */

/** Golden-ratio increment used to derive per-restart seeds (`seed + r * 0x9E3779B9 mod 2^32`). */
export const RESTART_SEED_STEP = 0x9e3779b9;

const UINT32_RANGE = 4294967296;

/**
 * Derive the deterministic seed of restart `restartIndex` (`ARCHITECTURE.md` §8.2).
 * @param {number} seed Base seed (unsigned 32-bit integer).
 * @param {number} restartIndex Zero-based restart index.
 * @returns {number} Unsigned 32-bit seed.
 */
export function deriveRestartSeed(seed, restartIndex) {
  return ((seed >>> 0) + Math.imul(restartIndex, RESTART_SEED_STEP)) >>> 0;
}

/**
 * Mulberry32 generator (same algorithm as the domain sample-wedding generator).
 * Produces floats in `[0, 1)` from a 32-bit state.
 */
export class Mulberry32 {
  /**
   * @param {number} seed Unsigned 32-bit seed.
   */
  constructor(seed) {
    /** @type {number} */
    this.state = seed >>> 0;
  }

  /**
   * Next float in `[0, 1)`.
   * @returns {number}
   */
  next() {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  }

  /**
   * Next integer in `[0, n)`; `n` must be a positive integer.
   * @param {number} n
   * @returns {number}
   */
  nextInt(n) {
    return Math.floor(this.next() * n);
  }
}

/**
 * Create a Mulberry32 generator.
 * @param {number} seed
 * @returns {Mulberry32}
 */
export function createPrng(seed) {
  return new Mulberry32(seed);
}
