import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handler } from '../src/handlers/placeholder';

const context = { awsRequestId: 'req-123' } as Context;

function request(method: string, rawPath: string): APIGatewayProxyEventV2 {
  return {
    rawPath,
    rawQueryString: 'token=do-not-log',
    headers: { authorization: 'Bearer do-not-log' },
    body: 'do-not-log',
    requestContext: { http: { method } },
  } as unknown as APIGatewayProxyEventV2;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('API placeholder', () => {
  it('answers 404 JSON that is never cached and carries the request ID', () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = handler(request('GET', '/api/templates'), context);

    expect(response.statusCode).toBe(404);
    expect(response.headers).toEqual({
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-request-id': 'req-123',
    });
    expect(JSON.parse(response.body ?? '')).toEqual({
      error: 'not_available',
      message: 'The Muse Recipes API is not available yet.',
      requestId: 'req-123',
    });
  });

  it('logs the method and path and nothing else from the request', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    handler(request('POST', '/api/uploads/presign'), context);

    expect(info).toHaveBeenCalledExactlyOnceWith({
      event: 'api.placeholder',
      method: 'POST',
      path: '/api/uploads/presign',
    });
    expect(JSON.stringify(info.mock.calls)).not.toContain('do-not-log');
  });
});
