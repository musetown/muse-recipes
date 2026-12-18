/** Executable examples in the distributed skill must match the actual transport contracts. */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { afterAll, describe, expect, it } from 'vitest';
import { TOOLS } from '../../../mcp/src/tools';
import { buildManifest, completeArchive, validateArchive } from '../src/archive';
import { SKILL_PATH } from '../src/validate';
import { baseManifest, cleanup, makeBundle } from './fixture';

const skill = readFileSync(SKILL_PATH, 'utf8');
const blocks = [...skill.matchAll(/^```json\n([\s\S]*?)\n```/gm)].map(
  (match) => JSON.parse(match[1]!) as Record<string, unknown>,
);
const calls = blocks.filter((block) => 'name' in block && 'arguments' in block) as {
  name: string;
  arguments: Record<string, unknown>;
}[];
const scratch = mkdtempSync(join(tmpdir(), 'ohhana-skill-'));
afterAll(() => {
  cleanup();
  rmSync(scratch, { recursive: true, force: true });
});

describe('embedded skill examples', () => {
  it('documents calls for each creator and installer lifecycle boundary', () => {
    expect(new Set(calls.map((call) => call.name))).toEqual(
      new Set([
        'check_skill_updates',
        'whoami',
        'build_template',
        'fresh_build_check',
        'upload_template',
        'submit_template',
        'my_templates',
        'update_template',
        'delete_template',
        'use_template',
        'my_installs',
        'check_for_updates',
        'submit_feedback',
      ]),
    );
  });

  for (const [index, call] of calls.entries()) {
    it(`accepts documented MCP call ${index + 1}: ${call.name}`, () => {
      const tool = TOOLS.find((tool) => tool.name === call.name);
      expect(tool, `Unknown MCP tool ${call.name}`).toBeDefined();
      const validate = new Ajv({ allErrors: true }).compile(tool!.inputSchema);
      expect(validate(call.arguments), JSON.stringify(validate.errors)).toBe(true);
    });
  }

  it('embeds the published example manifest, and it is valid as written', () => {
    const example = readFileSync(new URL('manifest-example.json', SKILL_PATH), 'utf8');
    const embedded = blocks.find((block) => 'template_format_version' in block);
    expect(embedded).toEqual(JSON.parse(example));
    // Valid as written; the only thing owed is the fresh-build check, which no example may pre-fill.
    const built = buildManifest(embedded);
    expect(built.findings.map((f) => [f.rule, f.severity])).toEqual([['L12', 'draft']]);
    expect(built.status).toBe('draft');
    expect((embedded as { verification: unknown }).verification).toEqual({
      fidelity_score: 0,
      grade: null,
      checked_at: null,
      muse_version: null,
      method: null,
    });
  });

  it('guides the creator as a conversation and keeps internals out of what they hear', () => {
    const section = (title: string) => {
      const start = skill.indexOf(`### ${title}\n`);
      expect(start, title).toBeGreaterThan(-1);
      return skill.slice(start, skill.indexOf('\n### ', start + 4));
    };
    const guide = section('Guide the creator: a conversation, not a silent pipeline');
    for (const rule of [
      'Never silently guess a choice that belongs to the owner.',
      'one question at a time',
      'your recommendation',
      'Batch sensibly.',
      'Silence is not a yes.',
      'Things I need you to decide',
      'Say what would raise it when the owner can do something about it or asks',
      'Before the rebuild test it is an estimate, and you say so',
      'privacy always wins',
    ])
      expect(guide, rule).toContain(rule);
    // What the owner is shown as an example uses none of the words they must never hear.
    const shown = guide
      .split('\n')
      .filter((line) => line.startsWith('>'))
      .join('\n');
    expect(shown).not.toMatch(
      /checksum|sha|manifest|schema|slot|placeholder|validator|lint|CLI|bundle|\.oh|fidelity|grade|MCP|_template|L\d\d/i,
    );
    // The plain-words section no longer forbids the one number the owner follows.
    expect(section('Talk to the owner in plain words')).toContain('**similarity**');
    expect(skill).not.toContain('Never a score.');
  });

  it('keeps progress updates to one short line and the rebuild test to two messages', () => {
    const start = skill.indexOf('**Progress: short updates, not a commentary.**');
    expect(start).toBeGreaterThan(-1);
    const progress = skill.slice(start, skill.indexOf('**Similarity.**', start));
    for (const rule of [
      'the step number and one plain sentence',
      'About 10 minutes.',
      'No long silent stretches, and no running commentary either.',
      'Details only when the owner asks.',
      'Testing a fresh rebuild (step 5) is two messages, not a report.',
      "Step 5 of 6: testing a fresh rebuild. This takes a few minutes; I'll tell you the similarity when it's done.",
      'one result line',
      'Short never means skipping a question that is the owner',
    ])
      expect(progress, rule).toContain(rule);
    // Three calibration pairs, each a too-verbose and a right version.
    expect(progress.match(/^> Too verbose: /gm)).toHaveLength(3);
    expect(progress.match(/^> Right: /gm)).toHaveLength(3);
    // The right versions are short and carry no internals.
    const right = progress.split('\n').filter((line) => line.startsWith('> Right: '));
    for (const line of right) expect(line.length, line).toBeLessThan(330);
    expect(right.join('\n')).not.toMatch(
      /checksum|manifest|schema|slot|validator|lint|CLI|bundle|\.oh|fidelity|MCP|_template|round \d|Test \d/i,
    );
  });

  it('treats template names as not unique and keeps the returned template id', () => {
    for (const rule of [
      'Each `upload_template` save makes a new template.',
      'never `upload_template` again',
      'Keep the `template_id` the save returns',
      'Never rebuild it from the name.',
      '`ambiguous_template`',
      'Never take it from the manifest inside the downloaded file',
      'Never start a new template (a new upload, under the same name or another) to get around feedback',
    ])
      expect(skill, rule).toContain(rule);
    expect(skill).not.toContain('The name stays taken');
    expect(skill).not.toContain('slug_taken');
  });

  it('documents the Space marker with exactly the agreed fields and no personal data', () => {
    const start = skill.indexOf('## The Space marker (`ohhana.json`)\n');
    expect(start).toBeGreaterThan(-1);
    const section = skill.slice(start, skill.indexOf('\n## ', start + 4));
    const block = /```json\n([\s\S]*?)\n```/.exec(section);
    expect(block).not.toBeNull();
    const marker = JSON.parse(block![1]!) as {
      ohhana_marker: number;
      records: Record<string, unknown>[];
    };
    expect(marker.ohhana_marker).toBe(1);
    const common = [
      'role',
      'template_id',
      'share_url',
      'template_version',
      'creator_username',
      'skill_version',
      'created_at',
      'updated_at',
    ];
    const creator = marker.records.find((record) => record.role === 'creator')!;
    const installer = marker.records.find((record) => record.role === 'installer')!;
    expect(Object.keys(creator).sort()).toEqual([...common].sort());
    expect(Object.keys(installer).sort()).toEqual(
      [...common, 'install_id', 'pinned_version'].sort(),
    );
    expect(creator.share_url).toBeNull();
    expect(creator.skill_version).toBe(/^ {2}version: (\S+)$/m.exec(skill)?.[1]);
    expect(installer.install_id).toMatch(/^[0-9a-f-]{36}$/);
    for (const rule of [
      'survives removing the Ohhana skill, the connection and your local files',
      'Fallback, in this order,',
      'Nothing personal goes in it.',
      'The marker is not part of a template.',
      'never start a second template silently',
      'update that one (I suggest this), or make a separate new template',
      'Do not install the same template into it again',
      '**Backfill.**',
      'To the owner, the marker is not a topic.',
    ])
      expect(section, rule).toContain(rule);
    for (const moment of ['sent for review', 'approved', 'new version', 'rolled back', 'pinned'])
      expect(section, moment).toContain(moment);
  });

  it('requests every scope at first sign-in and recovers from a narrow connection', () => {
    const start = skill.indexOf('## Account and username\n');
    const account = skill.slice(start, skill.indexOf('\n## ', start + 4));
    expect(account).toContain(
      '```text\nrecipes:read recipes:install recipes:create recipes:rate\n```',
    );
    for (const rule of [
      'request all four scopes in that one sign-in',
      'Never request a shorter list',
      'before any template work or pictures',
      '`scopes` does not contain `recipes:create`',
      'HTTP 403 `insufficient_scope`',
      'Settings → Connectors',
      'Retry the step that failed, once.',
      'Never keep sending sign-in or reconnect links',
      'new connection under a different name',
      '`ohhana-creator`',
    ])
      expect(account, rule).toContain(rule);
    // What the owner is told never names a scope.
    const said = account.match(/"[^"\n]{20,}"/g) ?? [];
    expect(said.length).toBeGreaterThan(2);
    expect(said.join('\n')).not.toMatch(/scope|recipes:|insufficient|403/i);
    // The first-time flow checks before the work starts.
    const flow = skill.slice(skill.indexOf('### First-time creator flow'));
    expect(flow.indexOf('check that this connection is allowed to publish')).toBeLessThan(
      flow.indexOf('5. **Make the template'),
    );
  });

  it('checks for a skill update, then sign-in, then does the task, at every prompt', () => {
    const start = skill.indexOf('### Every time an Ohhana prompt runs\n');
    expect(start).toBeGreaterThan(-1);
    const section = skill.slice(start, skill.indexOf('\n### ', start + 4));
    const order = [
      '1. **Update check first.**',
      '2. **Then sign-in.**',
      '3. **Then do what the owner asked.**',
    ];
    const at = order.map((step) => section.indexOf(step));
    expect(at.every((index) => index > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const rule of [
      'do not install it from scratch',
      'never ask them to sign in again',
      'without asking the owner to repeat it',
      'This check at every prompt is the guarantee',
    ])
      expect(section, rule).toContain(rule);
    const call = calls.find((entry) => entry.name === 'check_skill_updates');
    expect(call?.arguments).toEqual({ version: /^ {2}version: (\S+)$/m.exec(skill)?.[1] });
  });

  it('watches a submitted version and speaks once, on the outcome', () => {
    const start = skill.indexOf('**Watch the review and tell the owner the outcome.**');
    expect(start).toBeGreaterThan(skill.indexOf('### 12. Package, upload and submit'));
    const watch = skill.slice(start, skill.indexOf('Then report the exact version', start));
    for (const rule of [
      'Set a check every 10 minutes',
      'for a first template and for a new version alike',
      "I'll check every 10 minutes and tell you as soon as it's approved.",
      'Say this only when the scheduled check really exists.',
      'Silence until there is an outcome.',
      'no "still in review" messages',
      'One message on the outcome, then stop the watch',
      '**Approved**',
      '**Needs changes**',
      '**Rejected or taken down**',
      'Stop after the outcome message.',
      'Cap: 7 days.',
      'never stack a second',
    ])
      expect(watch, rule).toContain(rule);
    // Approval is read from the server, never assumed: the link only when one is returned.
    expect(watch).toContain('`share_url` is not `null`');
  });

  it('reads the review state from feedback first and lists the common review findings', () => {
    const start = skill.indexOf('**Reading the review state: feedback first.**');
    expect(start).toBeGreaterThan(-1);
    const table = skill.slice(start, skill.indexOf('**In review comes first.**', start));
    for (const rule of [
      'Never work out where a version stands from `status`, `visibility` or `submitted_at` alone.',
      'all the way through review',
      "read the template's `feedback[]` **first**",
      '`decision` is `request_changes`',
      '| **Needs revision** |',
      'Never tell the owner "in review" twice in a row',
    ])
      expect(table, rule).toContain(rule);
    // Needs revision and rejection are decided before "in review" can be.
    expect(table.indexOf('| **Needs revision** |')).toBeLessThan(table.indexOf('| In review |'));
    expect(table.indexOf('| Rejected |')).toBeLessThan(table.indexOf('| In review |'));
    const watch = skill.slice(
      skill.indexOf('**Watch the review and tell the owner the outcome.**'),
    );
    expect(watch).toContain('**`feedback[]` first, every run**');
    expect(watch).toContain('"Check again" by hand is the same read.');
    const checklist = skill.slice(
      skill.indexOf('**What reviewers send back most.**'),
      skill.indexOf('### 12. Package, upload and submit'),
    );
    for (const item of [
      'Footer and disclaimers are part of the template.',
      'One picture per screen.',
      'The made-up data is obviously made up.',
      "Each question's default matches what the Space does.",
      "The brief's caveats say what data it reads and where it is kept.",
      'Optional parts are labelled.',
    ])
      expect(checklist, item).toContain(`- [ ] **${item}**`);
  });

  it('makes cleanup of temporary Spaces a gated rule', () => {
    const start = skill.indexOf('### Clean up: nothing temporary is left behind\n');
    expect(start).toBeGreaterThan(skill.indexOf('## Creator mode'));
    expect(start).toBeLessThan(skill.indexOf('### 1. Purpose and non-goals'));
    const rule = skill.slice(start, skill.indexOf('\n### ', start + 4));
    for (const line of [
      'is temporary, and it is deleted before you report the work done',
      "The owner's original Space is never touched",
      'Keep a list as you go.',
      'Delete only what is on that list.',
      'as soon as its evidence is captured, not in a batch at the end',
      'Before you stop, for any reason, clean up.',
      'Leftovers come first.',
      'Verify, then say so.',
      'ask then and there',
      'the owner explicitly asks to keep one',
      '"Test copies cleaned up."',
    ])
      expect(rule, line).toContain(line);
    expect(skill).toContain('- **Never leaves test copies behind.**');
    const part = (from: string, to: string) =>
      skill.slice(skill.indexOf(from), skill.indexOf(to, skill.indexOf(from)));
    // The clean copy, the fresh-build check, the checklist, the report and installer mode all carry it.
    expect(part('### 8. Screenshots', '### 9. ')).toContain('Record the copy, then delete it.');
    expect(part('### 10. The fresh-build check', '### 11. ')).toContain(
      '**Delete the test Spaces now**',
    );
    expect(part('### 11. Publish checklist', '### 12. ')).toContain(
      '- [ ] **No temporary Spaces remain.**',
    );
    expect(part('10. **Report the status**', '\n')).toContain('Test copies cleaned up.');
    expect(part('## Installer mode', '### 6. The install record')).toContain(
      '**Clean up anything throwaway.**',
    );
    // The update announcement wording is untouched.
    expect(skill).toContain('"Ohhana skill updated 2.0.0 → 2.1.0: <its changelog summary>."');
  });

  it('deletes a template only on an explicit request and a clear yes', () => {
    const start = skill.indexOf('### 14. Deleting a template\n');
    expect(start).toBeGreaterThan(-1);
    const section = skill.slice(start, skill.indexOf('\n---\n', start));
    for (const rule of [
      'Only when the owner asks to delete it',
      'cannot be undone',
      'offline for everyone',
      'keep their own copy',
      'A clear yes, to that question.',
      'To start over, save a new draft.',
      'A rejected template is not fixed by deleting it',
    ])
      expect(section, rule).toContain(rule);
    const call = calls.find((entry) => entry.name === 'delete_template');
    expect(call?.arguments).toEqual({ template_id: 'template:pocket-budget', confirm: true });
  });

  it('uses declared, type-valid answers and the actual version in the installer example', () => {
    const manifest = baseManifest();
    const install = calls.find(
      (call) => call.name === 'use_template' && call.arguments.slot_values !== undefined,
    )!;
    expect(install.arguments.slug).toBe(manifest.slug);
    expect(install.arguments.version).toBe(manifest.version);
    const answers = install.arguments.slot_values as Record<string, unknown>;
    for (const [id, answer] of Object.entries(answers)) {
      const slot = manifest.slots.find((slot) => slot.id === id);
      expect(slot, `Undeclared example slot ${id}`).toBeDefined();
      if (slot!.type === 'enum') expect(slot!.options).toContain(answer);
      if (slot!.type === 'number' || slot!.type === 'integer') {
        if (slot!.type === 'integer') expect(Number.isInteger(answer)).toBe(true);
        expect(typeof answer).toBe('number');
        if (slot!.min !== undefined) expect(answer).toBeGreaterThanOrEqual(slot!.min);
        if (slot!.max !== undefined) expect(answer).toBeLessThanOrEqual(slot!.max);
      }
    }
    const check = calls.find((call) => call.name === 'check_for_updates')!;
    expect(check.arguments.installed).toEqual([
      { template_id: manifest.id, version: manifest.version },
    ]);
  });

  it('packages the documented root layout, and the upload completes it with the current skill', () => {
    const dir = join(scratch, 'template');
    cpSync(makeBundle(), dir, { recursive: true });
    // Execute the actual portable command from the skill, without shell evaluation.
    const command = /^```sh\n([^\n]+)\n```/m.exec(skill)?.[1];
    expect(command).toBeDefined();
    const [executable, ...args] = command!.split(' ');
    expect(executable).toBe('python3');
    expect(args.slice(0, 3)).toEqual(['-m', 'zipfile', '-c']);
    // The documented bundle holds manifest.json and assets only: no generated files.
    expect(args.slice(4)).toEqual(['manifest.json', 'assets']);
    const result = spawnSync(executable!, args, { cwd: dir, encoding: 'utf8' });
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    const completed = completeArchive(readFileSync(join(dir, args[3]!)));
    expect(completed.generated).toEqual(['prompt.txt', 'template.md', 'skill.md']);
    const { files, report } = validateArchive(completed.bytes);
    expect(report.findings).toEqual([]);
    expect(report.status).toBe('pass');
    expect(Buffer.from(files['skill.md']!).toString('utf8')).toBe(skill);
    const manifest = baseManifest();
    expect(Object.keys(files).sort()).toEqual(
      [
        'manifest.json',
        'prompt.txt',
        'template.md',
        'skill.md',
        manifest.assets.cover.path,
        ...manifest.assets.screenshots.map((shot) => shot.path),
      ].sort(),
    );
  });
});
