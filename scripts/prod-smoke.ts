import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { validateArchive } from '../template-spec/cli/src/archive';
import { REVIEW_CHECKS } from '../api/src/product/service';
import { signIn } from './smoke-oauth';

type Json = Record<string, unknown>;
export const SMOKE_STEPS = [
  'Sign in: creator, reviewer, and a separate installer/rater (account age ≥24 hours)',
  'Upload first reviewed bundle through presigned POST; save draft; submit',
  'Inspect review; require human checklist approval; publish first version',
  'Install through MCP; require actual Muse build before marking complete; rate',
  'Upload, inspect and approve second version',
  'Prepare update; require actual data-preserving Muse application; confirm',
  'Prepare rollback; require actual data-preserving Muse restoration; confirm; verify pin',
];
export interface SmokeConfig {
  origin: string;
  firstBundle: string;
  nextBundle: string;
  evidenceFile: string;
}
export interface SmokeIO {
  rpc(this: void, role: 'creator' | 'installer', name: string, args: Json): Promise<Json>;
  api(this: void, path: string, body?: Json): Promise<Json>;
  post(this: void, url: string, fields: Record<string, string>, bytes: Buffer): Promise<void>;
  gate(this: void, message: string, confirmation: string): Promise<void>;
  evidence(this: void, value: Json): void;
}
export async function runSmoke(config: SmokeConfig, io: SmokeIO) {
  // Validate both versions before any mutation. Never invent screenshots or content.
  const bundles = [config.firstBundle, config.nextBundle].map((path) => {
    const bytes = readFileSync(path);
    const { report } = validateArchive(bytes);
    if (report.status !== 'pass' || !report.manifest)
      throw new Error('Both bundles must pass canonical publish validation');
    return { bytes, manifest: report.manifest };
  });
  const first = bundles[0]!,
    next = bundles[1]!;
  if (
    first.manifest.id !== next.manifest.id ||
    first.manifest.slug !== next.manifest.slug ||
    first.manifest.version === next.manifest.version
  )
    throw new Error('Supply two increasing versions of the same template');
  const slug = first.manifest.slug,
    v1 = first.manifest.version,
    v2 = next.manifest.version;
  const compare = v2
    .split('.')
    .map(Number)
    .reduce((result, value, index) => result || value - Number(v1.split('.')[index]), 0);
  if (compare <= 0) throw new Error('Second version must be newer');
  const creator = await io.rpc('creator', 'whoami', {}),
    installer = await io.rpc('installer', 'whoami', {});
  if (
    !creator.public_creator_id ||
    creator.public_creator_id === installer.public_creator_id ||
    creator.public_creator_id !== first.manifest.author.muse_account_id ||
    creator.public_creator_id !== next.manifest.author.muse_account_id
  )
    throw new Error('Distinct signed-in creator and installer required; bundle author must match');
  const reviewer = await io.api('/api/account');
  if (!['reviewer', 'admin'].includes(String((reviewer.user as Json)?.role)))
    throw new Error('Reviewer role required');
  const installs = await io.rpc('installer', 'my_installs', {});
  if (!Array.isArray(installs.installs)) throw new Error('Invalid install list');
  if (installs.installs.some((install: Json) => install.template_id === first.manifest.id))
    throw new Error('Use a template not already installed by this account');
  const publish = async (bundle: typeof first, update: boolean) => {
    const tool = update ? 'update_template' : 'upload_template';
    const args = update ? { template_id: slug } : {};
    const prepared = await io.rpc('creator', tool, {
      ...args,
      action: 'prepare',
      bytes: bundle.bytes.length,
    });
    if (
      typeof prepared.upload_id !== 'string' ||
      typeof prepared.url !== 'string' ||
      !prepared.fields
    )
      throw new Error('No presigned upload');
    await io.post(prepared.url, prepared.fields as Record<string, string>, bundle.bytes);
    const draft = await io.rpc('creator', tool, { ...args, upload_id: prepared.upload_id });
    if (draft.status !== 'draft') throw new Error('Draft was not saved');
    await io.rpc('creator', 'submit_template', {
      template_id: slug,
      version: bundle.manifest.version,
    });
    const queue = await io.api('/api/review');
    const detail = await io.api(`/api/review/${slug}/${bundle.manifest.version}`);
    io.evidence({ phase: 'review', version: bundle.manifest.version, queue, detail });
    await io.gate(
      `Inspect the private evidence file and signed previews. Verify every checklist item: ${REVIEW_CHECKS.join(', ')}. Confirm originality, privacy, screenshots, fidelity and any injection flags.`,
      `APPROVE ${bundle.manifest.version}`,
    );
    const result = await io.api('/api/review/decision', {
      template_id: slug,
      version: bundle.manifest.version,
      decision: 'approve',
      checklist: Object.fromEntries(REVIEW_CHECKS.map((key) => [key, true])),
      clear_injection: true,
      note: 'Conductor manually reviewed every checklist item during launch smoke.',
    });
    if (result.status !== 'published') throw new Error('Publication did not complete');
  };
  await publish(first, false);
  const use = (args: Json) => io.rpc('installer', 'use_template', { template_id: slug, ...args });
  const installed = await use({ action: 'install', version: v1 });
  if (installed.status !== 'installed') throw new Error('Expected a new install');
  io.evidence({ phase: 'install', ...installed });
  await io.gate(
    'Build the returned template in Muse and verify it starts empty. This script cannot build a Muse Space.',
    'BUILT',
  );
  await use({ action: 'complete', applied: true });
  await io.rpc('installer', 'rate_template', { template_id: slug, stars: 4 });
  await publish(next, true);
  for (const [action, target] of [
    ['update', v2],
    ['rollback', v1],
  ] as const) {
    const plan = await use({ action });
    if (typeof plan.operation_id !== 'string')
      throw new Error(`${action} did not return a pending operation`);
    io.evidence({ phase: action, ...plan });
    await io.gate(
      `Apply the ${action} in Muse using the private plan. Compare records and slot answers before and after. Stop if any user data cannot be preserved.`,
      `APPLIED ${action} PRESERVES_USER_DATA`,
    );
    const confirmed = await use({
      action: 'confirm',
      operation_id: plan.operation_id,
      applied: true,
      safety: 'preserves_user_data',
    });
    if ((confirmed.install as Json)?.installed_version !== target)
      throw new Error(`${action} version mismatch`);
    if (action === 'rollback' && (confirmed.install as Json)?.pinned_version !== v1)
      throw new Error('Rollback did not pin restored version');
  }
  io.evidence({ phase: 'complete', installs: await io.rpc('installer', 'my_installs', {}) });
}
async function main() {
  const args = process.argv.slice(2);
  if (!args.includes('--execute')) {
    console.log(
      `DRY RUN — no network requests, credentials, uploads or mutations.\n${SMOKE_STEPS.map((step, i) => `${i + 1}. ${step}`).join('\n')}\nExecute: npm run smoke:prod -- --execute --config /private/smoke.json`,
    );
    return;
  }
  if (args.length !== 3 || args[0] !== '--execute' || args[1] !== '--config' || !args[2])
    throw new Error('Usage: --execute --config /private/smoke.json');
  const config = JSON.parse(readFileSync(args[2], 'utf8')) as SmokeConfig;
  if (
    new URL(config.origin).origin !== config.origin ||
    !config.origin.startsWith('https://') ||
    !config.evidenceFile
  )
    throw new Error('HTTPS origin and private evidenceFile required');
  // Refuse to overwrite an existing file. Contains private drafts and signed preview URLs.
  writeFileSync(config.evidenceFile, '', { flag: 'wx', mode: 0o600 });
  const input = createInterface({ input: stdin, output: stdout });
  try {
    const gate = async (message: string, confirmation: string) => {
      console.log(message);
      if ((await input.question(`Type ${confirmation}: `)) !== confirmation)
        throw new Error('Operator stopped smoke');
    };
    await gate(
      `This creates and publishes real content at ${config.origin}; records and ratings persist. It has no automatic cleanup. Run only after conductor approval.`,
      `RUN ${config.origin}`,
    );
    const creator = await signIn(config.origin, 'mcp', 'creator'),
      reviewer = await signIn(config.origin, 'api', 'Yash/reviewer'),
      installer = await signIn(config.origin, 'mcp', 'separate installer/rater (≥24h old)');
    let id = 0;
    const json = async (path: string, token: string, body?: Json) => {
      const response = await fetch(`${config.origin}${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': '2025-06-18',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error(`Smoke request failed (${response.status}) at ${path}`);
      return (await response.json()) as Json;
    };
    const evidence: Json[] = [];
    await runSmoke(config, {
      gate,
      evidence: (value) => {
        evidence.push(value);
        writeFileSync(config.evidenceFile, JSON.stringify(evidence, null, 2), { mode: 0o600 });
      },
      api: (path, body) => json(path, reviewer, body),
      rpc: async (role, name, args) => {
        const rpc = await json('/mcp', role === 'creator' ? creator : installer, {
          jsonrpc: '2.0',
          id: ++id,
          method: 'tools/call',
          params: { name, arguments: args },
        });
        const result = rpc.result as Json | undefined;
        if (rpc.error || !result || result.isError)
          throw new Error(`MCP ${name} failed; stop and inspect account gates`);
        const content = result.content as { type: string; text: string }[];
        return (
          (result.structuredContent as Json) ??
          (JSON.parse(content.find((item) => item.type === 'text')!.text) as Json)
        );
      },
      post: async (url, fields, bytes) => {
        const target = new URL(url);
        if (
          target.protocol !== 'https:' ||
          target.hostname !== 'muse-recipes-assets-prod.s3.us-west-1.amazonaws.com'
        )
          throw new Error('Unexpected presigned upload destination');
        const form = new FormData();
        for (const [key, value] of Object.entries(fields)) form.append(key, value);
        form.append(
          'file',
          new Blob([new Uint8Array(bytes)], { type: 'application/zip' }),
          'bundle.mrec',
        );
        const response = await fetch(target, {
          method: 'POST',
          body: form,
          redirect: 'error',
          signal: AbortSignal.timeout(60000),
        });
        if (!response.ok) throw new Error('Presigned upload failed');
      },
    });
    console.log('Smoke completed. Review the private evidence file; no tokens were saved.');
  } finally {
    input.close();
  }
}
if (process.argv[1]?.endsWith('prod-smoke.ts'))
  void main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Smoke failed');
    process.exitCode = 1;
  });
