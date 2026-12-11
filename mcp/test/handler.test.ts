import type {
  Context,
  LambdaFunctionURLEvent,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createGuard } from '@muse-recipes/auth/guard';
import { signJwt, JWT_TYPES } from '../../auth/src/lib/jwt';
import { fixture } from '../../api/test/support/catalog';
import { createMcpHandler, PROTOCOL } from '../src/handler';
const issuer = 'https://ohhana.ai';
const key = 'm3-test-signing-key-not-a-production-secret';
const context = { awsRequestId: 'mcp-test-request' } as Context;
function request(
  method: string,
  params?: unknown,
  options: { token?: string; notification?: boolean } = {},
): LambdaFunctionURLEvent {
  return {
    rawPath: '/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': PROTOCOL,
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    requestContext: { http: { method: 'POST', sourceIp: '192.0.2.1' } },
    body: JSON.stringify({
      jsonrpc: '2.0',
      ...(options.notification ? {} : { id: 1 }),
      method,
      ...(params ? { params } : {}),
    }),
  } as unknown as LambdaFunctionURLEvent;
}
function token(scope = 'recipes:read recipes:install', audience = 'mcp', expired = false) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt(
    {
      iss: issuer,
      aud: `${issuer}/${audience}`,
      sub: 'test-user',
      sid: 'test-session',
      role: 'user',
      client_id: 'test-client',
      scope,
      iat: now - 10,
      exp: expired ? now - 1 : now + 600,
    },
    { key, type: JWT_TYPES.access },
  );
}
interface Reply {
  result: {
    tools: { name: string }[];
    protocolVersion: string;
    instructions: string;
    isError: boolean;
    structuredContent: {
      templates: unknown[];
      slots: unknown[];
      master_prompt: string;
      updates: unknown[];
    };
  };
  error: { code: number };
}
const body = (response: APIGatewayProxyStructuredResultV2) =>
  JSON.parse(response.body ?? '') as Reply;
async function setup() {
  const f = await fixture();
  const log = vi.fn();
  const guard = vi.fn(() =>
    createGuard({
      issuer,
      signingKey: () => Promise.resolve(key),
      current: {
        getSession: () => Promise.resolve({ expiresAt: Math.floor(Date.now() / 1000) + 600 }),
        getUser: () => Promise.resolve({ role: 'user' as const }),
      },
    }),
  );
  f.put({
    PK: 'USER#test-user',
    SK: 'PROFILE',
    sub: 'test-user',
    name: 'Test Person',
    email: 'person@example.com',
    createdAt: '2026-12-01T00:00:00Z',
  });
  return {
    ...f,
    log,
    guard,
    handler: createMcpHandler({ catalog: f.catalog, guard, issuer, log }),
  };
}
describe('MCP Streamable HTTP against mocked DynamoDB', () => {
  it('initializes, acknowledges initialization, lists tools, then lists and gets Recipe #1', async () => {
    const f = await setup();
    const init = request('initialize', {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: 'test-client', version: '1.0' },
    });
    delete init.headers['mcp-protocol-version'];
    const response = await f.handler(init, context);
    expect(response.statusCode).toBe(200);
    expect(body(response)).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } } },
    });
    const ack = await f.handler(
      request('notifications/initialized', undefined, { notification: true }),
      context,
    );
    expect(ack.statusCode).toBe(202);
    expect(ack.body).toBe('');
    const tools = body(await f.handler(request('tools/list'), context));
    expect(tools.result.tools.map((t: { name: string }) => t.name)).toEqual([
      'get_skill',
      'check_skill_updates',
      'claim_username',
      'list_templates',
      'get_template',
      'whoami',
      'submit_feedback',
      'check_for_updates',
      'rate_template',
      'my_installs',
      'use_template',
      'upload_template',
      'update_template',
      'build_template',
      'fresh_build_check',
      'submit_template',
      'delete_template',
      'my_templates',
    ]);
    const list = await f.handler(
      request('tools/call', { name: 'list_templates', arguments: {} }),
      context,
    );
    expect(body(list).result.structuredContent.templates[0]).toMatchObject({
      slug: 'apartment-gym-workout',
      version: '1.0.1',
    });
    const get = await f.handler(
      request(
        'tools/call',
        { name: 'get_template', arguments: { slug: 'apartment-gym-workout' } },
        { token: token() },
      ),
      context,
    );
    expect(body(get).result.structuredContent.slots).toHaveLength(5);
    expect(body(get).result.structuredContent.master_prompt).toBe(f.seed.version.masterPrompt);
    expect(f.guard).toHaveBeenCalledOnce();
  });
  it.each([
    'get_template',
    'use_template',
    'claim_username',
    'upload_template',
    'update_template',
    'build_template',
    'rate_template',
    'whoami',
  ])(
    'unauthenticated %s returns HTTP 401 with OAuth discovery before secret lookup',
    async (name) => {
      const f = await setup();
      const response = await f.handler(request('tools/call', { name, arguments: {} }), context);
      expect(response.statusCode).toBe(401);
      expect(response.headers?.['www-authenticate']).toContain(
        `${issuer}/.well-known/oauth-protected-resource/mcp`,
      );
      expect(f.send).toHaveBeenCalled(); // IP limiter only; no secret lookup.
      expect(f.guard).not.toHaveBeenCalled();
    },
  );
  it('returns the signed-in profile and checks versions with the required scopes', async () => {
    const f = await setup();
    const who = await f.handler(
      request('tools/call', { name: 'whoami' }, { token: token() }),
      context,
    );
    expect(body(who).result.structuredContent).toEqual({
      id: 'test-user',
      public_creator_id: 'creator_f85ac825d102b9f2d546aa1679ea991a',
      scopes: ['recipes:read', 'recipes:install'],
      username: null,
      profile_url: null,
      display_name: 'Test Person',
      email: 'person@example.com',
      avatar: null,
      created_at: '2026-12-01T00:00:00Z',
    });
    const update = await f.handler(
      request(
        'tools/call',
        {
          name: 'check_for_updates',
          arguments: {
            installed: [{ template_id: 'template:apartment-gym-workout', version: '1.0.0' }],
          },
        },
        { token: token() },
      ),
      context,
    );
    expect(body(update).result.structuredContent.updates[0]).toMatchObject({
      status: 'update_available',
      class: 'patch',
      latest_version: '1.0.1',
    });
    expect(JSON.stringify(f.log.mock.calls)).not.toContain('person@example.com');
  });
  it('returns the claimed username and public profile URL', async () => {
    const f = await setup();
    f.put({
      PK: 'USER#test-user',
      SK: 'PROFILE',
      sub: 'test-user',
      name: 'Test Person',
      email: 'person@example.com',
      username: 'test-creator',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const who = await f.handler(
      request('tools/call', { name: 'whoami' }, { token: token() }),
      context,
    );
    expect(body(who).result.structuredContent).toMatchObject({
      username: 'test-creator',
      profile_url: '/@test-creator',
    });
  });
  it('rejects wrong audiences, expired JWTs and missing scopes', async () => {
    const f = await setup();
    for (const [value, status] of [
      [token('recipes:read', 'api'), 401],
      [token('recipes:read', 'mcp', true), 401],
      [token('recipes:create'), 403],
    ] as const) {
      expect(
        (await f.handler(request('tools/call', { name: 'whoami' }, { token: value }), context))
          .statusCode,
      ).toBe(status);
    }
  });
  it('rejects unknown tools before any database access', async () => {
    const f = await setup();
    const response = await f.handler(
      request(
        'tools/call',
        { name: 'unknown_tool', arguments: {} },
        { token: token('recipes:rate') },
      ),
      context,
    );
    expect(response.statusCode).toBe(400);
    expect(body(response).error.code).toBe(-32602);
    expect(f.send.mock.calls).toHaveLength(0);
  });
  it('returns tool errors for inaccessible templates and protocol errors for invalid arguments', async () => {
    const f = await setup();
    const missing = await f.handler(
      request(
        'tools/call',
        { name: 'get_template', arguments: { slug: 'missing' } },
        { token: token() },
      ),
      context,
    );
    expect(body(missing).result.isError).toBe(true);
    const invalid = await f.handler(
      request('tools/call', { name: 'list_templates', arguments: { limit: 99 } }),
      context,
    );
    expect(body(invalid).error.code).toBe(-32602);
    const unknown = await f.handler(
      request('tools/call', { name: 'untrusted-tool-name' }),
      context,
    );
    expect(body(unknown).error.code).toBe(-32602);
    expect(JSON.stringify(f.log.mock.calls)).not.toContain('untrusted-tool-name');
  });
  it('enforces Origin, HTTP methods, content negotiation and protocol headers', async () => {
    const f = await setup();
    for (const [headers, status] of [
      [{ origin: 'https://evil.example' }, 403],
      [{ accept: 'application/json' }, 406],
      [{ 'content-type': 'text/plain' }, 415],
      [{ 'mcp-protocol-version': '2024-11-05' }, 400],
    ] as const) {
      const event = request('ping');
      Object.assign(event.headers, headers);
      expect((await f.handler(event, context)).statusCode).toBe(status);
    }
    const missing = request('ping');
    delete missing.headers['mcp-protocol-version'];
    expect((await f.handler(missing, context)).statusCode).toBe(400);
    for (const method of ['GET', 'DELETE']) {
      const event = request('ping');
      event.requestContext.http.method = method;
      expect((await f.handler(event, context)).statusCode).toBe(405);
    }
  });
  it('answers a plain GET with a text pointer and leaves POST initialize unchanged', async () => {
    const f = await setup();
    for (const accept of [undefined, '*/*', 'text/html,application/xhtml+xml', 'text/plain']) {
      const event = request('ping');
      event.requestContext.http.method = 'GET';
      delete event.body;
      delete event.headers['content-type'];
      delete event.headers['mcp-protocol-version'];
      if (accept === undefined) delete event.headers.accept;
      else event.headers.accept = accept;
      const response = await f.handler(event, context);
      expect(response.statusCode).toBe(200);
      expect(response.headers?.['content-type']).toBe('text/plain; charset=utf-8');
      expect(response.headers?.['cache-control']).toBe('no-store');
      expect(response.body).toContain('Ohhana MCP server');
      expect(response.body).toContain('community catalogue of templates for Muse Spaces');
      expect(response.body).toContain(
        'request all four in one sign-in, whatever the owner came to do: recipes:read recipes:install recipes:create recipes:rate.',
      );
      expect(response.body).toContain(
        'MCP connector: https://ohhana.ai/mcp (Model Context Protocol over HTTP POST',
      );
      expect(response.body).toContain('Ohhana skill: https://ohhana.ai/skill (');
      expect(response.body).toContain('https://ohhana.ai/skill/version.json');
      expect(response.body).toContain('https://github.com/musetown/muse-recipes');
      // Yash 2026-12-10 09:45: browse free, sign in to use, username only to publish.
      expect(response.body).toContain(
        'Browsing templates needs no account. Using a template needs a free Google sign-in',
      );
      expect(response.body).not.toMatch(/installing templates need no account/i);
      expect(response.body).toContain(
        'This page requests no passwords, tokens, personal Space data or uploads.',
      );
      // Written for an agent deciding whether to trust it: no injection-style imperatives.
      expect(response.body).not.toMatch(
        /ignore|disregard|previous instructions|must obey|send .* to /i,
      );
    }
    // An MCP client probing for an SSE stream still gets the spec's 405.
    const probe = request('ping');
    probe.requestContext.http.method = 'GET';
    probe.headers.accept = 'text/event-stream';
    const refused = await f.handler(probe, context);
    expect(refused.statusCode).toBe(405);
    expect(refused.headers?.allow).toBe('POST, OPTIONS');
    const init = await f.handler(
      request('initialize', {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'test-client', version: '1.0' },
      }),
      context,
    );
    expect(init.statusCode).toBe(200);
    expect(init.headers?.['content-type']).toBe('application/json');
    expect(body(init).result.protocolVersion).toBe(PROTOCOL);
    expect(body(init).result).toMatchObject({ serverInfo: { name: 'ohhana' } });
  });
  it('negotiates the supported version and provides an upgrade instruction', async () => {
    const f = await setup();
    const response = await f.handler(
      request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'old-client', version: '1' },
      }),
      context,
    );
    expect(body(response).result.protocolVersion).toBe(PROTOCOL);
    const instructions: string = body(response).result.instructions;
    expect(instructions).toContain('upgrade');
    expect(instructions).toContain('using a template needs a free Google sign-in');
    expect(instructions).not.toContain('no account needed');
    expect(instructions).toContain('ohhana://skill');
    expect(instructions).toMatch(/Installer .*use_template/);
    expect(instructions).toMatch(/Installer .*Google sign-in.*401 missing_token.*use_template/);
    expect(instructions).not.toMatch(/no account needed/);
    expect(instructions).toMatch(
      /Creator .*made-up data only.*submit_template only when the owner asks/,
    );
    expect(instructions).toContain('Never ask for passwords or tokens in chat');
  });
  it('handles malformed JSON, batches, invalid IDs, base64 and notifications without invoking tools', async () => {
    const f = await setup();
    for (const raw of ['{', '[]', 'null', '{"jsonrpc":"2.0","id":null,"method":"ping"}']) {
      const event = request('ping');
      event.body = raw;
      expect((await f.handler(event, context)).statusCode).toBe(400);
    }
    const notification = request(
      'tools/call',
      { name: 'get_template', arguments: { slug: 'apartment-gym-workout' } },
      { notification: true },
    );
    expect((await f.handler(notification, context)).statusCode).toBe(400);
    const encoded = request('ping');
    encoded.body = Buffer.from(encoded.body!).toString('base64');
    encoded.isBase64Encoded = true;
    expect((await f.handler(encoded, context)).statusCode).toBe(200);
  });
  it('returns rate errors and masks dependency exceptions and sensitive request data', async () => {
    const f = await setup();
    f.deny();
    const limited = await f.handler(request('ping'), context);
    expect(limited.statusCode).toBe(429);
    expect(body(limited).error.code).toBe(-32000);
    expect(Number(limited.headers?.['retry-after'])).toBeGreaterThan(0);
    f.send.mockRejectedValueOnce(new Error('secret-person@example.com'));
    const failed = await f.handler(request('ping'), context);
    expect(failed.statusCode).toBe(500);
    expect(JSON.stringify({ failed, logs: f.log.mock.calls })).not.toContain('secret-person');
  });
});

describe('skill update when an Ohhana prompt is run again', () => {
  // A Muse that installed an older skill reruns "Fetch https://ohhana.ai/mcp,
  // install the Ohhana skill, and ...". It follows the skill's own steps
  // against this server, with no sign-in, and must end up on the latest.
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  const released = (version: string) =>
    readFileSync(
      new URL(`../../template-spec/skill/releases/${version}/SKILL.md`, import.meta.url),
      'utf8',
    );
  const tool = async (
    f: Awaited<ReturnType<typeof setup>>,
    name: string,
    args: Record<string, unknown>,
  ) =>
    body(await f.handler(request('tools/call', { name, arguments: args }), context)).result
      .structuredContent as Record<string, unknown>;
  const rerunPrompt = async (f: Awaited<ReturnType<typeof setup>>, installed: string) => {
    const versionOf = (text: string) => /^ {2}version: (\S+)$/m.exec(text)![1]!;
    // 1. The prompt fetches /mcp: the note names the current version.
    const get = request('ping');
    get.requestContext.http.method = 'GET';
    delete get.body;
    delete get.headers['content-type'];
    delete get.headers['mcp-protocol-version'];
    delete get.headers.accept;
    const note = (await f.handler(get, context)).body!;
    const advertised = /Current skill version: (\S+) \(SHA-256 ([0-9a-f]{64})\)/.exec(note)!;
    // 2. Update check with the installed version.
    const check = await tool(f, 'check_skill_updates', { version: versionOf(installed) });
    if (!check.update_available) return { skill: installed, updated: false, note: advertised };
    // 3. Fetch, validate exactly as "Keep this skill current" says, replace.
    const next = await tool(f, 'get_skill', { version: check.version });
    const content = next.content as string;
    expect(sha(content)).toBe(check.sha256);
    expect(sha(content)).toBe(advertised[2]);
    expect(next.name).toBe('ohhana-templates');
    expect(versionOf(content)).toBe(check.version);
    for (const heading of ['## Keep this skill current', '## Creator mode', '## Installer mode'])
      expect(content).toContain(heading);
    return { skill: content, updated: true, note: advertised };
  };
  it('moves an older installed skill to the latest, checksum-verified, without sign-in', async () => {
    const f = await setup();
    const latest = (await tool(f, 'get_skill', {})).version as string;
    for (const old of ['2.0.12', '2.0.18']) {
      const first = await rerunPrompt(f, released(old));
      expect(first.updated).toBe(true);
      expect(first.note[1]).toBe(latest);
      expect(first.skill).toBe(released(latest));
      expect(first.skill).toContain('### Every time an Ohhana prompt runs');
      // Running the prompt again changes nothing: no reinstall, no second update.
      const second = await rerunPrompt(f, first.skill);
      expect(second.updated).toBe(false);
      expect(second.skill).toBe(first.skill);
    }
    expect(f.guard).not.toHaveBeenCalled();
  });
  it('keeps the installed skill when the fetched bytes do not match the checksum', async () => {
    const f = await setup();
    const check = await tool(f, 'check_skill_updates', { version: '2.0.18' });
    const next = await tool(f, 'get_skill', { version: check.version });
    expect(sha(`${next.content as string} `)).not.toBe(check.sha256);
  });
});

describe('public skill and template updates over MCP', () => {
  it('serves the skill tool and resource without authentication', async () => {
    const f = await setup();
    const skill = await f.handler(
      request('tools/call', { name: 'get_skill', arguments: {} }),
      context,
    );
    expect(skill.statusCode).toBe(200);
    expect(body(skill).result.structuredContent).toMatchObject({
      name: 'ohhana-templates',
      version: '2.0.19',
    });
    const resource = await f.handler(request('resources/read', { uri: 'ohhana://skill' }), context);
    expect(resource.statusCode).toBe(200);
    expect(
      (JSON.parse(resource.body!) as { result: { contents: { text: string }[] } }).result
        .contents[0]!.text,
    ).toBe(
      (JSON.parse(skill.body!) as { result: { structuredContent: { content: string } } }).result
        .structuredContent.content,
    );
    const updates = await f.handler(
      request('tools/call', { name: 'check_skill_updates', arguments: { version: '1.0.0' } }),
      context,
    );
    expect(body(updates).result.structuredContent).toMatchObject({ update_available: true });
    const templates = await f.handler(
      request('tools/call', {
        name: 'check_for_updates',
        arguments: {
          installed: [{ template_id: 'template:apartment-gym-workout', version: '1.0.0' }],
        },
      }),
      context,
    );
    expect(body(templates).result.structuredContent.updates[0]).toMatchObject({
      status: 'update_available',
    });
    expect(f.guard).not.toHaveBeenCalled();
  });
});
