import { readFile } from 'node:fs/promises';
import type { Manifest } from '@muse-recipes/template-spec/types';
import type { Metadata, Version } from '../src/catalog/model';
import { templateKey, versionKey } from '../src/catalog/model';

/** Code fixture only: status models publication, not completion of the M1 launch gates. */
export async function recipeSeed(): Promise<{ metadata: Metadata; version: Version }> {
  const root = new URL('../../templates/apartment-gym-workout/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8')) as Manifest;
  const masterPrompt = await readFile(new URL('prompt.txt', root), 'utf8');
  return {
    metadata: {
      PK: templateKey(manifest.slug),
      SK: 'METADATA',
      id: manifest.id,
      slug: manifest.slug,
      shortId: 'N5_XMpYDRX6vG2ueFgBf7A',
      title: manifest.name,
      description: manifest.description,
      category: manifest.categories[0]!,
      tags: manifest.tags ?? [],
      author: { display_name: manifest.author.display_name },
      status: 'published',
      currentVersion: manifest.version,
      createdAt: manifest.created_at,
      updatedAt: manifest.updated_at,
      installCount: 0,
      ratingCount: 0,
      ratingSum: 0,
      ratingPriorMean: 3,
      recipeNumber: 1,
      GSI1PK: 'STATUS#published',
      GSI1SK: `${manifest.categories[0]}#${manifest.created_at}`,
    },
    version: {
      PK: templateKey(manifest.slug),
      SK: versionKey(manifest.version),
      status: 'published',
      version: manifest.version,
      manifest,
      masterPrompt,
    },
  };
}
