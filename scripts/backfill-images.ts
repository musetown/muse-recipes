import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IMAGE_INDEX, revisionPrefix } from '../api/src/thumbnail/image-index';
const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
};
const table = option('--table'),
  bucket = option('--bucket'),
  fn = option('--function');
const execute = args.includes('--execute');
if (!table || !bucket || !fn) {
  console.info(
    'No AWS calls. Usage: npx tsx scripts/backfill-images.ts --table TABLE --bucket BUCKET --function WORKER [--region us-west-1] [--slug SLUG] [--execute --approved-production]',
  );
} else {
  if (
    execute &&
    /prod/i.test(`${table} ${bucket} ${fn}`) &&
    !args.includes('--approved-production')
  )
    throw new Error('Production backfill needs conductor/Yash approval and --approved-production.');
  const aws = (...command: string[]): unknown =>
    JSON.parse(
      execFileSync(
        'aws',
        [...command, '--region', option('--region') ?? 'us-west-1', '--output', 'json'],
        { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 },
      ),
    );
  interface Row {
    PK: { S: string };
    SK: { S: string };
    bundleKey?: { S: string };
    assetPrefix?: { S: string };
    status?: { S: string };
  }
  const scan = aws(
    'dynamodb',
    'scan',
    '--table-name',
    table,
    '--consistent-read',
    '--filter-expression',
    'begins_with(PK, :pk)',
    '--expression-attribute-values',
    JSON.stringify({ ':pk': { S: 'TEMPLATE#' } }),
  ) as { Items: Row[] };
  const rows = scan.Items,
    slug = option('--slug');
  const keys: string[] = [];
  for (const row of rows) {
    if (
      !row.SK.S.startsWith('VERSION#') ||
      !row.bundleKey ||
      (slug && row.PK.S !== `TEMPLATE#${slug}`)
    )
      continue;
    keys.push(row.bundleKey.S);
    const metadata = rows.find((m) => m.PK.S === row.PK.S && m.SK.S === 'METADATA');
    if (
      row.status?.S === 'published' &&
      ['published', 'deprecated'].includes(metadata?.status?.S ?? '') &&
      row.assetPrefix
    )
      keys.push(`${row.assetPrefix.S}/${row.bundleKey.S.split('/').pop()!}`);
  }
  console.info(JSON.stringify({ mode: execute ? 'execute' : 'read-only plan', bundles: keys }));
  if (execute) {
    const dir = mkdtempSync(join(tmpdir(), 'ohhana-images-'));
    try {
      for (const key of keys) {
        // The worker validates the existing index and skips valid revisions itself.
        // Replaying a corrupt/missing index repairs it; originals are never rewritten.
        const index = `${revisionPrefix(key)}${IMAGE_INDEX}`;
        const source = aws('s3api', 'head-object', '--bucket', bucket, '--key', key) as {
          ContentLength: number;
        };
        const event = {
          Records: [
            {
              eventName: 'ObjectCreated:Put',
              s3: {
                bucket: { name: bucket },
                object: { key: encodeURIComponent(key), size: source.ContentLength },
              },
            },
          ],
        };
        const output = join(dir, 'result.json');
        const result = aws(
          'lambda',
          'invoke',
          '--function-name',
          fn,
          '--cli-binary-format',
          'raw-in-base64-out',
          '--payload',
          JSON.stringify(event),
          output,
        ) as { FunctionError?: string };
        if (result.FunctionError)
          throw new Error('Image worker failed: ' + readFileSync(output, 'utf8'));
        aws('s3api', 'head-object', '--bucket', bucket, '--key', index);
        console.info('Indexed:', key);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
