/**
 * Recipe #1 as shipped in templates/apartment-gym-workout (DESIGN.md §1.10, §5 M1).
 *
 * These tests hold whether or not the real screenshots and the fresh-paste
 * test have arrived: they never assert that either is missing, only that the
 * bundle does not claim more than it has.
 */
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { buildBundle } from '../src/build';
import { extractSlotsBlock, slotTokens } from '../src/generate';
import type { Manifest } from '../src/types';
import { validateBundle } from '../src/validate';

const dir = fileURLToPath(new URL('../../../templates/apartment-gym-workout', import.meta.url));
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const manifest = JSON.parse(read('manifest.json')) as Manifest;
const report = validateBundle(dir);
const SLOTS = [
  'YOUR_GYM_AND_MACHINES',
  'YOUR_STUDIO_DAYS',
  'YOUR_PODCAST',
  'ONE_DAY_OVERRIDES',
  'STRENGTH_C_MINUTES',
];

const copy = mkdtempSync(join(tmpdir(), 'mrec-recipe1-'));
afterAll(() => rmSync(copy, { recursive: true, force: true }));

describe('Recipe #1 — Apartment Gym Workout', () => {
  it('is committed exactly as `muse-recipe build` writes it', () => {
    cpSync(dir, copy, { recursive: true });
    expect(buildBundle(copy)).toEqual({ written: [], errors: [] });
  });

  it('has 5 slots, and the same 5 in the manifest, the prompt and the recipe', () => {
    expect(manifest.slots.map((s) => s.id)).toEqual(SLOTS);
    expect(slotTokens(read('prompt.txt')).sort()).toEqual([...SLOTS].sort());
    expect(slotTokens(extractSlotsBlock(read('recipe.md')) ?? '').sort()).toEqual(
      [...SLOTS].sort(),
    );
    expect(read('prompt.txt')).toContain('CUSTOMIZATION SLOTS (5)');
  });

  it('records the Strength C duration as a defaulted slot that owners can change', () => {
    const ambiguity = manifest.ambiguities?.find((a) => a.id === 'strength-c-duration');
    expect(ambiguity?.resolution).toBe('user_choice_at_install');
    expect(ambiguity?.slot).toBe('STRENGTH_C_MINUTES');
    expect(manifest.slots.find((slot) => slot.id === ambiguity?.slot)?.default).toBe('55');
    expect(read('prompt.txt')).not.toContain('OPEN CHOICES (1)');
  });

  it('ships no fixed podcast, no dated override and no personal data', () => {
    const [, , podcast, overrides] = manifest.slots;
    expect(podcast?.default).toBeNull();
    expect(overrides?.default).toEqual({});
    const privacy = report.findings.filter((f) =>
      ['L08', 'L09', 'L15', 'PRIVACY'].includes(f.rule),
    );
    expect(privacy).toEqual([]);
  });

  it('has the whole library: 5 sessions, 16 exercises, 4 setup steps each', () => {
    const [sessions, library] = manifest.spec.collections;
    expect(sessions?.items).toHaveLength(5);
    expect(library?.items).toHaveLength(16);
    for (const exercise of library?.items ?? []) {
      expect(exercise.values.setup_steps).toHaveLength(4);
    }
  });

  it('fails validation for no reason other than screenshots that are not in the bundle', () => {
    const errors = report.findings.filter((f) => f.severity === 'error');
    expect(errors.filter((f) => f.blocker !== 'screenshots')).toEqual([]);
  });

  it('does not claim a fidelity score unless a fresh-paste test is recorded', () => {
    if (manifest.verification.method === null) {
      expect(manifest.verification.fidelity_score).toBe(0);
      expect(report.status).not.toBe('pass');
      expect(report.findings.some((f) => f.rule === 'L12' && f.severity === 'draft')).toBe(true);
      expect(read('recipe.md')).toContain('Not verified yet');
    }
  });
});
