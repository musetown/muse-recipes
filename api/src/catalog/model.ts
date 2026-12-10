import type { Manifest } from '@muse-recipes/template-spec/types';

export interface Metadata {
  PK: string;
  SK: 'METADATA';
  ownerSub?: string;
  ratingDistribution?: Record<string, number>;
  id: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
  author: { display_name: string; username?: string };
  status: 'draft' | 'in_review' | 'published' | 'deprecated' | 'removed';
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
  published(): Promise<Metadata[]>;
  metadata(slug: string): Promise<Metadata | undefined>;
  version(slug: string, version: string): Promise<Version | undefined>;
  profile(sub: string): Promise<Profile | undefined>;
  consume(key: string, limit: number, now: number): Promise<boolean>;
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
export const templateKey = (slug: string) => `TEMPLATE#${slug}`;
export const versionKey = (version: string) => `VERSION#${version}`;
