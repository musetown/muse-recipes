import type { Manifest } from '@muse-recipes/template-spec/types';

export interface Metadata {
  PK: string;
  SK: 'METADATA';
  ownerSub?: string;
  ratingDistribution?: Record<string, number>;
  id: string;
  slug: string;
  shortId?: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  author: { display_name: string; username?: string };
  status: 'draft' | 'in_review' | 'published' | 'deprecated' | 'removed';
  /** Listing review for a live template. Absent on rows listed before unlisted sharing. */
  listing?: Listing;
  currentVersion: string;
  createdAt: string;
  updatedAt: string;
  installCount: number;
  downloadCount?: number;
  ratingCount: number;
  ratingSum: number;
  ratingPriorMean: number;
  recipeNumber: number;
  GSI1PK?: string;
  GSI1SK?: string;
}

export interface Version {
  PK: string;
  SK: string;
  status: 'draft' | 'published';
  version: string;
  manifest: Manifest;
  masterPrompt: string;
  assetPrefix?: string;
}
export interface Profile {
  sub: string;
  username?: string;
  name: string;
  email: string;
  picture?: string;
  createdAt: string;
  deletedAt?: string;
}
export interface CatalogStore {
  published(partition?: 'published' | 'unlisted'): Promise<Metadata[]>;
  shortSlug(id: string): Promise<string | undefined>;
  metadata(slug: string): Promise<Metadata | undefined>;
  version(slug: string, version: string): Promise<Version | undefined>;
  imagePrefix?(slug: string, version: string): Promise<string | undefined>;
  profile(sub: string): Promise<Profile | undefined>;
  consume(
    key: string,
    limit: number,
    now: number,
    options?: { window?: number; member?: string },
  ): Promise<boolean>;
}
export class CatalogError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export type Listing = 'pending' | 'listed' | 'changes_requested';
/** What creators, reviewers and agents see: one unambiguous word per state. */
export type Visibility =
  'draft' | 'unlisted' | 'changes_requested' | 'listed' | 'deprecated' | 'taken_down';
type State = { status: string; listing?: Listing | null };
/** Live templates open at their URL to anyone with the link. */
export const isLive = (m: State) => m.status === 'published' || m.status === 'deprecated';
/** Only listed templates appear in browse, home, search, list_templates and profiles. */
export const isListed = (m: State) =>
  m.status === 'published' && (m.listing ?? 'listed') === 'listed';
export function visibility(m: State): Visibility {
  if (m.status === 'removed') return 'taken_down';
  if (m.status === 'deprecated') return 'deprecated';
  if (m.status !== 'published') return 'draft';
  const listing = m.listing ?? 'listed';
  return listing === 'pending' ? 'unlisted' : listing;
}
/** GSI1 partitions: listed rows feed the public catalog; unlisted ones only the admin list. */
export const listingIndex = (m: State & { category: string; createdAt: string }) =>
  m.status === 'published'
    ? {
        GSI1PK: isListed(m) ? 'STATUS#published' : 'STATUS#unlisted',
        GSI1SK: `${m.category}#${m.createdAt}`,
      }
    : undefined;
export const shareUrl = (shortId: string) =>
  `${process.env.AUTH_ISSUER ?? 'https://ohhana.ai'}/s/${shortId}`;
export const templateKey = (slug: string) => `TEMPLATE#${slug}`;
export const versionKey = (version: string) => `VERSION#${version}`;
