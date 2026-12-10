import { randomUUID } from 'node:crypto';
/** UUIDv4 encoded as 22 URL-safe characters: 122 random bits, no slug-derived IDs. */
export const newShortId = () =>
  Buffer.from(randomUUID().replaceAll('-', ''), 'hex').toString('base64url');
export const SHORT_ID = /^[A-Za-z0-9_-]{22}$/;
export const shortKey = (id: string) => `SHORT#${id}`;
