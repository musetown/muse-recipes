/** Small CDP adapter for an operator-owned, isolated Chrome profile. No cookies
 * or tokens leave the browser. Only a new smoke tab is controlled. */
type Json = Record<string, unknown>;
export interface SmokeBrowser {
  goto(path: string): Promise<void>;
  evaluate<T>(expression: string): Promise<T>;
  wait(expression: string, label: string): Promise<void>;
  close(): Promise<void>;
}

export function loopbackEndpoint(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.origin !== value ||
    url.username ||
    url.password
  )
    throw new Error('Browser endpoint must be an http://127.0.0.1:PORT origin');
  return url;
}

export async function connectBrowser(endpoint: string, origin: string): Promise<SmokeBrowser> {
  loopbackEndpoint(endpoint);
  const response = await fetch(`${endpoint}/json/version`, {
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error('Chrome debugging endpoint unavailable');
  const info = (await response.json()) as { webSocketDebuggerUrl: string };
  const socketUrl = new URL(info.webSocketDebuggerUrl);
  if (socketUrl.protocol !== 'ws:' || socketUrl.host !== new URL(endpoint).host)
    throw new Error('Unexpected Chrome debugging socket');
  const socket = new WebSocket(socketUrl);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Chrome connection timed out'));
    }, 10000);
    socket.addEventListener(
      'open',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
    socket.addEventListener(
      'error',
      () => {
        clearTimeout(timer);
        reject(new Error('Chrome connection failed'));
      },
      {
        once: true,
      },
    );
  });
  let id = 0;
  const pending = new Map<
    number,
    { resolve: (value: Json) => void; reject: (error: Error) => void }
  >();
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      result?: Json;
      error?: unknown;
    };
    const call = message.id === undefined ? undefined : pending.get(message.id);
    if (!call) return;
    if (message.error) call.reject(new Error('Chrome command failed'));
    else call.resolve(message.result ?? {});
  });
  socket.addEventListener('close', () => {
    for (const call of pending.values()) call.reject(new Error('Chrome disconnected'));
  });
  const send = (method: string, params: Json = {}, sessionId?: string): Promise<Json> => {
    const requestId = ++id;
    return new Promise<Json>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`Chrome timeout: ${method}`));
      }, 35000);
      // Cleanup is attached to the callbacks so completed commands leave no timers.
      pending.set(requestId, {
        resolve: (value) => {
          clearTimeout(timer);
          pending.delete(requestId);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          pending.delete(requestId);
          reject(error);
        },
      });
      socket.send(JSON.stringify({ id: requestId, method, params, sessionId }));
    });
  };
  let targetId: string | undefined;
  try {
    const target = await send('Target.createTarget', { url: 'about:blank' });
    targetId = String(target.targetId);
    const attached = await send('Target.attachToTarget', { targetId, flatten: true });
    const sessionId = String(attached.sessionId);
    const evaluate = async <T>(expression: string): Promise<T> => {
      const result = await send(
        'Runtime.evaluate',
        { expression, awaitPromise: true, returnByValue: true },
        sessionId,
      );
      if (result.exceptionDetails) throw new Error('Browser evaluation failed');
      return (result.result as { value: T }).value;
    };
    const wait = async (expression: string, label: string) => {
      const deadline = Date.now() + 30000;
      while (Date.now() < deadline) {
        // A navigation can briefly destroy the prior execution context.
        try {
          if (await evaluate<boolean>(expression)) return;
        } catch {
          /* Poll the new document until the bounded deadline. */
        }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      throw new Error(`Browser check timed out: ${label}`);
    };
    return {
      evaluate,
      wait,
      goto: async (path) => {
        const url = new URL(path, origin);
        if (url.origin !== origin) throw new Error('Smoke navigation must stay on the site');
        const marker = `${Date.now()}-${++id}`;
        await evaluate(`globalThis.__ohhanaSmokeNavigation = ${JSON.stringify(marker)}`);
        const result = await send('Page.navigate', { url: url.href }, sessionId);
        if (result.errorText) {
          const code =
            typeof result.errorText === 'string' && /^net::ERR_[A-Z_]+$/.test(result.errorText)
              ? result.errorText
              : 'unknown';
          throw new Error(`Browser navigation failed: ${code}`);
        }
        // Login redirects to Google; the operator handles it before further checks.
        if (!path.startsWith('/api/auth/login'))
          await wait(
            `globalThis.__ohhanaSmokeNavigation !== ${JSON.stringify(marker)} && location.href === ${JSON.stringify(url.href)} && document.readyState === 'complete'`,
            path,
          );
      },
      close: async () => {
        try {
          await send('Target.closeTarget', { targetId });
        } finally {
          socket.close();
        }
      },
    };
  } catch (error) {
    if (targetId) await send('Target.closeTarget', { targetId }).catch(() => undefined);
    socket.close();
    throw error;
  }
}
