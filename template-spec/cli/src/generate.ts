/**
 * Generation: manifest.json -> prompt.txt and recipe.md (DESIGN.md §1.2, §1.6).
 *
 * Both renderers are pure functions of the manifest: same manifest, same bytes.
 * Neither adds a fact the manifest does not have. The only text they bring of
 * their own is fixed presentation and the fixed install instructions below,
 * which are the same for every template.
 */
import {
  COMMUNITY_LICENSE,
  CRITICAL_CATEGORIES,
  PUBLISH_BAR,
  type Ambiguity,
  type Collection,
  type CollectionField,
  type FieldValue,
  type Manifest,
  type RefEntry,
  type Slot,
  type Token,
} from './types';

/** The starts-empty rule, stated verbatim in every prompt (lint L14). */
export const STARTS_EMPTY_RULE =
  'Start empty: no logged progress, no history, no personal data, and no example shown as if it were real. Everything in the built app is either this scaffold or an answer I gave you.';

export const PROMPT_START = '<!-- prompt:start -->';
export const PROMPT_END = '<!-- prompt:end -->';
export const SLOTS_START = '<!-- slots:start -->';
export const SLOTS_END = '<!-- slots:end -->';
export const TEMPLATE_SKILL_START = '<!-- template-skill:start -->';
export const TEMPLATE_SKILL_END = '<!-- template-skill:end -->';
const FENCE = '````';

const EXAMPLE_LABEL = 'Example only';
const CUSTOMIZATION_RULE =
  'Follow this template’s install playbook: ask at most five unanswered questions in one compact pass, prioritizing slots with no default and open choices. Use declared defaults without asking; list them briefly as settings the owner can change. Never ask again for an answer already supplied. If the owner supplies answers or says “go”, build immediately without a second confirmation. Skipped slots use their defaults; null means a visible empty state. Never invent an answer to an open choice or turn an example into owner data.';

/** Ambiguities the installing owner answers in the interview without a slot. */
export function openChoices(manifest: Manifest): Ambiguity[] {
  return (manifest.ambiguities ?? []).filter(
    (a) => a.resolution === 'user_choice_at_install' && a.slot === undefined,
  );
}

/** "the 4 customization slots", "the 1 open choice". */
function count(n: number, noun: string): string {
  return `the ${n} ${noun}${n === 1 ? '' : 's'}`;
}

function plain(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** An example value, always carrying the example-only label exactly once. */
export function labelledExample(value: unknown): string {
  const text = plain(value);
  return text.toLowerCase().startsWith(EXAMPLE_LABEL.toLowerCase())
    ? text
    : `${EXAMPLE_LABEL}: ${text}`;
}

function slotConstraints(slot: Slot): string | undefined {
  const parts: string[] = [];
  if (slot.options) parts.push(`one of ${slot.options.join(' / ')}`);
  if (slot.min !== undefined) parts.push(`min ${slot.min}`);
  if (slot.max !== undefined) parts.push(`max ${slot.max}`);
  if (slot.min_items !== undefined) parts.push(`at least ${slot.min_items} item(s)`);
  if (slot.max_items !== undefined) parts.push(`at most ${slot.max_items} item(s)`);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

function isRefList(value: FieldValue): value is RefEntry[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'object');
}

function itemName(manifest: Manifest, collectionId: string | undefined, ref: string): string {
  const target = manifest.spec.collections.find((c) => c.id === collectionId);
  return target?.items.find((i) => i.id === ref)?.name ?? ref;
}

/** One field value as a single line of text. */
function fieldText(manifest: Manifest, field: CollectionField, value: FieldValue): string {
  if (typeof value === 'string') return value;
  if (!isRefList(value)) return value.map((step, i) => `${i + 1}) ${step}`).join(' ');
  const parts: string[] = [];
  let group: string | undefined;
  for (const entry of value) {
    const name = itemName(manifest, field.ref_collection, entry.ref);
    const text = entry.note === undefined ? name : `${name} (${entry.note})`;
    if (entry.group !== undefined && entry.group !== group) {
      group = entry.group;
      parts.push(`[${group}] ${text}`);
    } else {
      parts.push(text);
    }
  }
  return parts.join('; ');
}

function requiredLabels(collection: Collection): string {
  return collection.fields
    .filter((f) => f.required)
    .map((f) => f.label)
    .join(', ');
}

// ---------------------------------------------------------------------------
// prompt.txt
// ---------------------------------------------------------------------------

function promptSlot(slot: Slot, index: number): string[] {
  const lines = [
    `${index + 1}. ${slot.placeholder} — ${slot.label} (${slot.required ? 'required' : 'optional'}, ${slot.type})`,
    `   ${slot.description}`,
    `   Ask me: ${slot.prompt_question}`,
  ];
  const constraints = slotConstraints(slot);
  if (constraints !== undefined) lines.push(`   Allowed: ${constraints}`);
  lines.push(
    slot.default === null
      ? '   Default: none. Ask me; if I skip it, leave it visibly empty.'
      : `   Default: ${plain(slot.default)}`,
  );
  if (slot.example !== null) lines.push(`   ${labelledExample(slot.example)}`);
  return lines;
}

function promptTokens(label: string, tokens: Token[]): string[] {
  if (tokens.length === 0) return [];
  return [`- ${label}:`, ...tokens.map((t) => `  - ${t.value} — ${t.usage}`)];
}

function promptCollection(manifest: Manifest, collection: Collection): string[] {
  const lines = [
    `${collection.title.toUpperCase()} — ${collection.items.length} × ${collection.item_noun}`,
  ];
  if (collection.description !== undefined) lines.push(collection.description);
  const required = requiredLabels(collection);
  if (required !== '') lines.push(`Every ${collection.item_noun} has: ${required}.`);
  collection.items.forEach((item, i) => {
    lines.push(`${i + 1}. ${item.name}`);
    for (const field of collection.fields) {
      const value = item.values[field.id];
      if (value === undefined) continue;
      lines.push(`   ${field.label}: ${fieldText(manifest, field, value)}`);
    }
  });
  return lines;
}

/** The exact master prompt. Ends with one newline. */
export function renderPrompt(manifest: Manifest): string {
  const { spec, slots } = manifest;
  const choices = openChoices(manifest);
  const out: string[] = [];
  const section = (lines: string[]) => {
    if (lines.length > 0) out.push(lines.join('\n'));
  };

  section([
    `Build me a ${spec.app.form_factor} ${spec.app.kind} called ${spec.app.name}, exactly to this spec.`,
  ]);
  section([spec.app.summary]);
  section([
    'This is a template: a scaffold, build instructions and a design language. It is not a fixed copy of anyone else’s app. The slots below are mine to fill in; everything else stays as specified.',
  ]);

  const asks: string[] = [];
  if (slots.length > 0) asks.push(count(slots.length, 'customization slot'));
  if (choices.length > 0) asks.push(count(choices.length, 'open choice'));
  if (asks.length > 0) {
    section([
      'ASK ME FIRST',
      `Review ${asks.join(' and ')} below. ${CUSTOMIZATION_RULE} Anything marked "${EXAMPLE_LABEL}" is an illustration, not an owner answer.`,
    ]);
  }

  if (slots.length > 0) {
    section([`CUSTOMIZATION SLOTS (${slots.length})`, ...slots.flatMap(promptSlot)]);
  } else {
    section([
      'CUSTOMIZATION SLOTS (0)',
      'This template has no customization slots. Build it as specified.',
    ]);
  }

  if (choices.length > 0) {
    section([
      `OPEN CHOICES (${choices.length})`,
      ...choices.flatMap((a, i) => [
        `${i + 1}. ${a.id} — ${a.description}`,
        `   Options: ${a.options.join(' / ')}`,
        `   Ask me: ${a.prompt_question ?? 'Which should it be?'}`,
        '   Do not pick one silently.',
      ]),
    ]);
  }

  section(['STARTS EMPTY', STARTS_EMPTY_RULE]);

  const shell =
    spec.app.shell_width_px === undefined
      ? ''
      : `, ${spec.app.shell_width_px}px app shell, centered`;
  section([
    'DESIGN',
    `- Form factor: ${spec.app.form_factor}${shell}.`,
    spec.app.tabs.length > 0
      ? `- Navigation: tabs, in this order: ${spec.app.tabs.join(' / ')}.`
      : '- Navigation: a single view, no tabs.',
    ...promptTokens('Colors', spec.design_tokens.colors),
    ...promptTokens('Typography', spec.design_tokens.typography),
    ...promptTokens('Metrics', spec.design_tokens.metrics),
    ...(spec.design_tokens.notes ?? []).map((n) => `- ${n}`),
  ]);

  section([
    `VIEWS (${spec.views.length})`,
    ...spec.views.flatMap((view, i) => [
      `${i + 1}. ${view.title} (${view.kind}) — ${view.description}`,
      ...view.elements.map((e) => `   - ${e}`),
    ]),
  ]);

  for (const collection of spec.collections) section(promptCollection(manifest, collection));

  if (spec.behaviour.length > 0) {
    section([
      'BEHAVIOUR',
      ...spec.behaviour.flatMap((group) => [group.title, ...group.rules.map((r) => `- ${r}`)]),
    ]);
  }

  section([
    'PERSISTENCE',
    `- Scope: ${spec.persistence.scope}`,
    `- Storage: ${spec.persistence.storage}`,
    ...(spec.persistence.survives_refresh.length > 0
      ? [`- Survives a refresh: ${spec.persistence.survives_refresh.join('; ')}`]
      : []),
    ...spec.persistence.rules.map((r) => `- ${r}`),
  ]);

  section([
    `BEFORE YOU FINISH, VERIFY (${spec.checklist.length} checks)`,
    ...spec.checklist.map((c, i) => `${i + 1}. ${c.check}`),
    'Tell me the result of every check honestly, including anything that differs from this spec.',
  ]);

  section([renderTemplateSkill(manifest).trimEnd()]);

  return out.join('\n\n') + '\n';
}

// ---------------------------------------------------------------------------
// recipe.md
// ---------------------------------------------------------------------------

function cell(text: string): string {
  return text.replaceAll('|', '\\|').replaceAll('\n', ' ');
}

function table(header: string[], rows: string[][]): string[] {
  return [
    `| ${header.map(cell).join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ];
}

/** A complete per-template Skill, derived only from the manifest and shared workflow. */
export function renderTemplateSkill(manifest: Manifest): string {
  const { spec, slots } = manifest;
  const playbook = spec.playbook;
  const out: string[] = [
    TEMPLATE_SKILL_START,
    '## Template Skill',
    '',
    `Use this playbook to install, customize, build and operate ${manifest.name} (v${manifest.version}). Apply the global Ohhana Skill's platform rules as well.`,
    '',
  ];
  const steps = (heading: string, values: string[]) => {
    out.push(`### ${heading}`, '', ...values.map((value, i) => `${i + 1}. ${value}`), '');
  };
  steps('Install', [
    'Browse, download and install without an account. Validate the downloaded bundle and read its manifest, master prompt and screenshot references before building; stop if validation fails.',
    ...playbook.install,
  ]);
  out.push('### Customize: owner questions and slot defaults', '', CUSTOMIZATION_RULE, '');
  if (slots.length === 0) out.push('No customization slots: build the declared scaffold.', '');
  else
    out.push(
      ...table(
        ['Slot', 'Question', 'Default if skipped', 'Validation'],
        slots.map((slot) => [
          slot.placeholder,
          slot.prompt_question,
          slot.default === null ? 'None; leave visibly empty.' : plain(slot.default),
          `${slot.type}; ${slot.required ? 'required' : 'optional'}${slotConstraints(slot) === undefined ? '' : `; ${slotConstraints(slot)}`}`,
        ]),
      ),
      '',
    );
  for (const choice of openChoices(manifest)) {
    out.push(
      `- Open choice ${choice.id}: ${choice.prompt_question ?? choice.description} Options: ${choice.options.join(' / ')}. No default is declared: ask the owner; do not silently decide.`,
    );
  }
  if (openChoices(manifest).length > 0) out.push('');
  steps('Build in this order', playbook.build);
  out.push(
    '### Verify against the checklist and screenshots',
    '',
    'Build a fresh copy with empty owner data. Run every check below, capture the same views and states as the references, and report each pass, failure or unavailable comparison honestly. Compare structure, content, behaviour and visuals; fix failures and rerun affected checks before declaring completion. Missing screenshots are a verification blocker, never evidence of a match.',
    '',
    ...spec.checklist.map((check) => `- [ ] ${check.id} (${check.category}): ${check.check}`),
    '',
    ...manifest.assets.screenshots.map(
      (shot) =>
        `- Screenshot: ${shot.path}; views: ${shot.views.join(', ')}. ${shot.alt} ${shot.caption}${shot.sha256 === null ? ' Not captured yet: comparison is blocked.' : ''}`,
    ),
    '',
    `Record the tested Muse version, date, failed checks and fidelity score. The publish bar is ${PUBLISH_BAR}/100 with no critical check failed; never claim a score without a fresh-build comparison.`,
    '',
  );
  steps('Use and operate the Space', playbook.operate);
  steps('Update and merge while preserving owner data', [
    'Register the successful install locally with template ID/version, installed base manifest, owner slot answers and customizations. Check for template updates on each use and daily when scheduling is available; if scheduling is unavailable, report that limitation and check on the next use.',
    'Before applying an update, validate it and snapshot the current Space and owner data. Compare the installed base, incoming template and current customized Space: apply template changes only where the owner has not changed the same content. Preserve owner answers, personal data and local edits; keep conflicts unchanged and ask the owner to resolve them.',
    ...playbook.update,
    'After merging, rerun this template’s checklist and screenshot comparisons. On failure, restore the snapshot and pin the last working template version. On success, record the new base/version and tell the owner what changed in one line.',
  ]);
  out.push(
    '### Troubleshoot common failures',
    '',
    ...table(
      ['Symptom', 'Action'],
      playbook.troubleshooting.map((entry) => [entry.symptom, entry.action]),
    ),
    '',
  );
  steps('What not to change', playbook.do_not_change);
  out.push(TEMPLATE_SKILL_END);
  return out.join('\n') + '\n';
}

/** What a template may say about its fidelity, and nothing stronger (DESIGN.md §1.9). */
export function fidelityClaim(manifest: Manifest): string {
  const v = manifest.verification;
  if (v.method === null || v.checked_at === null || v.muse_version === null || v.grade === null) {
    return 'Not verified yet. No fresh-paste test has been recorded, so this template is a draft and cannot be published.';
  }
  const record = `fidelity ${v.fidelity_score}/100, grade ${v.grade} (${v.checked_at}, Muse ${v.muse_version}, ${v.method})`;
  const failed = v.failed_checks ?? [];
  if (failed.length > 0) return `Below the publish bar: ${record}; failed: ${failed.join(', ')}.`;
  if (v.fidelity_score >= 90) return `Verified reproduction — ${record}.`;
  if (v.fidelity_score >= PUBLISH_BAR) return `Tested — ${record}.`;
  return `Below the publish bar: ${record}.`;
}

const TABLE_CELL_MAX = 60;

function recipeCollection(manifest: Manifest, collection: Collection): string[] {
  const lines: string[] = [];
  if (collection.description !== undefined) lines.push(collection.description, '');
  const required = requiredLabels(collection);
  if (required !== '') lines.push(`Every ${collection.item_noun} has: ${required}.`, '');

  const columns = collection.fields.filter(
    (f) =>
      f.type === 'text' &&
      collection.items.every((item) => {
        const value = item.values[f.id];
        return value === undefined || (typeof value === 'string' && value.length <= TABLE_CELL_MAX);
      }),
  );
  if (columns.length > 0) {
    lines.push(
      ...table(
        [collection.item_noun, ...columns.map((f) => f.label)],
        collection.items.map((item) => [
          item.name,
          ...columns.map((f) => {
            const value = item.values[f.id];
            return typeof value === 'string' ? value : '—';
          }),
        ]),
      ),
      '',
    );
  }

  const detailFields = collection.fields.filter((f) => !columns.includes(f));
  if (detailFields.length > 0) {
    collection.items.forEach((item, i) => {
      lines.push(`#### ${i + 1}. ${item.name}`, '');
      for (const field of detailFields) {
        const value = item.values[field.id];
        if (value === undefined) continue;
        if (typeof value === 'string') {
          lines.push(`- **${field.label}:** ${value}`);
        } else if (isRefList(value)) {
          lines.push(`- **${field.label}:** ${fieldText(manifest, field, value)}`);
        } else {
          lines.push(`- **${field.label}:**`, ...value.map((v, n) => `  ${n + 1}. ${v}`));
        }
      }
      lines.push('');
    });
  }
  while (lines.at(-1) === '') lines.pop();
  return lines;
}

function recipeAmbiguity(a: Ambiguity): string[] {
  const lines = [`> **⚠ Ambiguity — \`${a.id}\`.** ${a.description}`, '>'];
  lines.push(`> Options: ${a.options.join(' / ')}.`);
  if (a.resolution === 'resolved') {
    lines.push(`> Resolved by the author: **${a.resolved_value ?? '?'}** — ${a.reason ?? '?'}`);
  } else if (a.resolution === 'user_choice_at_install') {
    lines.push(
      a.slot === undefined
        ? `> Your choice at install: Muse asks you — “${a.prompt_question ?? 'Which should it be?'}” It does not pick for you.`
        : `> Your choice at install, through the slot \`{{${a.slot}}}\`.`,
    );
  } else {
    lines.push('> **Unresolved.** This template cannot be published until it is.');
  }
  return lines;
}

/** The human-readable spec. Contains prompt.txt byte-for-byte between the prompt markers. */
export function renderRecipe(manifest: Manifest, prompt: string): string {
  const { spec, slots } = manifest;
  const out: string[] = [];
  const block = (lines: string[]) => out.push(lines.join('\n'));
  let n = 0;
  const numbered = (title: string) => `## ${String(++n).padStart(2, '0')} ${title}`;

  block([
    '<!-- GENERATED by `muse-recipe build` from manifest.json. Do not edit this file: edit the manifest and rebuild. -->',
  ]);
  block([`Muse Recipe · ${manifest.categories.join(' · ')}`]);
  block([`# ${manifest.name}`]);
  block([`**${manifest.tagline}**`]);
  block([manifest.description]);
  if (manifest.brief !== undefined) {
    const brief = manifest.brief;
    const list = (title: string, lines: string[]) =>
      lines.length === 0 ? [] : [[`**${title}**`, '', ...lines.map((line) => `- ${line}`)]];
    for (const part of [
      ['**What it does**', '', brief.what_it_does],
      ...list('How people use it', brief.how_to_use),
      ...list('Caveats', brief.caveats),
      ...list('How your Muse customizes it', brief.customization),
    ])
      block(part);
  }
  block([
    '1. **Copy the prompt** — one block, everything included.',
    slots.length > 0
      ? '2. **Paste it into Muse** — answer the short customization interview, or say “go” to build with defaults and visible empty states.'
      : '2. **Paste it into Muse** — it builds your own copy.',
    '3. **Make it yours** — your answers fill the slots. No one else’s data comes along.',
  ]);

  const author =
    manifest.author.profile_url === undefined
      ? manifest.author.display_name
      : `[${manifest.author.display_name}](${manifest.author.profile_url})`;
  block(
    table(
      ['', ''],
      [
        ['Version', manifest.version],
        ['Template format', manifest.template_format_version],
        ['Slots', String(slots.length)],
        ['Views', String(spec.views.length)],
        ...spec.collections.map((c) => [c.title, `${c.items.length} × ${c.item_noun}`]),
        ['Starts empty', spec.app.starts_empty ? 'Yes' : 'No'],
        ['Needs Muse', `${manifest.compatibility.muse_min_version} or newer`],
        [
          'Licence',
          `Free to use and remix, with credit (${manifest.license ?? COMMUNITY_LICENSE})`,
        ],
        ['Author', author],
        ['Fidelity', fidelityClaim(manifest)],
      ],
    ),
  );
  if (manifest.deprecated !== undefined) {
    const replacement =
      manifest.superseded_by === undefined ? '' : ` Replaced by \`${manifest.superseded_by}\`.`;
    block([`> **No longer maintained.** ${manifest.deprecated.reason}${replacement}`]);
  }

  block(['## The master prompt']);
  block(['Copy this whole block and paste it into Muse.']);
  block([PROMPT_START, `${FENCE}text`, prompt + FENCE, PROMPT_END]);
  block([
    'The prompt is the complete spec. Everything below restates it so you can read it before you paste.',
  ]);
  block([renderTemplateSkill(manifest).trimEnd()]);

  block([numbered('App structure & design')]);
  block([spec.app.summary]);
  block([
    `- **Form factor:** ${spec.app.form_factor}${spec.app.shell_width_px === undefined ? '' : `, ${spec.app.shell_width_px}px app shell`}`,
    spec.app.tabs.length > 0
      ? `- **Tabs:** ${spec.app.tabs.join(' / ')}`
      : '- **Tabs:** none, a single view',
    `- **Starts empty:** ${STARTS_EMPTY_RULE}`,
  ]);
  const tokenRows = (kind: string, tokens: Token[]) => tokens.map((t) => [kind, t.value, t.usage]);
  block(
    table(
      ['Token', 'Value', 'Used for'],
      [
        ...tokenRows('Color', spec.design_tokens.colors),
        ...tokenRows('Typography', spec.design_tokens.typography),
        ...tokenRows('Metric', spec.design_tokens.metrics),
      ],
    ),
  );
  if ((spec.design_tokens.notes ?? []).length > 0) {
    block((spec.design_tokens.notes ?? []).map((note) => `- ${note}`));
  }

  block([numbered('Views')]);
  for (const view of spec.views) {
    const shots = manifest.assets.screenshots.filter((s) => s.views.includes(view.id));
    block([
      `### ${view.title}`,
      '',
      `*${view.kind}* — ${view.description}`,
      '',
      ...view.elements.map((e) => `- ${e}`),
      ...(shots.length > 0
        ? ['', `Screenshots: ${shots.map((s) => `\`${s.path}\``).join(', ')}`]
        : []),
    ]);
  }

  for (const collection of spec.collections) {
    block([numbered(collection.title)]);
    block(recipeCollection(manifest, collection));
  }

  block([numbered('Behaviour & persistence')]);
  for (const group of spec.behaviour) {
    block([`### ${group.title}`, '', ...group.rules.map((r) => `- ${r}`)]);
  }
  block([
    '### Persistence',
    '',
    `- **Scope:** ${spec.persistence.scope}`,
    `- **Storage:** ${spec.persistence.storage}`,
    ...(spec.persistence.survives_refresh.length > 0
      ? [`- **Survives a refresh:** ${spec.persistence.survives_refresh.join('; ')}`]
      : []),
    ...spec.persistence.rules.map((r) => `- ${r}`),
  ]);

  block([numbered('Make it yours')]);
  const slotLines: string[] = [SLOTS_START];
  if (slots.length === 0) {
    slotLines.push('This template has no customization slots.');
  } else {
    slotLines.push(
      `Slots: ${slots.length}. Muse uses declared defaults and asks only the questions selected by the install playbook. Everything else stays as specified.`,
    );
    slots.forEach((slot, i) => {
      slotLines.push(
        '',
        `### Slot ${i + 1} · ${slot.label}`,
        '',
        `\`${slot.placeholder}\` · ${slot.type} · ${slot.required ? 'required' : 'optional'}`,
        '',
        slot.description,
        '',
        `- **Customization question:** ${slot.prompt_question}`,
      );
      const constraints = slotConstraints(slot);
      if (constraints !== undefined) slotLines.push(`- **Allowed:** ${constraints}`);
      slotLines.push(
        slot.default === null
          ? '- **Default:** none. If you skip it, it stays visibly empty.'
          : `- **Default:** ${plain(slot.default)}`,
      );
      if (slot.example !== null) slotLines.push(`- **${labelledExample(slot.example)}**`);
    });
  }
  slotLines.push(SLOTS_END);
  block(slotLines);

  const ambiguities = manifest.ambiguities ?? [];
  if (ambiguities.length > 0) {
    block([numbered('Ambiguities in the source')]);
    block([
      'Where the source Space was unclear or contradicted itself, the template records it here instead of quietly picking a value.',
    ]);
    for (const a of ambiguities) block(recipeAmbiguity(a));
  }

  block([numbered('Verification checklist')]);
  block([
    `After Muse builds your copy, run these ${spec.checklist.length} checks. They are the same checks that close the prompt.`,
  ]);
  block(
    spec.checklist.map((c, i) => {
      const critical = CRITICAL_CATEGORIES.includes(c.category) ? ' **(critical)**' : '';
      return `${i + 1}. \`${c.id}\` · ${c.category}${critical} — ${c.check}`;
    }),
  );
  block([
    `**Fidelity:** ${fidelityClaim(manifest)}`,
    '',
    `Fidelity is a measured score against this spec and these screenshots (structure 30%, content 30%, behaviour 20%, visual 20%), on a recorded Muse version and date. It is never a guarantee of a pixel-identical rebuild. The publish bar is ${PUBLISH_BAR}/100 with no critical check failed.`,
  ]);

  block([numbered('Screenshots')]);
  block([
    'A visual reference for layout, order, spacing and colour. Where a screenshot and the spec disagree, the spec wins. Screenshots are never a source of data.',
  ]);
  const shot = (s: { path: string; sha256: string | null; alt: string; caption: string }) =>
    s.sha256 === null
      ? `- \`${s.path}\` — **not captured yet.** ${s.caption}`
      : `- ![${s.alt}](${s.path})\n  ${s.caption}`;
  block([
    ...manifest.assets.screenshots.map(shot),
    ...(manifest.assets.screenshots.length === 0 ? ['- **No screenshots declared.**'] : []),
  ]);
  block(['Cover:', '', shot(manifest.assets.cover)]);
  const demos = manifest.assets.demos ?? [];
  if (demos.length > 0) {
    block(['Demos:', '', ...demos.map((d) => `- \`${d.path}\` — ${d.alt}`)]);
  }

  block([numbered('Changelog')]);
  block(manifest.changelog.map((c) => `- **${c.version}** (${c.date}, ${c.type}) — ${c.summary}`));

  block(['---']);
  block([
    `${manifest.name} · \`${manifest.id}\` · v${manifest.version} · ${manifest.license ?? COMMUNITY_LICENSE} · by ${manifest.author.display_name}`,
    '',
    'Paste the prompt → your app, your data.',
  ]);

  return out.join('\n\n') + '\n';
}

/** The prompt block inside a recipe.md, or undefined when the markers are missing. */
export function extractPromptBlock(recipe: string): string | undefined {
  const open = `${PROMPT_START}\n${FENCE}text\n`;
  const close = `${FENCE}\n${PROMPT_END}`;
  const start = recipe.indexOf(open);
  if (start === -1) return undefined;
  const end = recipe.indexOf(close, start + open.length);
  if (end === -1) return undefined;
  return recipe.slice(start + open.length, end);
}

/** The "Make it yours" section of a recipe.md, or undefined when the markers are missing. */
export function extractSlotsBlock(recipe: string): string | undefined {
  const start = recipe.indexOf(SLOTS_START);
  const end = recipe.indexOf(SLOTS_END);
  if (start === -1 || end === -1 || end < start) return undefined;
  return recipe.slice(start + SLOTS_START.length, end);
}

const SLOT_TOKEN = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Every distinct {{...}} token in a text, in order of first appearance. */
export function slotTokens(text: string): string[] {
  const seen = new Set<string>();
  for (const match of text.matchAll(SLOT_TOKEN)) seen.add(match[1] ?? '');
  return [...seen];
}
