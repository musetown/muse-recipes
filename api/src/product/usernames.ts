import { CatalogError } from '../catalog/model';
import type { Row } from './store';

/** Public route and brand names cannot be mistaken for creators. */
const RESERVED = new Set([
  'about',
  'account',
  'admin',
  'administrator',
  'api',
  'assets',
  'auth',
  'blog',
  'browse',
  'callback',
  'catalog',
  'cdn',
  'claim',
  'contact',
  'create',
  'dashboard',
  'delete',
  'docs',
  'download',
  'explore',
  'favicon',
  'help',
  'home',
  'install',
  'legal',
  'login',
  'logout',
  'mcp',
  'me',
  'muse',
  'muse-recipes',
  'muse_recipes',
  'my',
  'oauth',
  'ohhana',
  'ohhana-ai',
  'ohhana_ai',
  'official',
  'privacy',
  'profile',
  'recipes',
  'register',
  'review',
  'reviewer',
  'robots',
  'root',
  'security',
  'settings',
  'signin',
  'signup',
  'sitemap',
  'skill',
  'skills',
  'start',
  'static',
  'status',
  'support',
  'system',
  'template',
  'templates',
  'terms',
  'upload',
  'uploads',
  'user',
  'users',
  'username',
  'usernames',
  'www',
]);

export function usernameOf(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !/^[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(value) ||
    /[_-]{2}/.test(value) ||
    /^creator_[a-f0-9]{32}$/.test(value)
  )
    throw new CatalogError(
      400,
      'username_invalid',
      'Use 3–30 lowercase letters, numbers, underscores or hyphens. Start with a letter, end with a letter or number, and do not repeat separators.',
    );
  if (RESERVED.has(value))
    throw new CatalogError(400, 'username_reserved', 'This username is reserved. Choose another.');
  return value;
}

export function requireUsername(profile: Row): string {
  if (typeof profile.username !== 'string' || !profile.username)
    throw new CatalogError(
      403,
      'username_required',
      'Claim your public username before uploading or submitting a template.',
    );
  return profile.username;
}
