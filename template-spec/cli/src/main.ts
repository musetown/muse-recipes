/**
 * muse-recipe — the template format's CLI.
 *
 *   muse-recipe build <template-dir>
 *   muse-recipe validate <template-dir> [--publish] [--json]
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBundle } from './build';
import { validateBundle, type Finding, type Report } from './validate';

const USAGE = `muse-recipe — build and validate Muse Recipe templates (.mrec source trees)

Usage:
  muse-recipe build <template-dir>
      Record asset hashes and sizes in manifest.json, then regenerate
      recipe.md, prompt.txt and skill.md from it. Never edit those three by hand.

  muse-recipe validate <template-dir> [--publish] [--json]
      Schema, lint L01–L15, integrity (SHA-256, sizes), generation check,
      privacy scan, prompt-injection scan.
      Exit 0: valid (a draft is valid but says so). Exit 1: invalid.
      --publish  also fail when the bundle is a draft that cannot publish.
      --json     print the report as JSON.

Rules: template-spec/schema/lint-rules.md`;

function line(finding: Finding): string {
  const mark = finding.severity === 'error' ? '✗' : finding.severity === 'draft' ? '◌' : '!';
  return `  ${mark} ${finding.rule.padEnd(10)} ${finding.message}`;
}

function printReport(report: Report, publish: boolean): void {
  const out: string[] = [];
  const m = report.manifest;
  out.push(`muse-recipe validate ${report.dir}`);
  if (m !== undefined) {
    out.push(`  ${m.name} ${m.version} (${m.id}), template format ${m.template_format_version}`);
  }
  const errors = report.findings.filter((f) => f.severity === 'error');
  const blockers = errors.filter((f) => f.blocker === 'screenshots');
  const others = errors.filter((f) => f.blocker !== 'screenshots');
  const drafts = report.findings.filter((f) => f.severity === 'draft');
  const warnings = report.findings.filter((f) => f.severity === 'warning');

  if (blockers.length > 0) {
    out.push(
      '',
      `SCREENSHOT BLOCKER — real screenshots are missing from the bundle (${blockers.length})`,
    );
    out.push(...blockers.map(line));
  }
  if (others.length > 0) out.push('', `ERRORS (${others.length})`, ...others.map(line));
  if (drafts.length > 0)
    out.push('', `DRAFT — valid, but cannot publish (${drafts.length})`, ...drafts.map(line));
  if (warnings.length > 0)
    out.push('', `FOR HUMAN REVIEW (${warnings.length})`, ...warnings.map(line));

  out.push('');
  if (report.status === 'fail') {
    out.push(
      others.length === 0
        ? `Result: FAIL — the only errors are the screenshot blocker (${blockers.length}). Every other check passes.`
        : `Result: FAIL — ${errors.length} error(s).`,
    );
    if (drafts.length > 0) out.push('        Also a draft: see DRAFT above.');
  } else if (report.status === 'draft') {
    out.push(
      publish
        ? 'Result: FAIL (--publish) — valid, but a draft that cannot publish.'
        : 'Result: DRAFT — valid, but it cannot publish yet. See DRAFT above.',
    );
  } else {
    out.push('Result: PASS — valid and publishable.');
  }
  console.log(out.join('\n'));
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  const flags = new Set(rest.filter((a) => a.startsWith('--')));
  const [target] = rest.filter((a) => !a.startsWith('--'));
  if (command === undefined || command === 'help' || flags.has('--help')) {
    console.log(USAGE);
    return command === undefined ? 1 : 0;
  }
  if ((command !== 'build' && command !== 'validate') || target === undefined) {
    console.error(USAGE);
    return 1;
  }
  // npm runs workspace scripts from the workspace folder; INIT_CWD is where the person was.
  const dir = resolve(process.env.INIT_CWD ?? process.cwd(), target);
  if (!existsSync(dir)) {
    console.error(`muse-recipe: ${target} does not exist`);
    return 1;
  }

  if (command === 'build') {
    const result = buildBundle(dir);
    if (result.errors.length > 0) {
      console.error(
        `muse-recipe build ${target}: manifest.json does not match the schema; nothing was written`,
      );
      console.error(result.errors.map(line).join('\n'));
      return 1;
    }
    console.log(
      result.written.length === 0
        ? `muse-recipe build ${target}: up to date`
        : `muse-recipe build ${target}: wrote ${result.written.join(', ')}`,
    );
    return 0;
  }

  const report = validateBundle(dir);
  const publish = flags.has('--publish');
  if (flags.has('--json')) {
    console.log(JSON.stringify({ ...report, dir: target, manifest: undefined }, null, 2));
  } else {
    printReport({ ...report, dir: target }, publish);
  }
  if (report.status === 'fail') return 1;
  return report.status === 'draft' && publish ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
