import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Mulberry32, RESTART_SEED_STEP, createPrng, deriveRestartSeed } from '../../src/index.js';

const MASK = (1n << 32n) - 1n;

/** Independent BigInt reference implementation of Mulberry32 (no Math.imul / >>> tricks). */
function referenceMulberry32(seed) {
  let a = BigInt(seed >>> 0);
  const mul = (x, y) => (x * y) & MASK;
  return () => {
    a = (a + 0x6d2b79f5n) & MASK;
    let t = mul(a ^ (a >> 15n), 1n | a);
    t = ((t + mul(t ^ (t >> 7n), 61n | t)) & MASK) ^ t;
    return Number((t ^ (t >> 14n)) & MASK) / 4294967296;
  };
}

describe('Mulberry32 PRNG', () => {
  it.each([0, 1, 42, 20261218, 0x7fffffff, 0xffffffff])('matches the BigInt reference sequence for seed %i', (seed) => {
    const prng = new Mulberry32(seed);
    const ref = referenceMulberry32(seed);
    for (let i = 0; i < 2000; i++) expect(prng.next()).toBe(ref());
  });

  it('produces floats in [0, 1) and integers in [0, n)', () => {
    const prng = createPrng(7);
    const seen = new Set();
    for (let i = 0; i < 20000; i++) {
      const x = prng.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      const k = prng.nextInt(10);
      expect(Number.isInteger(k) && k >= 0 && k < 10).toBe(true);
      seen.add(k);
    }
    expect(seen.size).toBe(10);
  });

  it('is reproducible and createPrng is equivalent to the constructor', () => {
    const a = createPrng(123);
    const b = new Mulberry32(123);
    expect(Array.from({ length: 50 }, () => a.next())).toEqual(Array.from({ length: 50 }, () => b.next()));
  });
});

describe('restart seed derivation', () => {
  it('follows seed + r * 0x9E3779B9 (mod 2^32), including wrap-around', () => {
    expect(RESTART_SEED_STEP).toBe(0x9e3779b9);
    for (const seed of [0, 1, 20261218, 0xfffffffe, 0xffffffff]) {
      for (let r = 0; r < 20; r++) {
        const expected = Number((BigInt(seed) + BigInt(r) * 0x9e3779b9n) & MASK);
        expect(deriveRestartSeed(seed, r)).toBe(expected);
      }
    }
    expect(deriveRestartSeed(20261218, 0)).toBe(20261218);
  });

  it('gives every restart a distinct stream', () => {
    const streams = Array.from({ length: 8 }, (_, r) => {
      const prng = new Mulberry32(deriveRestartSeed(20261218, r));
      return Array.from({ length: 8 }, () => prng.next()).join(',');
    });
    expect(new Set(streams).size).toBe(streams.length);
  });
});

describe('randomness and clock hygiene of the optimizer sources', () => {
  const srcDir = join(dirname(fileURLToPath(import.meta.url)), '../../src');
  const sources = readdirSync(srcDir)
    .filter((f) => f.endsWith('.js'))
    .map((f) => ({
      file: f,
      // Code only: block and line comments are stripped (they may mention what is *not* used).
      text: readFileSync(join(srcDir, f), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, ''),
    }));

  it('never uses Math.random', () => {
    for (const { file, text } of sources) expect(text.includes('Math.random'), file).toBe(false);
  });

  it('reads the wall clock only through the injectable default clock in options.js', () => {
    for (const { file, text } of sources) {
      expect(/Date\.now\(|new Date\(/.test(text), file).toBe(false);
      if (file !== 'options.js') expect(text.includes('performance.now'), file).toBe(false);
    }
  });
});
