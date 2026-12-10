/**
 * A complete, valid template for the tests: a budget tracker. It is
 * deliberately nothing like Recipe #1 — the format has to work for any kind of
 * Space, so the rules are tested on a different one.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { buildBundle } from '../src/build';
import type { Manifest } from '../src/types';

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A greyscale PNG. `noise` fills it with pseudo-random pixels; otherwise it is flat. */
export function png(width: number, height: number, noise = true, extra: Buffer[] = []): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth; colour type 0 (greyscale) and the rest stay zero
  const raw = Buffer.alloc((width + 1) * height);
  if (noise) {
    let seed = width * 31 + height;
    for (let i = 0; i < raw.length; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      raw[i] = i % (width + 1) === 0 ? 0 : seed >> 16;
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    ...extra,
    chunk('IDAT', deflateSync(raw, { level: 1 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export const pngTextChunk = (text: string) => chunk('tEXt', Buffer.from(text, 'latin1'));

const SHOTS = ['overview', 'accounts', 'account-detail', 'add-entry', 'categories', 'settings'];

export function baseManifest(): Manifest {
  return {
    id: 'template:pocket-budget',
    slug: 'pocket-budget',
    name: 'Pocket Budget',
    tagline: 'One prompt. Your own budget tracker.',
    version: '1.1.0',
    template_format_version: '1.0.0',
    author: { display_name: 'Test Author', muse_account_id: 'acct_test_1' },
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
    license: 'CC-BY-4.0',
    categories: ['finance'],
    tags: ['budget'],
    description: 'A monthly budget tracker with accounts and spending categories. It starts empty.',
    brief: {
      what_it_does:
        'Tracks a month of spending against a target, across your accounts and categories.',
      how_to_use: [
        'Add an entry whenever you spend or receive money.',
        'Open Overview to see the month against your target.',
      ],
      caveats: ['It does not connect to a bank; every entry is typed in.'],
      customization: [
        'Your Muse asks for your currency and your monthly target.',
        'It asks which day your week starts on.',
      ],
    },
    compatibility: { muse_min_version: '2026.12', space_runtime: 'static', requires: [] },
    slots: [
      {
        id: 'YOUR_CURRENCY',
        placeholder: '{{YOUR_CURRENCY}}',
        label: 'Your currency',
        type: 'enum',
        required: true,
        default: 'USD',
        example: 'EUR',
        options: ['USD', 'EUR', 'GBP'],
        description: 'The currency every amount is shown in.',
        prompt_question: 'Which currency do you budget in?',
        sensitive: false,
      },
      {
        id: 'MONTHLY_TARGET',
        placeholder: '{{MONTHLY_TARGET}}',
        label: 'Monthly spending target',
        type: 'integer',
        required: false,
        default: null,
        example: 2000,
        min: 0,
        description: 'What you aim to spend in a month, in whole units.',
        prompt_question: 'What is your monthly spending target?',
        sensitive: false,
      },
      {
        id: 'ONE_OFF_NOTES',
        placeholder: '{{ONE_OFF_NOTES}}',
        label: 'One-off notes',
        type: 'override_map',
        required: false,
        default: {},
        example: { '2026-03-01': 'Example only: rent is due.' },
        description: 'A note shown on a single date.',
        prompt_question: 'Any date that needs a note?',
        sensitive: false,
      },
    ],
    ambiguities: [
      {
        id: 'week-start',
        description: 'The source Space starts weeks on Monday in one view and Sunday in another.',
        options: ['Monday', 'Sunday'],
        resolution: 'user_choice_at_install',
        prompt_question: 'Should weeks start on Monday or Sunday?',
      },
    ],
    spec: {
      playbook: {
        install: [
          'Confirm the Space is a monthly budget tracker with empty entries and the declared currency.',
        ],
        build: [
          'Build the Overview and Accounts views with the declared colors and typography.',
          'Add the account detail and entry form, then compute totals from entries and persist entries locally.',
        ],
        operate: [
          'Add an entry with amount, category and date; inspect the updated monthly total in Overview.',
        ],
        update: [
          'Keep saved entries, owner currency and target unchanged while merging new scaffold categories by their stable IDs.',
        ],
        do_not_change: ['Never prefill transaction history or delete saved entries automatically.'],
        troubleshooting: [
          {
            symptom: 'The total does not change after adding an entry.',
            action:
              'Check that the entry is saved for the current month and totals are computed from saved entries.',
          },
          {
            symptom: 'The spending target is empty.',
            action:
              'Leave the empty state until the owner supplies a target; an example is not a default.',
          },
        ],
      },
      app: {
        name: 'Pocket Budget',
        kind: 'budget tracker',
        form_factor: 'responsive',
        tabs: ['Overview', 'Accounts'],
        starts_empty: true,
        summary: 'Tracks spending against a monthly target, shown in {{YOUR_CURRENCY}}.',
      },
      design_tokens: {
        colors: [{ id: 'accent', value: '#0B6E4F', usage: 'buttons and totals' }],
        typography: [{ id: 'text', value: 'Inter', usage: 'everything' }],
        metrics: [{ id: 'radius', value: '12px', usage: 'cards' }],
      },
      views: [
        {
          id: 'overview',
          title: 'Overview',
          kind: 'tab',
          description: 'This month at a glance.',
          elements: [
            'Spent so far against {{MONTHLY_TARGET}}.',
            'The note for today: {{ONE_OFF_NOTES}}.',
          ],
        },
        {
          id: 'accounts',
          title: 'Accounts',
          kind: 'tab',
          description: 'Every account.',
          elements: ['One row per account type.'],
        },
        {
          id: 'account-detail',
          title: 'Account',
          kind: 'screen',
          description: 'One account.',
          elements: ['Entries, newest first.'],
        },
        {
          id: 'add-entry',
          title: 'Add entry',
          kind: 'overlay',
          description: 'A form for one entry.',
          elements: ['Amount, category, date.'],
        },
      ],
      collections: [
        {
          id: 'account-types',
          title: 'Account types',
          item_noun: 'account type',
          standalone: true,
          fields: [
            { id: 'icon', label: 'Icon', type: 'text', required: true },
            {
              id: 'categories',
              label: 'Categories',
              type: 'refs',
              required: true,
              ref_collection: 'categories',
            },
          ],
          items: [
            {
              id: 'everyday',
              name: 'Everyday',
              values: { icon: 'wallet', categories: [{ ref: 'food' }, { ref: 'transport' }] },
            },
          ],
        },
        {
          id: 'categories',
          title: 'Categories',
          item_noun: 'category',
          standalone: false,
          fields: [
            { id: 'colour', label: 'Colour', type: 'text', required: true },
            { id: 'hints', label: 'Hints', type: 'list', required: true },
          ],
          items: [
            {
              id: 'food',
              name: 'Food',
              values: { colour: 'green', hints: ['Groceries', 'Eating out'] },
            },
            { id: 'transport', name: 'Transport', values: { colour: 'blue', hints: ['Fares'] } },
          ],
        },
      ],
      behaviour: [{ id: 'totals', title: 'Totals', rules: ['Totals are computed from entries.'] }],
      persistence: {
        scope: 'per month',
        storage: 'local storage',
        survives_refresh: ['entries'],
        rules: ['Entries are never deleted automatically.'],
      },
      checklist: [
        { id: 'loads', category: 'builds', check: 'The app loads with no errors.' },
        { id: 'empty', category: 'starts_empty', check: 'There are no entries.' },
        { id: 'tabs', category: 'structure', check: 'Tabs are Overview and Accounts.' },
        { id: 'items', category: 'content', check: 'Both categories are present.' },
        { id: 'totals', category: 'behaviour', check: 'Adding an entry changes the total.' },
        { id: 'look', category: 'visual', check: 'The accent colour matches.' },
      ],
    },
    assets: {
      cover: {
        path: 'assets/cover.png',
        sha256: null,
        width: null,
        height: null,
        alt: 'Pocket Budget',
        caption: 'Marketplace card.',
      },
      screenshots: SHOTS.map((name, i) => ({
        path: `assets/screenshots/0${i + 1}-${name}.png`,
        sha256: null,
        width: null,
        height: null,
        alt: `The ${name} view.`,
        caption: `Compare the ${name} view.`,
        views:
          [
            ['overview'],
            ['accounts'],
            ['account-detail'],
            ['add-entry'],
            ['overview'],
            ['accounts'],
          ][i] ?? [],
      })),
    },
    changelog: [
      {
        version: '1.1.0',
        date: '2026-02-01',
        type: 'feature',
        summary: 'Added the Transport category.',
      },
      { version: '1.0.0', date: '2026-01-01', type: 'feature', summary: 'First version.' },
    ],
    verification: {
      fidelity_score: 91,
      grade: 'A',
      checked_at: '2026-02-01',
      muse_version: '2026.12',
      method: 'fresh-paste',
      scores: { structure: 95, content: 95, behaviour: 85, visual: 85 },
      failed_checks: [],
    },
  };
}

let base: string | undefined;
const made: string[] = [];

/** The valid fixture, built once: manifest, assets and generated files. */
function baseDir(): string {
  if (base !== undefined) return base;
  base = mkdtempSync(join(tmpdir(), 'mrec-base-'));
  const manifest = baseManifest();
  for (const asset of [manifest.assets.cover, ...manifest.assets.screenshots]) {
    const full = join(base, asset.path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, asset === manifest.assets.cover ? png(1200, 630) : png(800, 600));
  }
  writeFileSync(join(base, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  buildBundle(base);
  return base;
}

export interface BundleOptions {
  /** Change the manifest before the build. */
  manifest?: (m: Manifest) => void;
  /** Change files before the build (for example, swap an asset). */
  before?: (dir: string) => void;
  /** Change files after the build (for example, hand-edit a generated file). */
  after?: (dir: string) => void;
}

/** A fresh copy of the fixture, changed as asked, then built. */
export function makeBundle(options: BundleOptions = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'mrec-'));
  made.push(dir);
  cpSync(baseDir(), dir, { recursive: true });
  const file = join(dir, 'manifest.json');
  if (options.manifest) {
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
    options.manifest(manifest);
    writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  }
  options.before?.(dir);
  buildBundle(dir);
  options.after?.(dir);
  return dir;
}

export function cleanup(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  if (base !== undefined) rmSync(base, { recursive: true, force: true });
  base = undefined;
}
