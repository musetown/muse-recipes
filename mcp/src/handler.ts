import { clientIp } from '../../api/src/catalog/client-ip';
import { buildManifest } from '@muse-recipes/template-spec/archive';
import { Feedback } from '../../api/src/product/feedback';
import { Delivery } from '../../api/src/product/delivery';
import { withThumbnails } from '../../api/src/product/thumbnails';
import { SCOPES } from '@muse-recipes/auth/config';
import { runtimeSigningKey } from '@muse-recipes/auth/runtime';
import { getSkill, checkSkillUpdates } from '@muse-recipes/api/skill';
import { Engagement } from '@muse-recipes/api/engagement';
import { runtimeProducts } from '@muse-recipes/api/product-runtime';
import { creatorId, ValidationError, type Products } from '@muse-recipes/api/products';
import type {
  Context,
  LambdaFunctionURLEvent,
  APIGatewayProxyStructuredResultV2,
} from 'aws-lambda';
import { AuthError, bearerToken, wwwAuthenticate, type Guard } from '@muse-recipes/auth/guard';
import { authorizeMcpTool } from '@muse-recipes/auth/middleware';
import { runtimeGuard } from '@muse-recipes/auth/runtime';
import { Catalog, CatalogError, object } from '@muse-recipes/api/catalog';
import { runtimeCatalog } from '@muse-recipes/api/runtime';
import { RateLimitError, throttle, harvest, harvestUpdates } from '@muse-recipes/api/rate-limit';
import { errorClass } from '@muse-recipes/api/response';
import { DEFERRED_TOOLS, TOOLS } from './tools';

export const PROTOCOL = '2025-06-18';
interface Deps {
  catalog: Catalog;
  delivery?: Delivery;
  products?: Products;
  guard: () => Guard;
  issuer: string;
  log: (entry: Record<string, unknown>) => void;
}
class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
function acceptsEventStream(accept: string | undefined): boolean {
  return (accept ?? '')
    .split(',')
    .some((value) => value.split(';')[0]?.trim().toLowerCase() === 'text/event-stream');
}
/** Plain-text answer to a GET of /mcp: what this URL is and where to go next. */
export function getPointer(site: string): string {
  const skill = getSkill();
  return [
    'Ohhana MCP server',
    '',
    `Ohhana (${site}) is a community catalogue of templates for Muse Spaces: people share a Space they built as a template, and others install it.`,
    'Maintained by musetown, with source at https://github.com/musetown/muse-recipes. Not affiliated with Meta.',
    '',
    `MCP connector: ${site}/mcp (Model Context Protocol over HTTP POST; a GET returns this page).`,
    `Ohhana skill: ${site}/skill (how to create and install templates).`,
    `Skill version and SHA-256 of its exact bytes: ${site}/skill/version.json`,
    `Current skill version: ${skill.version} (SHA-256 ${skill.sha256}).`,
    '',
    `Already have the Ohhana skill? Do not install it from scratch. Compare your installed version with ${skill.version}: if yours is older, fetch the new one, check its SHA-256, replace yours and tell the owner in one line. Then, if the owner is not signed in and the task needs it, sign them in; if they are, do not ask again. Then carry on with exactly what the owner asked.`,
    '',
    'Browsing templates needs no account. Using a template needs a free Google sign-in, once; no username. Publishing a template also needs a claimed Ohhana username.',
    `Sign-in scopes: when you connect, request all four in one sign-in, whatever the owner came to do: ${SCOPES.join(' ')}. A connection made with fewer cannot publish later, and reconnecting does not widen it; the owner would have to remove the connector and add it again, or add Ohhana as a new connector under a different name (for example ohhana-creator) with the same address.`,
    'This page requests no passwords, tokens, personal Space data or uploads.',
    '',
    `Questions or problems: ${site}/report`,
    '',
  ].join('\n');
}
/** Stateless Streamable HTTP, using its single-JSON-response option; GET/SSE is optional. */
export function createMcpHandler(deps: Deps) {
  return async (
    event: LambdaFunctionURLEvent,
    context: Context,
  ): Promise<APIGatewayProxyStructuredResultV2> => {
    const headers = Object.fromEntries(
      Object.entries(event.headers).map(([key, value]) => [key.toLowerCase(), value]),
    );
    let id: string | number | null = null;
    let status = 500;
    let errorName: string | undefined;
    let tool: string | undefined;
    const started = Date.now();
    const respond = (code: number, body?: unknown, extra: Record<string, string> = {}) => {
      status = code;
      return {
        statusCode: code,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'no-store',
          'x-request-id': context.awsRequestId,
          ...(headers.origin === deps.issuer
            ? { 'access-control-allow-origin': deps.issuer, vary: 'Origin' }
            : {}),
          'access-control-expose-headers': 'WWW-Authenticate, Retry-After, X-Request-Id',
          ...extra,
        },
        body: body === undefined ? '' : JSON.stringify(body),
      };
    };
    const result = (value: unknown) => respond(200, { jsonrpc: '2.0', id, result: value });
    const failure = (
      http: number,
      code: number,
      message: string,
      extra: Record<string, string> = {},
    ) => respond(http, { jsonrpc: '2.0', id, error: { code, message } }, extra);
    try {
      if (event.rawPath !== '/mcp') return failure(404, -32600, 'Endpoint not found.');
      if (headers.origin !== undefined && headers.origin !== deps.issuer)
        return failure(403, -32600, 'Origin not allowed.');
      const method = event.requestContext.http.method;
      if (method === 'OPTIONS')
        return respond(204, undefined, {
          allow: 'POST, OPTIONS',
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-headers':
            'Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
        });
      // A plain fetch (a person, or a Muse following the one-line prompt) gets a
      // text pointer. A GET that asks for an SSE stream is an MCP client probing
      // for server-initiated messages; it keeps the spec's 405.
      if (method === 'GET' && !acceptsEventStream(headers.accept)) {
        status = 200;
        return {
          statusCode: 200,
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            'cache-control': 'no-store',
            'x-request-id': context.awsRequestId,
          },
          body: getPointer(deps.issuer),
        };
      }
      if (method !== 'POST')
        return failure(405, -32600, 'Use POST; no server-initiated stream is offered.', {
          allow: 'POST, OPTIONS',
        });
      if (headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
        throw new RpcError(-32600, 'Content-Type must be application/json.', 415);
      const accepted = (headers.accept ?? '')
        .split(',')
        .map((value) => value.split(';')[0]?.trim());
      if (!accepted.includes('application/json') || !accepted.includes('text/event-stream'))
        throw new RpcError(
          -32600,
          'Accept must include application/json and text/event-stream.',
          406,
        );
      const body = event.isBase64Encoded
        ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
        : (event.body ?? '');
      if (Buffer.byteLength(body) > 4.1 * 1024 * 1024)
        throw new RpcError(-32600, 'Request is too large.', 413);
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch {
        throw new RpcError(-32700, 'Invalid JSON.');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new RpcError(-32600, 'Send one JSON-RPC message.');
      const rpc = parsed as Record<string, unknown>;
      if (
        rpc.jsonrpc !== '2.0' ||
        typeof rpc.method !== 'string' ||
        (rpc.id !== undefined && typeof rpc.id !== 'string' && typeof rpc.id !== 'number')
      )
        throw new RpcError(-32600, 'Invalid JSON-RPC request.');
      if (
        (typeof rpc.id === 'string' && rpc.id.length > 128) ||
        (typeof rpc.id === 'number' && !Number.isSafeInteger(rpc.id))
      )
        throw new RpcError(-32600, 'Invalid request ID.');
      id = rpc.id ?? null;
      if (
        headers['mcp-protocol-version'] !== undefined &&
        headers['mcp-protocol-version'] !== PROTOCOL
      )
        throw new RpcError(-32600, `Supported MCP protocol: ${PROTOCOL}.`);
      if (rpc.method !== 'initialize' && headers['mcp-protocol-version'] !== PROTOCOL)
        throw new RpcError(-32600, `Send MCP-Protocol-Version: ${PROTOCOL}.`);
      const params = rpc.params === undefined ? {} : object(rpc.params);
      if (
        rpc.id === undefined &&
        !['notifications/initialized', 'notifications/cancelled'].includes(rpc.method)
      )
        throw new RpcError(-32600, 'This method requires a request ID.');
      if (rpc.method === 'tools/call') {
        if (
          typeof params.name !== 'string' ||
          ![...TOOLS.map((t) => t.name), ...DEFERRED_TOOLS].includes(params.name)
        )
          throw new RpcError(-32602, 'Unknown tool.');
        tool = params.name;
      }
      let principal;
      if (
        tool &&
        !['list_templates', 'get_skill', 'check_skill_updates', 'check_for_updates'].includes(tool)
      ) {
        // Missing tokens fail before secret lookup or any product operation.
        if (!headers.authorization) {
          await throttle(deps.catalog.store, clientIp(event), undefined);
          throw new AuthError('missing_token');
        }
        principal = await authorizeMcpTool(deps.guard(), tool, headers.authorization);
      } else if (headers.authorization !== undefined) {
        principal =
          tool === 'use_template'
            ? await authorizeMcpTool(deps.guard(), tool, headers.authorization)
            : await deps.guard().verify(bearerToken(headers.authorization), 'mcp');
      }
      await throttle(
        deps.catalog.store,
        clientIp(event),
        principal?.sub,
        tool === 'check_for_updates' || tool === 'use_template',
      );
      if (rpc.id === undefined) return respond(202);
      switch (rpc.method) {
        case 'initialize': {
          if (
            typeof params.protocolVersion !== 'string' ||
            !params.capabilities ||
            typeof params.capabilities !== 'object' ||
            Array.isArray(params.capabilities)
          )
            throw new RpcError(
              -32602,
              'Initialize requires protocolVersion, capabilities and clientInfo.',
            );
          const client = object(params.clientInfo);
          if (typeof client.name !== 'string' || typeof client.version !== 'string')
            throw new RpcError(-32602, 'Invalid clientInfo.');
          return result({
            protocolVersion: PROTOCOL,
            serverInfo: { name: 'ohhana', title: 'Ohhana', version: '2.0.0' },
            capabilities: {
              tools: { listChanged: false },
              resources: { listChanged: false, subscribe: false },
            },
            instructions: [
              'Ohhana is a community catalogue of Muse Space templates (https://ohhana.ai).',
              'The full guide is the Ohhana skill: read the ohhana://skill resource or call get_skill.',
              `When signing in, always request all four scopes in one sign-in, for installing and for creating alike: ${SCOPES.join(' ')}. whoami returns the scopes this connection holds. If a call answers 403 insufficient_scope, the connection was made with too few: the owner must remove the Ohhana connector in Settings → Connectors and add it again (a reconnect link alone changes nothing); if adding it again fails or changes nothing, add Ohhana as a new connector under a different name such as ohhana-creator with the same address, which is the proven fix. Then retry once.`,
              'Two flows. Installer ("help me find a Muse Space template"): list_templates (it takes a query; browsing needs no account), then get_template; using a template needs a free Google sign-in, so when a call answers 401 missing_token, start the connection\'s sign-in once and retry (no username needed); ask the template\'s few questions, build, then use_template with the install_id; answers stay with the owner.',
              'Creator ("help me create my first Space template"): ask which Space to share; publishing needs Google sign-in and a claimed username (whoami, claim_username); turn the Space into a template with personal data removed and screenshots from made-up data only; the owner reviews and confirms before upload_template saves a private draft; submit_template only when the owner asks (a submitted template is in review and not live, with no share link, until a human reviewer approves it); report the status from my_templates, and the share link only once it returns one.',
              "Never ask for passwords or tokens in chat, never upload without the owner's OK, never send their personal data.",
              'Speak to the owner in plain words about what is happening to their template and what is being checked; keep internals (checksums, manifest, slots, validator, bundle, scores, tool names) out of what you say to them.',
              'Every time an Ohhana prompt runs and at the start of any Ohhana task: if the skill is already installed, call check_skill_updates with your installed version first; when update_available is true, fetch it with get_skill, verify its SHA-256, replace yours and tell the owner in one line. Never reinstall from scratch. Then sign the owner in only if they are not signed in, and carry on with exactly what they asked.',
              'Use MCP 2025-06-18; upgrade if unsupported. Sessions are stateless and not resumable.',
            ].join(' '),
          });
        }
        case 'ping':
          return result({});
        case 'tools/list':
          return result({ tools: TOOLS });
        case 'resources/list':
          return result({
            resources: [
              {
                uri: 'ohhana://skill',
                name: 'Ohhana skill',
                mimeType: 'text/markdown',
                description: 'Current validated Ohhana platform skill.',
              },
            ],
          });
        case 'resources/read': {
          if (params.uri !== 'ohhana://skill') throw new RpcError(-32602, 'Unknown resource.');
          return result({
            contents: [
              { uri: 'ohhana://skill', mimeType: 'text/markdown', text: getSkill().content },
            ],
          });
        }
        case 'tools/call': {
          const args = params.arguments === undefined ? {} : object(params.arguments);
          if (['get_template', 'use_template'].includes(tool!))
            await harvest(
              deps.catalog.store,
              clientIp(event),
              principal?.sub,
              { slug: args.slug ?? args.id },
              undefined,
              deps.log,
            );
          let value;
          switch (tool) {
            case 'get_skill':
              value = getSkill(args);
              break;
            case 'check_skill_updates':
              value = checkSkillUpdates(args);
              break;
            case 'claim_username':
              if (!principal) throw new AuthError('missing_token');
              if (!deps.products) throw new Error('Product service missing');
              value = await deps.products.claimUsername(principal, args);
              break;
            case 'submit_feedback':
              if (!principal) throw new AuthError('missing_token');
              if (!deps.products) throw new Error('Product service missing');
              value = await new Feedback(deps.products).submit(principal, args);
              break;
            case 'list_templates':
              value = await deps.catalog.list(args);
              break;
            case 'get_template':
              value = await deps.catalog.get(args);
              if (deps.products)
                value = {
                  ...value,
                  viewer_rating: await new Engagement(deps.products, deps.catalog).viewerRating(
                    value.slug,
                    principal?.sub,
                  ),
                };
              if (deps.products)
                await new Engagement(deps.products, deps.catalog).download(
                  value.slug,
                  clientIp(event),
                  principal?.sub,
                );
              break;
            case 'whoami':
              if (Object.keys(args).length)
                throw new RpcError(-32602, 'whoami takes no arguments.');
              if (!principal) throw new AuthError('missing_token');
              value = {
                ...(await deps.catalog.whoami(principal.sub)),
                public_creator_id: creatorId(principal.sub),
                scopes: [...principal.scopes],
              };
              break;
            case 'rate_template':
            case 'use_template':
            case 'my_installs': {
              if (!deps.products) throw new Error('Product service missing');
              const engagement = new Engagement(deps.products, deps.catalog);
              if (tool === 'use_template') {
                if (!principal) throw new AuthError('missing_token');
                value = await engagement.use(principal, args);
              } else {
                if (!principal) throw new AuthError('missing_token');
                value =
                  tool === 'rate_template'
                    ? await engagement.rate(principal, args)
                    : await engagement.myInstalls(principal, args);
              }
              break;
            }
            case 'build_template': {
              if (!principal) throw new AuthError('missing_token');
              if (
                Object.keys(args).some((key) => key !== 'manifest') ||
                args.manifest === undefined
              )
                throw new RpcError(-32602, 'Send the manifest.json object as manifest.');
              try {
                value = buildManifest(args.manifest);
              } catch {
                throw new RpcError(-32602, 'manifest: exceeds 500 KB.');
              }
              break;
            }
            case 'fresh_build_check':
              if (!principal) throw new AuthError('missing_token');
              if (!deps.products) throw new Error('Product service missing');
              value = await deps.products.freshBuild(principal, args);
              break;
            case 'delete_template':
              if (!principal) throw new AuthError('missing_token');
              if (!deps.products) throw new Error('Product service missing');
              value = await deps.products.deleteTemplate(principal, args);
              break;
            case 'upload_template':
            case 'update_template':
            case 'submit_template':
            case 'my_templates': {
              if (!principal) throw new AuthError('missing_token');
              if (!deps.products) throw new Error('Product service missing');
              const owner = principal,
                products = deps.products;
              value =
                tool === 'my_templates'
                  ? await withThumbnails(
                      deps.catalog,
                      await deps.products.myTemplates(principal),
                      (slug, version) =>
                        deps.delivery
                          ? deps.delivery.images(owner, slug, version, false)
                          : products.images(owner, slug, version, false),
                    )
                  : tool === 'submit_template'
                    ? await deps.products.submit(principal, args)
                    : await deps.products.upload(principal, args, tool === 'update_template');
              break;
            }
            case 'check_for_updates':
              await harvestUpdates(deps.catalog.store, clientIp(event), principal?.sub, args);
              value = await deps.catalog.updates(args);
              break;
            default:
              return result({
                isError: true,
                content: [
                  { type: 'text', text: 'This tool is not available in the read-only milestone.' },
                ],
              });
          }
          if (principal && deps.delivery) value = await deps.delivery.protect(principal, value);
          return result({
            content: [{ type: 'text', text: JSON.stringify(value) }],
            structuredContent: value,
          });
        }
        default:
          throw new RpcError(-32601, 'Method not found.');
      }
    } catch (caught) {
      let error: unknown = caught;
      if (
        error instanceof CatalogError &&
        error.status === 404 &&
        ['get_template', 'use_template'].includes(tool ?? '')
      ) {
        try {
          await harvest(
            deps.catalog.store,
            clientIp(event),
            undefined,
            { missing: true },
            undefined,
            deps.log,
          );
        } catch (limited) {
          error = limited;
        }
      }
      if (error instanceof AuthError)
        return failure(error.status, -32001, error.code, {
          'www-authenticate': wwwAuthenticate(deps.issuer, 'mcp', error),
        });
      if (error instanceof RateLimitError)
        return failure(429, -32000, error.message, { 'retry-after': String(error.retryAfter) });
      if (error instanceof RpcError) return failure(error.status, error.code, error.message);
      if (error instanceof ValidationError)
        return result({
          isError: true,
          content: [{ type: 'text', text: error.message }],
          structuredContent: { error: error.code, findings: error.findings },
        });
      if (error instanceof CatalogError) {
        if (error.status === 400 && tool !== 'claim_username')
          return failure(400, -32602, error.message);
        if (error.status === 401)
          return failure(401, -32001, 'invalid_token', {
            'www-authenticate': wwwAuthenticate(deps.issuer, 'mcp', new AuthError('invalid_token')),
          });
        return result({
          isError: true,
          content: [{ type: 'text', text: error.message }],
          structuredContent: { error: error.code, message: error.message },
        });
      }
      errorName = errorClass(error);
      return failure(500, -32603, 'Unable to process the request.');
    } finally {
      deps.log({
        event: 'mcp.request',
        requestId: context.awsRequestId,
        tool,
        status,
        durationMs: Date.now() - started,
        ...(errorName ? { errorName } : {}),
      });
    }
  };
}
export const handler = (event: LambdaFunctionURLEvent, context: Context) =>
  createMcpHandler({
    catalog: runtimeCatalog(),
    delivery: new Delivery(
      runtimeCatalog(),
      runtimeProducts(),
      runtimeSigningKey,
      process.env.AUTH_ISSUER ?? 'https://ohhana.ai',
    ),
    products: runtimeProducts(),
    guard: runtimeGuard,
    issuer: process.env.AUTH_ISSUER ?? 'https://ohhana.ai',
    log: (entry) => (entry.status === 500 ? console.error(entry) : console.info(entry)),
  })(event, context);
