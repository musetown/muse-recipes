import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
// Dependency-free credential scan of all tracked + unignored new working files.
// Never prints matches. Narrow test-fixture exceptions are exact file+value pairs.
export const rules: [string, RegExp][] = [
  ['AWS access key', /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{40,255})\b/g],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
  ['Google OAuth secret', /GOCSPX-[A-Za-z0-9_-]{20,}/g],
  ['Slack token', /xox[baprs]-[A-Za-z0-9-]{20,}/g],
  ['Stripe secret', /[rs]k_live_[A-Za-z0-9]{16,}/g],
  ['JWT', /eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{20,}/g],
  [
    'assigned credential',
    /\b(?:aws_secret_access_key|client_secret|api_key|api_token|password|signingKey)\s*[:=]\s*['"]([A-Za-z0-9_+/=.-]{20,})['"]/gi,
  ],
];
const fixtures: Record<string, string[]> = {
  // SSM parameter name, not the value stored in that parameter.
  'auth/src/config.ts': ['/muse-recipes/prod/auth/signing-key'],
  // Deliberately public, deterministic JWT test keys; never used by runtime.
  'api/test/support/products.ts': ['test-only-signing-key-for-m5-not-a-secret'],
};
export function findings(path: string, source: string) {
  return rules.flatMap(([name, pattern]) =>
    [...source.matchAll(pattern)]
      .filter((match) => !fixtures[path]?.includes(match[1] ?? match[0]))
      .map((match) => ({
        path,
        line: source.slice(0, match.index).split('\n').length,
        rule: name,
      })),
  );
}
if (process.argv[1]?.endsWith('secrets-scan.ts')) {
  const paths = [
    ...new Set(
      execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
        encoding: 'utf8',
      })
        .split('\0')
        .filter(Boolean),
    ),
  ];
  const found = paths
    .filter((path) => existsSync(path))
    .flatMap((path) => findings(path, readFileSync(path, 'utf8')));
  for (const item of found) console.error(`${item.path}:${item.line}: ${item.rule}`);
  console.log(`Secrets scan: ${paths.length} files, ${found.length} findings (values redacted).`);
  if (found.length) process.exitCode = 1;
}
