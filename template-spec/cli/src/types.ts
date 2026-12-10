/**
 * TypeScript shape of manifest.json, template format 1.0.
 * The JSON Schema in ../../schema/template-1.0.json is the authority; these
 * types describe a manifest that has already passed it.
 */

export type SlotType =
  | 'text'
  | 'long_text'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'enum'
  | 'date'
  | 'url'
  | 'list'
  | 'override_map';

export interface Slot {
  id: string;
  placeholder: string;
  label: string;
  type: SlotType;
  required: boolean;
  default: unknown;
  example: unknown;
  description: string;
  prompt_question: string;
  sensitive: false;
  min?: number;
  max?: number;
  options?: string[];
  min_items?: number;
  max_items?: number;
}

export interface Ambiguity {
  id: string;
  description: string;
  options: string[];
  resolution?: 'resolved' | 'user_choice_at_install';
  resolved_value?: string;
  reason?: string;
  slot?: string;
  prompt_question?: string;
}

export interface Token {
  id: string;
  value: string;
  usage: string;
}

export interface View {
  id: string;
  title: string;
  kind: 'tab' | 'screen' | 'overlay';
  description: string;
  elements: string[];
}

export interface RefEntry {
  ref: string;
  note?: string;
  group?: string;
}

export type FieldValue = string | string[] | RefEntry[];

export interface CollectionField {
  id: string;
  label: string;
  type: 'text' | 'list' | 'refs';
  required: boolean;
  ref_collection?: string;
}

export interface CollectionItem {
  id: string;
  name: string;
  values: Record<string, FieldValue>;
}

export interface Collection {
  id: string;
  title: string;
  item_noun: string;
  description?: string;
  standalone: boolean;
  fields: CollectionField[];
  items: CollectionItem[];
}

export type ChecklistCategory =
  'builds' | 'starts_empty' | 'structure' | 'content' | 'behaviour' | 'visual';

export interface ChecklistItem {
  id: string;
  category: ChecklistCategory;
  check: string;
}

/** Template-specific operating instructions; shared platform rules live in skill.md. */
export interface TemplatePlaybook {
  install: string[];
  build: string[];
  operate: string[];
  update: string[];
  do_not_change: string[];
  troubleshooting: { symptom: string; action: string }[];
}

export interface Spec {
  playbook: TemplatePlaybook;
  app: {
    name: string;
    kind: string;
    form_factor: 'mobile-first' | 'responsive' | 'desktop-first';
    shell_width_px?: number;
    tabs: string[];
    starts_empty: boolean;
    summary: string;
  };
  design_tokens: {
    colors: Token[];
    typography: Token[];
    metrics: Token[];
    notes?: string[];
  };
  views: View[];
  collections: Collection[];
  behaviour: { id: string; title: string; rules: string[] }[];
  persistence: {
    scope: string;
    storage: string;
    survives_refresh: string[];
    rules: string[];
  };
  checklist: ChecklistItem[];
}

/** The template's icon: a square image shown as its thumbnail. */
export type IconAsset = Omit<ImageAsset, 'caption'>;

export interface ImageAsset {
  path: string;
  sha256: string | null;
  width: number | null;
  height: number | null;
  alt: string;
  caption: string;
}

export interface Screenshot extends ImageAsset {
  views: string[];
}

export interface DemoAsset {
  path: string;
  sha256: string | null;
  alt: string;
}

export type ChangeType = 'breaking' | 'feature' | 'fix' | 'docs' | 'assets';

export interface ChangelogEntry {
  version: string;
  date: string;
  type: ChangeType;
  summary: string;
}

export interface Verification {
  fidelity_score: number;
  grade: 'A' | 'B' | 'C' | 'D' | null;
  checked_at: string | null;
  muse_version: string | null;
  method: 'fresh-paste' | null;
  /** How the test build was kept away from the source Space. Absent on runs recorded by hand. */
  isolation?: 'separate_session' | 'clean_room';
  scores?: { structure: number; content: number; behaviour: number; visual: number };
  failed_checks?: string[];
}

export interface Brief {
  what_it_does: string;
  how_to_use: string[];
  caveats: string[];
  customization: string[];
}

export interface Manifest {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  version: string;
  template_format_version: string;
  author: { display_name: string; muse_account_id: string; profile_url?: string };
  created_at: string;
  updated_at: string;
  /** One community license for every template: free to use and remix, with credit. Never a creator choice; absent means COMMUNITY_LICENSE. */
  license?: typeof COMMUNITY_LICENSE;
  categories: string[];
  tags?: string[];
  description: string;
  /** Plain-language brief for people choosing a template. Required to publish (lint BRIEF). */
  brief?: Brief;
  compatibility: { muse_min_version: string; space_runtime: string; requires: string[] };
  slots: Slot[];
  ambiguities?: Ambiguity[];
  spec: Spec;
  assets: { cover: ImageAsset; icon?: IconAsset; screenshots: Screenshot[]; demos?: DemoAsset[] };
  changelog: ChangelogEntry[];
  verification: Verification;
  deprecated?: { reason: string; sunset_date?: string };
  superseded_by?: string;
}

/** Checklist categories whose failure blocks publishing whatever the score (DESIGN.md §1.9). */
export const CRITICAL_CATEGORIES: readonly ChecklistCategory[] = [
  'builds',
  'starts_empty',
  'content',
  'behaviour',
];

export const CHECKLIST_CATEGORIES: readonly ChecklistCategory[] = [
  'builds',
  'starts_empty',
  'structure',
  'content',
  'behaviour',
  'visual',
];

/** Fidelity score weights, percent (DESIGN.md §1.9). */
export const SCORE_WEIGHTS = { structure: 30, content: 30, behaviour: 20, visual: 20 } as const;

export const PUBLISH_BAR = 80;

export function gradeFor(score: number): 'A' | 'B' | 'C' | 'D' {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  return 'D';
}

/** Every Ohhana template is shared under this license (legal name; user-facing copy says "free to use and remix, with credit"). */
export const COMMUNITY_LICENSE = 'CC-BY-4.0';
