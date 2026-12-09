import type { Context, LambdaFunctionURLEvent } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handler } from '../src/placeholder';

const context = { awsRequestId: 'req-456' } as Context;

function request(method: string): LambdaFunctionURLEvent {
  return {
    rawPath: '/mcp',
    rawQueryString: '',
    headers: { authorization: 'Bearer do-not-log' },
    body: '{"jsonrpc":"2.0","method":"initialize","params":{"secret":"do-not-log"}}',
    requestContext: { http: { method } },
  } as unknown as LambdaFunctionURLEvent;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MCP placeholder', () => {
  it('answers 404 JSON that is never cached and carries the request ID', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = handler(request('POST'), context);

    expect(response).toEqual({
      statusCode: 404,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-request-id': 'req-456',
      },
      body: JSON.stringify({
        error: 'not_available',
        message: 'The Muse Recipes MCP server is not available yet.',
        requestId: 'req-456',
      }),
    });
  });

  it('logs at INFO only, with the method and path and nothing else from the request', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    handler(request('POST'), context);

    expect(info).toHaveBeenCalledExactlyOnceWith({
      event: 'mcp.placeholder',
      method: 'POST',
      path: '/mcp',
    });
    expect(JSON.stringify(info.mock.calls)).not.toContain('do-not-log');
    expect(error).not.toHaveBeenCalled();
  });
});
