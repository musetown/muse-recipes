import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { runSmoke, type SmokeIO } from '../../scripts/prod-smoke';
import { bundle } from './support/products';
import { creatorId } from '../src/product/service';
const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});
it(
  'defaults to a network-free dry run without reading any credentials or bundles',
  { timeout: 30000 },
  () => {
    const output = execFileSync(process.execPath, ['--import', 'tsx', '../scripts/prod-smoke.ts'], {
      encoding: 'utf8',
    });
    expect(output).toContain('DRY RUN');
    expect(output).toContain('no network requests');
    expect(output).toContain('rollback');
  },
);
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'smoke-test-'));
  directories.push(dir);
  const firstBundle = join(dir, 'first.mrec'),
    nextBundle = join(dir, 'next.mrec');
  writeFileSync(firstBundle, bundle());
  writeFileSync(
    nextBundle,
    bundle('creator', (m) => {
      m.version = '1.1.1';
      m.changelog.unshift({ ...m.changelog[0]!, version: '1.1.1' });
    }),
  );
  let action = '',
    version = '1.1.0';
  const io: SmokeIO = {
    gate: vi.fn().mockResolvedValue(undefined),
    post: vi.fn().mockResolvedValue(undefined),
    evidence: vi.fn(),
    api: vi.fn<SmokeIO['api']>((path, body) =>
      Promise.resolve(
        path === '/api/account'
          ? { user: { role: 'reviewer' } }
          : body?.decision
            ? { status: 'published' }
            : {},
      ),
    ),
    rpc: vi.fn<SmokeIO['rpc']>((role, name, args) => {
      if (name === 'whoami') return Promise.resolve({ public_creator_id: creatorId(role) });
      if (name === 'my_installs') return Promise.resolve({ installs: [] });
      if (name.includes('template') && args.action === 'prepare')
        return Promise.resolve({
          upload_id: 'test',
          url: 'https://test.example',
          fields: { key: 'test' },
        });
      if (name === 'upload_template' || name === 'update_template')
        return Promise.resolve({ status: 'draft' });
      if (name === 'use_template') {
        if (args.action === 'install') return Promise.resolve({ status: 'installed' });
        if (args.action === 'update' || args.action === 'rollback') {
          action = String(args.action);
          return Promise.resolve({ operation_id: action });
        }
        if (args.action === 'confirm') {
          version = action === 'update' ? '1.1.1' : '1.1.0';
          return Promise.resolve({
            install: {
              installed_version: version,
              pinned_version: action === 'rollback' ? version : null,
            },
          });
        }
      }
      return Promise.resolve({});
    }),
  };
  return {
    io,
    config: {
      origin: 'https://test.example',
      firstBundle,
      nextBundle,
      evidenceFile: join(dir, 'evidence'),
    },
  };
}
it(
  'walks draft, human review, publish, MCP install/rate, update and rollback without asserting an unapplied migration',
  { timeout: 30000 },
  async () => {
    const { io, config } = fixture();
    await runSmoke(config, io);
    expect(io.post).toHaveBeenCalledTimes(2);
    expect(io.gate).toHaveBeenCalledTimes(5);
    expect(io.rpc).toHaveBeenCalledWith(
      'installer',
      'use_template',
      expect.objectContaining({ action: 'confirm', applied: true, safety: 'preserves_user_data' }),
    );
    expect(io.rpc).toHaveBeenCalledWith(
      'installer',
      'use_template',
      expect.objectContaining({ action: 'complete', applied: true }),
    );
  },
);
it(
  'stops before approval or installation when the human review gate is refused',
  { timeout: 30000 },
  async () => {
    const { io, config } = fixture();
    io.gate = vi.fn().mockRejectedValue(new Error('stopped'));
    await expect(runSmoke(config, io)).rejects.toThrow('stopped');
    expect(io.rpc).not.toHaveBeenCalledWith('installer', 'use_template', expect.anything());
    expect(io.api).not.toHaveBeenCalledWith('/api/review/decision', expect.anything());
  },
);
it(
  'rejects an existing install by canonical recipe ID before uploading or publishing',
  { timeout: 30000 },
  async () => {
    const { io, config } = fixture();
    const rpc = io.rpc;
    io.rpc = vi.fn<SmokeIO['rpc']>((role, name, args) =>
      name === 'my_installs'
        ? Promise.resolve({ installs: [{ template_id: 'recipe:pocket-budget' }] })
        : rpc(role, name, args),
    );
    await expect(runSmoke(config, io)).rejects.toThrow('already installed');
    expect(io.post).not.toHaveBeenCalled();
    expect(io.gate).not.toHaveBeenCalled();
  },
);
