import { afterEach, expect, it, vi } from 'vitest';
import { connectBrowser, loopbackEndpoint } from '../../scripts/smoke-browser';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture() {
  const commands: {
    id: number;
    method: string;
    params: Record<string, unknown>;
    sessionId?: string;
  }[] = [];
  const state = {
    exception: false,
    value: true,
    commandError: false,
    silent: false,
    closed: false,
  };
  class Socket extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event('open')));
    }
    send(data: string) {
      const command = JSON.parse(data) as (typeof commands)[number];
      commands.push(command);
      if (state.silent) return;
      const result =
        command.method === 'Target.createTarget'
          ? { targetId: 'new-tab' }
          : command.method === 'Target.attachToTarget'
            ? { sessionId: 'session' }
            : command.method === 'Runtime.evaluate'
              ? state.exception
                ? { exceptionDetails: { text: 'private error' } }
                : { result: { value: state.value } }
              : {};
      queueMicrotask(() =>
        this.dispatchEvent(
          new MessageEvent('message', {
            data: JSON.stringify({
              id: command.id,
              result,
              ...(state.commandError ? { error: { message: 'private protocol error' } } : {}),
            }),
          }),
        ),
      );
    }
    close() {
      state.closed = true;
      this.dispatchEvent(new Event('close'));
    }
  }
  vi.stubGlobal('WebSocket', Socket);
  const fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: () =>
      Promise.resolve({ webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/test' }),
  });
  vi.stubGlobal('fetch', fetch);
  return { commands, state, fetch };
}

it('accepts only loopback origins', () => {
  expect(loopbackEndpoint('http://127.0.0.1:9222').port).toBe('9222');
  for (const input of [
    'https://127.0.0.1:9222',
    'http://remote:9222',
    'http://localhost:9222',
    'http://user@127.0.0.1:9222',
    'http://127.0.0.1:9222/json',
    'http://127.0.0.1:9222/',
  ])
    expect(() => loopbackEndpoint(input)).toThrow();
});

it('controls only a new tab and evaluates in its attached session', async () => {
  const f = fixture();
  const browser = await connectBrowser('http://127.0.0.1:9222', 'https://ohhana.ai');
  await browser.goto('/submissions');
  expect(await browser.evaluate('true')).toBe(true);
  await browser.close();
  expect(f.commands.find((c) => c.method === 'Target.createTarget')?.params).toEqual({
    url: 'about:blank',
  });
  expect(
    f.commands
      .filter((c) => c.method === 'Runtime.evaluate')
      .every((c) => c.sessionId === 'session'),
  ).toBe(true);
  expect(
    f.commands.some((c) => c.method === 'Target.closeTarget' && c.params.targetId === 'new-tab'),
  ).toBe(true);
  expect(f.commands.some((c) => c.method === 'Browser.close')).toBe(false);
  expect(f.state.closed).toBe(true);
});

it('refuses remote debugging redirects and off-site navigation', async () => {
  const f = fixture();
  const browser = await connectBrowser('http://127.0.0.1:9222', 'https://ohhana.ai');
  await expect(browser.goto('https://other.example')).rejects.toThrow('stay on the site');
  await browser.close();
  f.fetch.mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ webSocketDebuggerUrl: 'ws://other.example/devtools' }),
  });
  await expect(connectBrowser('http://127.0.0.1:9222', 'https://ohhana.ai')).rejects.toThrow(
    'Unexpected Chrome',
  );
});

it('redacts browser exception details and protocol errors', async () => {
  const f = fixture();
  const browser = await connectBrowser('http://127.0.0.1:9222', 'https://ohhana.ai');
  f.state.exception = true;
  await expect(browser.evaluate('throw Error()')).rejects.toThrow('Browser evaluation failed');
  f.state.commandError = true;
  await expect(browser.evaluate('true')).rejects.toThrow('Chrome command failed');
  f.state.commandError = false;
  await browser.close();
});

it('bounds unanswered CDP commands and closes the socket even when tab cleanup fails', async () => {
  const f = fixture();
  const browser = await connectBrowser('http://127.0.0.1:9222', 'https://ohhana.ai');
  vi.useFakeTimers();
  f.state.silent = true;
  const pending = expect(browser.evaluate('true')).rejects.toThrow('Chrome timeout');
  await vi.advanceTimersByTimeAsync(35000);
  await pending;
  const close = expect(browser.close()).rejects.toThrow('Chrome timeout');
  await vi.advanceTimersByTimeAsync(35000);
  await close;
  expect(f.state.closed).toBe(true);
});
