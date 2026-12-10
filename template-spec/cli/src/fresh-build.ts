/**
 * The fresh-build check, scored by Ohhana instead of by hand. The builder reports,
 * for each run, whether each checklist item held; the score follows from that alone.
 */
import {
  CRITICAL_CATEGORIES,
  PUBLISH_BAR,
  SCORE_WEIGHTS,
  gradeFor,
  type ChecklistItem,
  type Manifest,
  type Verification,
} from './types';

/** Run A answers the interview with made-up values; run B says "go" and answers nothing. */
export const FRESH_BUILD_RUNS = ['answered', 'zero_answers'] as const;
export type FreshBuildRun = (typeof FRESH_BUILD_RUNS)[number];
/** How the build was kept away from the source Space. Recorded, never inferred. */
export const FRESH_BUILD_ISOLATION = ['separate_session', 'clean_room'] as const;
export type FreshBuildIsolation = (typeof FRESH_BUILD_ISOLATION)[number];
export type FreshBuildResults = Record<FreshBuildRun, Record<string, boolean>>;

/** Names what is wrong with reported results, or undefined when every check has an answer in every run. */
export function freshBuildResultsError(
  checklist: ChecklistItem[],
  results: unknown,
): string | undefined {
  if (typeof results !== 'object' || results === null || Array.isArray(results))
    return 'results: send one object per run (answered, zero_answers).';
  const runs = results as Record<string, unknown>;
  const extra = Object.keys(runs).filter((run) => !FRESH_BUILD_RUNS.includes(run as FreshBuildRun));
  if (extra.length) return `results: unknown run ${extra.join(', ')}.`;
  for (const run of FRESH_BUILD_RUNS) {
    const answers = runs[run];
    if (typeof answers !== 'object' || answers === null || Array.isArray(answers))
      return `results.${run}: missing. Both runs are required.`;
    const given = answers as Record<string, unknown>;
    const ids = checklist.map((check) => check.id);
    const missing = ids.filter((id) => typeof given[id] !== 'boolean');
    if (missing.length)
      return `results.${run}: every check needs true or false; missing ${missing.join(', ')}.`;
    const unknown = Object.keys(given).filter((id) => !ids.includes(id));
    if (unknown.length) return `results.${run}: not in the checklist: ${unknown.join(', ')}.`;
  }
  return undefined;
}

export interface FreshBuildOutcome {
  verification: Verification;
  /** True when the template may be sent for review on this evidence. */
  passed: boolean;
  /** Checks that did not hold, with the runs they failed in. */
  differences: (ChecklistItem & { runs: FreshBuildRun[]; critical: boolean })[];
}

/** A check holds only if it held in both runs. Each part is the share of its checks that held. */
export function scoreFreshBuild(
  manifest: Manifest,
  results: FreshBuildResults,
  run: { date: string; museVersion: string; isolation: FreshBuildIsolation },
): FreshBuildOutcome {
  const differences = manifest.spec.checklist
    .map((check) => ({
      ...check,
      runs: FRESH_BUILD_RUNS.filter((name) => !results[name][check.id]),
      critical: CRITICAL_CATEGORIES.includes(check.category),
    }))
    .filter((check) => check.runs.length > 0);
  const failed = new Set(differences.map((check) => check.id));
  const part = (category: keyof typeof SCORE_WEIGHTS) => {
    const checks = manifest.spec.checklist.filter((check) => check.category === category);
    return checks.length
      ? Math.round((100 * checks.filter((check) => !failed.has(check.id)).length) / checks.length)
      : 0;
  };
  const scores = {
    structure: part('structure'),
    content: part('content'),
    behaviour: part('behaviour'),
    visual: part('visual'),
  };
  const fidelity_score = Math.round(
    (scores.structure * SCORE_WEIGHTS.structure +
      scores.content * SCORE_WEIGHTS.content +
      scores.behaviour * SCORE_WEIGHTS.behaviour +
      scores.visual * SCORE_WEIGHTS.visual) /
      100,
  );
  return {
    verification: {
      fidelity_score,
      grade: gradeFor(fidelity_score),
      checked_at: run.date,
      muse_version: run.museVersion,
      method: 'fresh-paste',
      isolation: run.isolation,
      scores,
      failed_checks: [...failed],
    },
    passed: fidelity_score >= PUBLISH_BAR && !differences.some((check) => check.critical),
    differences,
  };
}
