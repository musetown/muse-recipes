import { MAX_BUNDLE_BYTES } from './transport';
/**
 * `ohhana validate` (DESIGN.md §1.9): schema, lint L01–L15, integrity,
 * generation check, privacy scan, prompt-injection scan.
 *
 * Rules are documented in ../../schema/lint-rules.md. Each finding names its
 * rule there. Nothing here knows about any particular kind of Space.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import {
  STARTS_EMPTY_RULE,
  extractPromptBlock,
  extractSlotsBlock,
  renderPrompt,
  renderRecipe,
  slotTokens,
} from './generate';
import { looksBlank, readImage } from './images';
import { acceptedEmbeddedSkill } from './skill-release';
import { findDates, findEmails, findInjection, findPersonalData, stringLeaves } from './scan';
import {
  CHECKLIST_CATEGORIES,
  CRITICAL_CATEGORIES,
  PUBLISH_BAR,
  SCORE_WEIGHTS,
  gradeFor,
  type Collection,
  type Manifest,
  type Slot,
} from './types';

/** error = validation fails. draft = valid, but cannot publish. warning = for a human reviewer. */
export type Severity = 'error' | 'draft' | 'warning';

export interface Finding {
  rule: string;
  severity: Severity;
  message: string;
  /** Set on findings caused only by screenshots that are not in the bundle yet. */
  blocker?: 'screenshots';
}

export interface Report {
  dir: string;
  /** pass = publishable. draft = valid but not publishable. fail = invalid. */
  status: 'pass' | 'draft' | 'fail';
  findings: Finding[];
  manifest?: Manifest;
}

export const SCHEMA_PATH = new URL(
  process.env.TEMPLATE_SPEC_ROOT
    ? `file://${process.env.TEMPLATE_SPEC_ROOT}/schema/template-1.0.json`
    : '../../schema/template-1.0.json',
  import.meta.url,
);
export const SKILL_PATH = new URL(
  process.env.TEMPLATE_SPEC_ROOT
    ? `file://${process.env.TEMPLATE_SPEC_ROOT}/skill/skill.md`
    : '../../skill/skill.md',
  import.meta.url,
);

const KB = 1024;
const MB = 1024 * KB;
export const LIMITS = {
  bundle: MAX_BUNDLE_BYTES,
  manifest: 500 * KB,
  recipe: 500 * KB,
  prompt: 200 * KB,
  spec: 200 * KB,
  skill: 5 * MB,
  screenshot: 2 * MB,
  cover: 1 * MB,
  icon: 512 * KB,
  iconMinSide: 256,
  iconMaxSide: 1024,
  demo: 5 * MB,
  demos: 15 * MB,
  screenshotsMin: 6,
  screenshotsMax: 12,
  /** Default capture is a phone, 390×844 CSS px at 2× (780×1688); desktop 800×600 still passes. */
  screenshotMinShortSide: 600,
  screenshotMinLongSide: 800,
  /** Screenshots in one set share an aspect ratio within this tolerance. */
  screenshotAspectTolerance: 0.02,
  coverWidth: 1200,
  coverHeight: 630,
} as const;

const GENERATED = ['manifest.json', 'template.md', 'prompt.txt', 'skill.md'];
const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function size(bytes: number): string {
  return bytes >= MB ? `${(bytes / MB).toFixed(2)} MB` : `${(bytes / KB).toFixed(1)} KB`;
}

function listFiles(dir: string, root = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory()
      ? listFiles(full, root)
      : [relative(root, full).split(sep).join('/')];
  });
}

function firstDifference(expected: string, actual: string): string {
  const a = expected.split('\n');
  const b = actual.split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return `first difference at line ${i + 1}`;
  }
  return 'same lines, different bytes';
}

function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function bumpClass(from: string, to: string): 'major' | 'minor' | 'patch' {
  const a = from.split('.').map(Number);
  const b = to.split('.').map(Number);
  if (a[0] !== b[0]) return 'major';
  if (a[1] !== b[1]) return 'minor';
  return 'patch';
}

class Findings {
  readonly list: Finding[] = [];
  error(rule: string, message: string, blocker?: 'screenshots') {
    this.list.push({ rule, severity: 'error', message, ...(blocker ? { blocker } : {}) });
  }
  draft(rule: string, message: string) {
    this.list.push({ rule, severity: 'draft', message });
  }
  warning(rule: string, message: string) {
    this.list.push({ rule, severity: 'warning', message });
  }
}

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

function checkSchema(data: unknown, f: Findings): data is Manifest {
  const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as object;
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(schema);
  if (validate(data)) return true;
  // One finding per kind of mistake: the same error on fifty items is one line, not fifty.
  const groups = new Map<string, { first: string; count: number; message: string }>();
  for (const err of validate.errors ?? []) {
    const where =
      err.instancePath === '' ? 'manifest' : err.instancePath.slice(1).replaceAll('/', '.');
    const extra =
      'additionalProperty' in err.params
        ? ` ("${String(err.params.additionalProperty)}")`
        : Array.isArray(err.params.allowedValues)
          ? `: ${(err.params.allowedValues as unknown[]).map((v) => JSON.stringify(v)).join(', ')}`
          : '';
    const message = `${err.message ?? 'invalid'}${extra}`;
    const key = `${where.replace(/\.\d+(?=\.|$)/g, '[]')}: ${message}`;
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { first: where, count: 1, message });
  }
  // Mistakes nearest the top first: fixing a wrongly placed field often clears those below it.
  const ordered = [...groups.entries()].sort(
    ([, a], [, b]) => a.first.split('.').length - b.first.split('.').length,
  );
  for (const [key, group] of ordered)
    f.error(
      'SCHEMA',
      group.count === 1
        ? `${group.first}: ${group.message}`
        : `${key} (${group.count} places, first at ${group.first})`,
    );
  if (ordered.length >= 4)
    f.error(
      'SCHEMA',
      'Many shape errors usually mean fields were guessed. Compare with the complete valid example at https://ohhana.ai/skill/manifest-example.json and the schema at https://ohhana.ai/skill/manifest-schema.json',
    );
  return false;
}

// ---------------------------------------------------------------------------
// Lint
// ---------------------------------------------------------------------------

function checkSlotValue(slot: Slot, which: 'default' | 'example', f: Findings) {
  const value = slot[which];
  if (value === null) return;
  const bad = (why: string) => f.error('SLOT', `slots.${slot.id}.${which}: ${why}`);
  const inRange = (n: number) =>
    (slot.min === undefined || n >= slot.min) && (slot.max === undefined || n <= slot.max);
  switch (slot.type) {
    case 'text':
      if (typeof value !== 'string') bad('a text slot takes a string');
      else if (value.length > 200) bad('a text slot is at most 200 characters; use long_text');
      break;
    case 'long_text':
      if (typeof value !== 'string') bad('a long_text slot takes a string');
      break;
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value))
        bad(`a ${slot.type} slot takes a number`);
      else if (slot.type === 'integer' && !Number.isInteger(value))
        bad('an integer slot takes a whole number');
      else if (!inRange(value)) bad('outside min/max');
      break;
    case 'boolean':
      if (typeof value !== 'boolean') bad('a boolean slot takes true or false');
      break;
    case 'enum':
      if (typeof value !== 'string' || !(slot.options ?? []).includes(value))
        bad('not one of options');
      break;
    case 'date':
      if (typeof value !== 'string' || !ISO_DATE.test(value)) bad('a date slot takes YYYY-MM-DD');
      break;
    case 'url':
      if (typeof value !== 'string' || !/^https:\/\/\S+$/.test(value))
        bad('a url slot takes an https:// URL');
      break;
    case 'list':
      if (!Array.isArray(value) || !value.every((v) => typeof v === 'string'))
        bad('a list slot takes an array of strings');
      else if (
        (slot.min_items !== undefined && value.length < slot.min_items) ||
        (slot.max_items !== undefined && value.length > slot.max_items)
      ) {
        bad('outside min_items/max_items');
      }
      break;
    case 'override_map':
      if (typeof value !== 'object' || Array.isArray(value)) {
        bad('an override_map slot takes an object of date → text');
      } else {
        for (const [key, v] of Object.entries(value)) {
          if (!ISO_DATE.test(key)) bad(`key "${key}" is not a YYYY-MM-DD date`);
          if (typeof v !== 'string' || v === '') bad(`value for "${key}" must be text`);
        }
      }
      break;
  }
}

function lintSlots(m: Manifest, prompt: string, recipe: string, f: Findings) {
  const ids = m.slots.map((s) => s.id);
  const declared = new Set(ids);

  // L02 — declarations
  for (const id of declared) {
    if (ids.filter((x) => x === id).length > 1)
      f.error('L02', `slot id ${id} is declared more than once`);
  }
  for (const slot of m.slots) {
    if (slot.placeholder !== `{{${slot.id}}}`) {
      f.error(
        'L02',
        `slots.${slot.id}.placeholder is ${slot.placeholder}; it must be {{${slot.id}}}`,
      );
    }
    if (slot.type === 'enum' && slot.options === undefined) {
      f.error('SLOT', `slots.${slot.id}: an enum slot needs options`);
    }
    checkSlotValue(slot, 'default', f);
    checkSlotValue(slot, 'example', f);
  }

  // L02 — tokens written into the manifest's own text
  for (const leaf of stringLeaves({ spec: m.spec, ambiguities: m.ambiguities ?? [] })) {
    for (const token of slotTokens(leaf.text)) {
      if (!declared.has(token)) f.error('L02', `${leaf.path}: {{${token}}} is not a declared slot`);
    }
  }

  // L02 — prompt.txt against the declared slots
  const inPrompt = slotTokens(prompt);
  for (const token of inPrompt) {
    if (!declared.has(token))
      f.error('L02', `prompt.txt uses {{${token}}}, which is not a declared slot`);
  }
  for (const id of declared) {
    if (!inPrompt.includes(id))
      f.error('L02', `slot ${id} is declared but never appears in prompt.txt`);
  }

  // L01 — one count, three places
  const slotsBlock = extractSlotsBlock(recipe);
  if (slotsBlock === undefined) {
    f.error('L01', 'template.md has no "Make it yours" slot section (slot markers missing)');
    return;
  }
  const inRecipe = slotTokens(slotsBlock);
  const same = (a: string[]) => a.length === declared.size && a.every((t) => declared.has(t));
  if (!same(inPrompt) || !same(inRecipe)) {
    f.error(
      'L01',
      `slot count differs: manifest ${declared.size} [${[...declared].join(', ')}], prompt.txt ${inPrompt.length} [${inPrompt.join(', ')}], template.md ${inRecipe.length} [${inRecipe.join(', ')}]`,
    );
  }
  const stated = /^CUSTOMIZATION SLOTS \((\d+)\)$/m.exec(prompt)?.[1];
  if (stated !== String(declared.size)) {
    f.error(
      'L01',
      `prompt.txt states ${stated ?? 'no'} customization slots; the manifest declares ${declared.size}`,
    );
  }
}

function lintCollections(m: Manifest, f: Findings) {
  const collections = new Map<string, Collection>();
  for (const c of m.spec.collections) {
    if (collections.has(c.id)) f.error('L04', `collection id "${c.id}" is used more than once`);
    collections.set(c.id, c);
  }
  const referenced = new Map<string, Set<string>>();

  for (const c of m.spec.collections) {
    const fieldIds = new Set<string>();
    for (const field of c.fields) {
      if (fieldIds.has(field.id))
        f.error('L04', `${c.id}: field "${field.id}" is declared more than once`);
      fieldIds.add(field.id);
      if (field.type === 'refs') {
        if (field.ref_collection === undefined) {
          f.error('L05', `${c.id}.${field.id}: a refs field needs ref_collection`);
        } else if (!collections.has(field.ref_collection)) {
          f.error(
            'L05',
            `${c.id}.${field.id}: ref_collection "${field.ref_collection}" does not exist`,
          );
        }
      }
    }
    const itemIds = new Set<string>();
    for (const item of c.items) {
      const at = `${c.id}/${item.id}`;
      if (itemIds.has(item.id))
        f.error('L04', `${c.id}: item id "${item.id}" is used more than once`);
      itemIds.add(item.id);
      for (const key of Object.keys(item.values)) {
        if (!fieldIds.has(key))
          f.error('L04', `${at}: value "${key}" is not a field of this collection`);
      }
      for (const field of c.fields) {
        const value = item.values[field.id];
        const empty =
          value === undefined ||
          value.length === 0 ||
          (typeof value === 'string' && value.trim() === '');
        if (empty) {
          if (field.required)
            f.error(
              'L04',
              `${at}: required field "${field.id}" (${field.label}) is missing or empty`,
            );
          continue;
        }
        const isRefs = Array.isArray(value) && value.every((v) => typeof v === 'object');
        const isList = Array.isArray(value) && value.every((v) => typeof v === 'string');
        const ok =
          field.type === 'text'
            ? typeof value === 'string'
            : field.type === 'list'
              ? isList
              : isRefs;
        if (!ok) {
          f.error(
            'L04',
            `${at}: field "${field.id}" must be ${field.type === 'text' ? 'a string' : field.type === 'list' ? 'a list of strings' : 'a list of references'}`,
          );
          continue;
        }
        if (field.type !== 'refs' || !Array.isArray(value) || field.ref_collection === undefined)
          continue;
        const target = collections.get(field.ref_collection);
        for (const entry of value) {
          if (typeof entry === 'string') continue;
          if (target !== undefined && !target.items.some((i) => i.id === entry.ref)) {
            f.error(
              'L05',
              `${at}.${field.id}: "${entry.ref}" is not an item of "${field.ref_collection}"`,
            );
          }
          const seen = referenced.get(field.ref_collection) ?? new Set<string>();
          seen.add(entry.ref);
          referenced.set(field.ref_collection, seen);
        }
      }
    }
  }

  for (const c of m.spec.collections) {
    if (c.standalone) continue;
    const seen = referenced.get(c.id) ?? new Set<string>();
    for (const item of c.items) {
      if (!seen.has(item.id)) {
        f.error(
          'L05',
          `${c.id}/${item.id}: not referenced by any item, and "${c.id}" is not standalone`,
        );
      }
    }
  }
}

function lintViews(m: Manifest, present: Set<string>, f: Findings) {
  const views = new Set<string>();
  for (const view of m.spec.views) {
    if (views.has(view.id)) f.error('L06', `view id "${view.id}" is used more than once`);
    views.add(view.id);
  }
  for (const tab of m.spec.app.tabs) {
    if (!m.spec.views.some((v) => v.kind === 'tab' && v.title === tab)) {
      f.error('L06', `tab "${tab}" has no view of kind "tab" with that title`);
    }
  }
  const shots = m.assets.screenshots;
  for (const shot of shots) {
    for (const id of shot.views) {
      if (!views.has(id))
        f.error('L06', `${shot.path}: shows view "${id}", which is not in spec.views`);
    }
  }
  const captured = shots.filter((s) => present.has(s.path));
  const missingOnly =
    shots.length >= LIMITS.screenshotsMin && shots.length <= LIMITS.screenshotsMax;
  if (captured.length < LIMITS.screenshotsMin || shots.length > LIMITS.screenshotsMax) {
    f.error(
      'L06',
      `${captured.length} screenshot(s) in the bundle (${shots.length} declared); ${LIMITS.screenshotsMin}–${LIMITS.screenshotsMax} are required`,
      missingOnly ? 'screenshots' : undefined,
    );
  }
  for (const view of m.spec.views) {
    const declared = shots.filter((s) => s.views.includes(view.id));
    if (declared.some((s) => present.has(s.path))) continue;
    f.error(
      'L06',
      declared.length === 0
        ? `view "${view.id}" appears in no screenshot`
        : `view "${view.id}" appears in no captured screenshot (declared: ${declared.map((s) => s.path).join(', ')})`,
      declared.length === 0 ? undefined : 'screenshots',
    );
  }
}

/** BRIEF — the plain-language brief people read before using a template. */
function lintBrief(m: Manifest, f: Findings) {
  if (m.brief === undefined) {
    f.draft(
      'BRIEF',
      'manifest has no brief (what_it_does, how_to_use, caveats, customization). This bundle is a draft and cannot publish until one is written',
    );
    return;
  }
  for (const leaf of stringLeaves({ brief: m.brief })) {
    if (/https?:\/\/|\bwww\./i.test(leaf.text))
      f.error('BRIEF', `${leaf.path}: contains a link; the brief is plain text`);
    if (/[*_`]{2}|^\s*(?:#{1,6}|[-*+]|\d+[.)])\s|\[[^\]]*\]\(|`|<[a-z/][^>]*>/im.test(leaf.text))
      f.error('BRIEF', `${leaf.path}: contains markdown or HTML; the brief is plain text`);
    if (/\bremix/i.test(leaf.text))
      f.error(
        'BRIEF',
        `${leaf.path}: describe the template itself; sharing and remix terms are the same for every template and are not part of the brief`,
      );
    if (/\{\{[^}]*\}\}/.test(leaf.text))
      f.error('BRIEF', `${leaf.path}: contains a slot placeholder; name the choice in plain words`);
  }
  const lines = [...m.brief.how_to_use, ...m.brief.caveats, ...m.brief.customization].map((line) =>
    line.trim().toLowerCase(),
  );
  if (new Set(lines).size !== lines.length) f.error('BRIEF', 'brief repeats a line');
  if (m.slots.length > 0 && m.brief.customization.length === 0)
    f.error('BRIEF', 'brief.customization is empty but the template declares slots');
}

function lintDates(m: Manifest, f: Findings) {
  const scanned: unknown = {
    name: m.name,
    tagline: m.tagline,
    description: m.description,
    brief: m.brief ?? {},
    tags: m.tags ?? [],
    slots: m.slots.map((s) =>
      s.type === 'override_map' ? { ...s, default: null, example: null } : s,
    ),
    ambiguities: m.ambiguities ?? [],
    spec: m.spec,
    assets: {
      cover: { alt: m.assets.cover.alt, caption: m.assets.cover.caption },
      icon: { alt: m.assets.icon?.alt ?? '' },
      screenshots: m.assets.screenshots.map((s) => ({ alt: s.alt, caption: s.caption })),
    },
  };
  for (const leaf of stringLeaves(scanned)) {
    for (const hit of findDates(leaf.text)) {
      f.error(
        'L08',
        `${leaf.path}: hardcoded date "${hit.match}". A real date belongs only in an override_map slot's example`,
      );
    }
  }
  for (const slot of m.slots) {
    if (slot.type !== 'override_map' || slot.default === null) continue;
    if (typeof slot.default === 'object' && Object.keys(slot.default).length > 0) {
      f.error(
        'L08',
        `slots.${slot.id}.default: an override_map ships empty. Dated entries go in example, as example-only`,
      );
    }
  }
}

function lintPersonalData(m: Manifest, f: Findings) {
  for (const leaf of stringLeaves(m)) {
    for (const hit of leaf.path === 'author.display_name' &&
    /^@[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(leaf.text)
      ? []
      : findPersonalData(leaf.text)) {
      if (hit.kind === 'email address') continue;
      f.error('L09', `${leaf.path}: looks like a ${hit.kind}: "${hit.match}"`);
    }
    for (const hit of findEmails(leaf.text)) {
      f.error('L15', `${leaf.path}: email address "${hit.match}" in a public field`);
    }
  }
}

function lintAmbiguities(m: Manifest, f: Findings) {
  const ids = new Set<string>();
  const slots = new Set(m.slots.map((s) => s.id));
  for (const a of m.ambiguities ?? []) {
    if (ids.has(a.id)) f.error('L10', `ambiguity id "${a.id}" is used more than once`);
    ids.add(a.id);
    if (a.resolution === undefined) {
      f.error('L10', `ambiguity "${a.id}" has no resolution`);
    } else if (a.resolution === 'resolved') {
      if (a.resolved_value === undefined || a.reason === undefined) {
        f.error('L10', `ambiguity "${a.id}" is resolved but lacks resolved_value or reason`);
      }
    } else if (a.slot !== undefined) {
      if (!slots.has(a.slot))
        f.error('L10', `ambiguity "${a.id}" points at slot ${a.slot}, which is not declared`);
    } else if (a.prompt_question === undefined) {
      f.error(
        'L10',
        `ambiguity "${a.id}" is the owner's choice at install but has neither a slot nor a prompt_question to ask`,
      );
    }
  }
}

function lintChangelog(m: Manifest, f: Findings) {
  const [latest] = m.changelog;
  if (latest?.version !== m.version) {
    f.error(
      'L11',
      `version ${m.version} has no changelog entry (newest entry is ${latest?.version ?? 'missing'})`,
    );
  }
  for (let i = 0; i < m.changelog.length; i++) {
    const entry = m.changelog[i];
    const previous = m.changelog[i + 1];
    if (entry === undefined || previous === undefined) continue;
    if (compareVersions(entry.version, previous.version) <= 0) {
      f.error(
        'L11',
        `changelog is not newest-first with strictly increasing versions: ${entry.version} follows ${previous.version}`,
      );
      continue;
    }
    const bump = bumpClass(previous.version, entry.version);
    if (entry.type === 'breaking' && bump !== 'major') {
      f.error('L11', `${entry.version} is a ${bump} bump but its changelog entry is "breaking"`);
    }
    if (bump === 'major' && entry.type !== 'breaking') {
      f.error(
        'L11',
        `${entry.version} is a major bump but its changelog entry is "${entry.type}", not "breaking"`,
      );
    }
    if (bump === 'patch' && entry.type === 'feature') {
      f.warning(
        'L11',
        `${entry.version} is a patch bump but its changelog entry is "feature"; additive changes are minor`,
      );
    }
    if (entry.date < previous.date) {
      f.error(
        'L11',
        `${entry.version} is dated ${entry.date}, before ${previous.version} (${previous.date})`,
      );
    }
  }
  if (m.updated_at < m.created_at) f.error('META', 'updated_at is before created_at');
}

function lintVerification(m: Manifest, f: Findings) {
  const v = m.verification;
  const checks = new Map(m.spec.checklist.map((c) => [c.id, c]));
  const recorded = [v.method, v.checked_at, v.muse_version, v.grade];
  if (recorded.every((x) => x === null)) {
    if (v.fidelity_score !== 0 || v.scores !== undefined) {
      f.error(
        'L12',
        'verification claims a score but records no run (method, checked_at, muse_version, grade are empty)',
      );
    }
    f.draft(
      'L12',
      'no fresh-paste test is recorded. This bundle is a draft and cannot publish until one is run and scores at least 80 with no critical check failed',
    );
    return;
  }
  if (recorded.some((x) => x === null)) {
    f.error(
      'L12',
      'verification is half-filled: method, checked_at, muse_version and grade must all be set, or all be null',
    );
    return;
  }
  if (v.grade !== gradeFor(v.fidelity_score)) {
    f.error(
      'L12',
      `grade ${v.grade ?? '?'} does not match score ${v.fidelity_score} (that score is grade ${gradeFor(v.fidelity_score)})`,
    );
  }
  if (v.scores !== undefined) {
    const weighted = Math.round(
      (v.scores.structure * SCORE_WEIGHTS.structure +
        v.scores.content * SCORE_WEIGHTS.content +
        v.scores.behaviour * SCORE_WEIGHTS.behaviour +
        v.scores.visual * SCORE_WEIGHTS.visual) /
        100,
    );
    if (weighted !== v.fidelity_score) {
      f.error(
        'L12',
        `fidelity_score ${v.fidelity_score} is not the weighted sum of scores (${weighted})`,
      );
    }
  }
  if (v.fidelity_score < PUBLISH_BAR) {
    f.draft('L12', `fidelity score ${v.fidelity_score} is below the publish bar of ${PUBLISH_BAR}`);
  }
  for (const id of v.failed_checks ?? []) {
    const check = checks.get(id);
    if (check === undefined) {
      f.error('L12', `failed_checks names "${id}", which is not in spec.checklist`);
    } else if (CRITICAL_CATEGORIES.includes(check.category)) {
      f.draft(
        'L12',
        `critical check "${id}" (${check.category}) failed; a critical failure blocks publishing whatever the score`,
      );
    }
  }
}

function lintChecklist(m: Manifest, prompt: string, f: Findings) {
  const ids = new Set<string>();
  for (const c of m.spec.checklist) {
    if (ids.has(c.id)) f.error('CHECKLIST', `checklist id "${c.id}" is used more than once`);
    ids.add(c.id);
  }
  for (const category of CHECKLIST_CATEGORIES) {
    if (!m.spec.checklist.some((c) => c.category === category)) {
      f.error(
        'CHECKLIST',
        `spec.checklist has no "${category}" check; every category needs at least one`,
      );
    }
  }
  // L14
  if (!m.spec.app.starts_empty) f.error('L14', 'spec.app.starts_empty must be true');
  if (!prompt.includes(STARTS_EMPTY_RULE))
    f.error('L14', 'prompt.txt does not state the starts-empty rule');
}

// ---------------------------------------------------------------------------
// Integrity
// ---------------------------------------------------------------------------

/** Checks every asset. Returns the paths of assets that are really in the bundle. */
function checkAssets(dir: string, m: Manifest, f: Findings): Set<string> {
  const present = new Set<string>();
  const paths = new Set<string>();
  let demoBytes = 0;

  const load = (path: string, hash: string | null, what: string, blocker?: 'screenshots') => {
    if (paths.has(path)) f.error('INTEGRITY', `${path} is declared more than once`);
    paths.add(path);
    const full = join(dir, path);
    if (!existsSync(full)) {
      f.error(
        'INTEGRITY',
        `${what} ${path} is declared in the manifest but the file is not in the bundle`,
        blocker,
      );
      return undefined;
    }
    const bytes = readFileSync(full);
    if (hash === null) {
      f.error(
        'INTEGRITY',
        `${path}: sha256 is null. Record it with \`ohhana build\`, or upload the bundle and Ohhana records it`,
      );
    } else if (hash !== sha256(bytes)) {
      f.error('INTEGRITY', `${path}: sha256 does not match the file's bytes`);
    }
    present.add(path);
    return bytes;
  };

  const image = (
    asset: { path: string; sha256: string | null; width: number | null; height: number | null },
    what: 'screenshot' | 'cover' | 'icon',
  ) => {
    const bytes = load(
      asset.path,
      asset.sha256,
      what,
      what === 'screenshot' ? 'screenshots' : undefined,
    );
    if (bytes === undefined) return;
    const limit =
      what === 'cover' ? LIMITS.cover : what === 'icon' ? LIMITS.icon : LIMITS.screenshot;
    if (bytes.length > limit)
      f.error('L13', `${asset.path} is ${size(bytes.length)}; the limit is ${size(limit)}`);
    const info = readImage(bytes);
    if (info === undefined) {
      f.error(
        'INTEGRITY',
        `${asset.path} is not a PNG or WebP image (JPEG and GIF are not allowed)`,
      );
      present.delete(asset.path);
      return;
    }
    if (!asset.path.endsWith(`.${info.format}`)) {
      f.error(
        'INTEGRITY',
        `${asset.path} is a ${info.format.toUpperCase()} file with the wrong extension`,
      );
    }
    if (asset.width !== info.width || asset.height !== info.height) {
      f.error(
        'INTEGRITY',
        `${asset.path} is ${info.width}×${info.height}; the manifest says ${asset.width ?? 'null'}×${asset.height ?? 'null'}`,
      );
    }
    if (
      what === 'cover' &&
      (info.width !== LIMITS.coverWidth || info.height !== LIMITS.coverHeight)
    ) {
      f.error('L13', `${asset.path} must be ${LIMITS.coverWidth}×${LIMITS.coverHeight}`);
    }
    if (what === 'icon') {
      if (
        info.width !== info.height ||
        info.width < LIMITS.iconMinSide ||
        info.width > LIMITS.iconMaxSide
      )
        f.error(
          'ICON',
          `${asset.path} is ${info.width}×${info.height}; the icon is square, ${LIMITS.iconMinSide}–${LIMITS.iconMaxSide} px a side`,
        );
      if (!asset.path.endsWith(`.${info.format}`)) present.delete(asset.path);
      if (looksBlank(bytes, info))
        f.error('ICON', `${asset.path} looks blank; the icon must be a real image`);
    }
    if (what === 'screenshot') {
      if (
        Math.min(info.width, info.height) < LIMITS.screenshotMinShortSide ||
        Math.max(info.width, info.height) < LIMITS.screenshotMinLongSide
      ) {
        f.error(
          'L13',
          `${asset.path} is ${info.width}×${info.height}; a screenshot's short side is at least ${LIMITS.screenshotMinShortSide} px and its long side at least ${LIMITS.screenshotMinLongSide} px`,
        );
      }
      if (looksBlank(bytes, info)) {
        f.error(
          'INTEGRITY',
          `${asset.path} looks blank or like a placeholder, not a screenshot of a real Space`,
        );
        present.delete(asset.path);
      }
    }
    for (const kind of info.metadata) {
      f.error('PRIVACY', `${asset.path} carries ${kind} metadata; strip it`);
    }
    for (const text of info.text) {
      for (const hit of findPersonalData(text)) {
        f.error('PRIVACY', `${asset.path}: image metadata contains a ${hit.kind}: "${hit.match}"`);
      }
    }
  };

  image(m.assets.cover, 'cover');
  if (m.assets.icon) image(m.assets.icon, 'icon');
  m.assets.screenshots.forEach((shot, i) => {
    const prefix = String(i + 1).padStart(2, '0');
    if (!shot.path.startsWith(`assets/screenshots/${prefix}-`)) {
      f.error(
        'INTEGRITY',
        `${shot.path}: screenshot ${i + 1} in manifest order must be named ${prefix}-<name>`,
      );
    }
    image(shot, 'screenshot');
  });
  const ratios = m.assets.screenshots
    .filter((shot) => shot.width && shot.height)
    .map((shot) => ({ path: shot.path, ratio: shot.width! / shot.height! }));
  const first = ratios[0];
  for (const shot of ratios.slice(1))
    if (first && Math.abs(shot.ratio / first.ratio - 1) > LIMITS.screenshotAspectTolerance)
      f.warning(
        'L13',
        `${shot.path} has a different aspect ratio from ${first.path}; capture every screenshot at the same viewport (default 390×844 at 2×), cropped to the app shell`,
      );
  for (const demo of m.assets.demos ?? []) {
    const bytes = load(demo.path, demo.sha256, 'demo');
    if (bytes === undefined) continue;
    demoBytes += bytes.length;
    if (bytes.length > LIMITS.demo)
      f.error('L13', `${demo.path} is ${size(bytes.length)}; the limit is ${size(LIMITS.demo)}`);
    if (bytes.toString('latin1', 4, 8) !== 'ftyp')
      f.error('INTEGRITY', `${demo.path} is not an MP4 file`);
  }
  if (demoBytes > LIMITS.demos)
    f.error('L13', `demos total ${size(demoBytes)}; the limit is ${size(LIMITS.demos)}`);

  let total = 0;
  for (const file of listFiles(dir)) {
    const bytes = statSync(join(dir, file)).size;
    if (file.split('/').at(-1) === '.gitkeep') continue;
    total += bytes;
    if (!GENERATED.includes(file) && !paths.has(file)) {
      f.error('INTEGRITY', `${file} is in the bundle but the manifest does not reference it`);
    }
  }
  if (total > LIMITS.bundle)
    f.error('L13', `bundle is ${size(total)}; the limit is ${size(LIMITS.bundle)}`);
  return present;
}

function checkTextFile(
  dir: string,
  name: string,
  limit: number | undefined,
  f: Findings,
): string | undefined {
  const full = join(dir, name);
  if (!existsSync(full)) return undefined;
  const bytes = readFileSync(full);
  if (limit !== undefined && bytes.length > limit) {
    f.error('L13', `${name} is ${size(bytes.length)}; the limit is ${size(limit)}`);
  }
  return bytes.toString('utf8');
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/** Validates a template source tree (the unpacked contents of a .oh bundle). */
export function validateBundle(dir: string): Report {
  const f = new Findings();
  const done = (manifest?: Manifest): Report => ({
    dir,
    status: f.list.some((x) => x.severity === 'error')
      ? 'fail'
      : f.list.some((x) => x.severity === 'draft')
        ? 'draft'
        : 'pass',
    findings: f.list,
    ...(manifest ? { manifest } : {}),
  });

  const manifestText = checkTextFile(dir, 'manifest.json', LIMITS.manifest, f);
  if (manifestText === undefined) {
    f.error('SCHEMA', 'manifest.json not found');
    return done();
  }
  let data: unknown;
  try {
    data = JSON.parse(manifestText);
  } catch (err) {
    f.error(
      'SCHEMA',
      `manifest.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
    return done();
  }
  // A manifest that does not match the schema has no reliable shape to lint.
  if (!checkSchema(data, f)) return done();
  const m = data;
  if (Buffer.byteLength(JSON.stringify(m.spec)) > LIMITS.spec)
    f.error('L13', 'spec exceeds the 200 KB storage ceiling');

  if (m.id !== `template:${m.slug}`) f.error('META', `id must be template:${m.slug}`);
  if (m.spec.app.name !== m.name)
    f.error('META', `spec.app.name ("${m.spec.app.name}") must equal name ("${m.name}")`);

  // Generation check: the submitted files must be exactly what the manifest generates.
  const expectedPrompt = renderPrompt(m);
  const expectedRecipe = renderRecipe(m, expectedPrompt);
  const prompt = checkTextFile(dir, 'prompt.txt', LIMITS.prompt, f);
  const recipe = checkTextFile(dir, 'template.md', LIMITS.recipe, f);
  for (const [name, actual, expected] of [
    ['prompt.txt', prompt, expectedPrompt],
    ['template.md', recipe, expectedRecipe],
  ] as const) {
    if (actual === undefined) {
      f.error(
        'GENERATION',
        `${name} not found. Generate it with build_template or \`ohhana build\`, or upload without the generated files and Ohhana writes them`,
      );
    } else if (actual !== expected) {
      f.error(
        'GENERATION',
        `${name} is not what manifest.json generates (${firstDifference(expected, actual)}). It was hand-edited or is stale: edit the manifest, then leave this file out of the upload so Ohhana writes it, or run \`ohhana build\``,
      );
    }
  }
  const skill = checkTextFile(dir, 'skill.md', LIMITS.skill, f);
  if (skill === undefined) {
    f.error(
      'SKILL',
      'skill.md not found. Leave it out of the upload and Ohhana adds it, or run `ohhana build`',
    );
  } else if (!acceptedEmbeddedSkill(skill, m.template_format_version)) {
    f.error(
      'SKILL',
      'skill.md does not match a released skill compatible with this template format. Leave it out of the upload and Ohhana adds it, or run `ohhana build`',
    );
  }

  // Lint the files as submitted; where one is missing, lint what would be generated.
  const lintPrompt = prompt ?? expectedPrompt;
  const lintRecipe = recipe ?? expectedRecipe;
  lintSlots(m, lintPrompt, lintRecipe, f);
  if (extractPromptBlock(lintRecipe) !== lintPrompt) {
    f.error('L03', 'the prompt block in template.md is not byte-for-byte prompt.txt');
  }
  lintCollections(m, f);
  const present = checkAssets(dir, m, f);
  lintViews(m, present, f);
  for (const group of ['colors', 'typography', 'metrics'] as const) {
    for (const token of m.spec.design_tokens[group]) {
      if (!lintPrompt.includes(token.value)) {
        f.error(
          'L07',
          `design token ${group}/${token.id} (${token.value}) does not appear in prompt.txt`,
        );
      }
    }
  }
  lintBrief(m, f);
  lintDates(m, f);
  lintPersonalData(m, f);
  lintAmbiguities(m, f);
  lintChangelog(m, f);
  lintVerification(m, f);
  lintChecklist(m, lintPrompt, f);

  for (const leaf of stringLeaves({
    slots: m.slots,
    ambiguities: m.ambiguities ?? [],
    spec: m.spec,
    description: m.description,
    brief: m.brief ?? {},
  })) {
    for (const hit of findInjection(leaf.text)) {
      f.warning('INJECTION', `${leaf.path}: ${hit.kind}: "${hit.match}". Flagged for human review`);
    }
  }
  return done(m);
}
