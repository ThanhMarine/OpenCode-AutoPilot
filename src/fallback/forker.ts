import type { NormalizedModel } from '../discovery/types.js';

export interface ForkRequest {
  sourceSessionId: string;
  targetModel: NormalizedModel;
  directory?: string;
}

export type ForkMode = 'sdk' | 'http' | 'simulated' | 'switch-model';

export interface ForkResult {
  sessionId: string;
  mode: ForkMode;
}

export interface SessionForker {
  fork(request: ForkRequest): Promise<ForkResult>;
}

/**
 * Minimal structural view of the OpenCode SDK client used for forking.
 * Verified against @opencode-ai/sdk 1.19.5:
 *   client.session.fork({ path: { id } }) -> { data: Session }
 */
export interface ForkClientLike {
  session: {
    fork(options: {
      path: { id: string };
      query?: { directory?: string };
    }): Promise<{ data?: { id?: string } | undefined; error?: unknown }>;
  };
}

/** Production path: uses the SDK client supplied by the OpenCode plugin runtime. */
export class SdkSessionForker implements SessionForker {
  private readonly client: ForkClientLike;
  private readonly directory: string | undefined;

  constructor(client: ForkClientLike, directory?: string) {
    this.client = client;
    this.directory = directory;
  }

  async fork(request: ForkRequest): Promise<ForkResult> {
    const options: { path: { id: string }; query?: { directory?: string } } = {
      path: { id: request.sourceSessionId }
    };
    const directory = request.directory ?? this.directory;
    if (directory) {
      options.query = { directory };
    }

    const response = await this.client.session.fork(options);
    const sessionId = response?.data?.id;
    if (!sessionId) {
      throw new Error(
        `session.fork returned no session id for ${request.sourceSessionId}` +
          (response?.error ? `: ${JSON.stringify(response.error)}` : '')
      );
    }
    return { sessionId, mode: 'sdk' };
  }
}

export type FetchLike = (url: string, init?: {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * Headless path: POST {baseUrl}/session/{id}/fork directly.
 * Useful when AutoPilot runs outside a plugin but against `opencode serve`.
 */
export class HttpSessionForker implements SessionForker {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(baseUrl: string, fetchImpl: FetchLike = (url, init) => fetch(url, init)) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.fetchImpl = fetchImpl;
  }

  async fork(request: ForkRequest): Promise<ForkResult> {
    const query = request.directory ? `?directory=${encodeURIComponent(request.directory)}` : '';
    const url = `${this.baseUrl}/session/${encodeURIComponent(request.sourceSessionId)}/fork${query}`;

    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    });

    if (!response.ok) {
      throw new Error(`Session fork failed: HTTP ${response.status}`);
    }

    const body = (await response.json()) as { id?: unknown };
    if (typeof body?.id !== 'string' || body.id.length === 0) {
      throw new Error('Session fork response missing session id');
    }
    return { sessionId: body.id, mode: 'http' };
  }
}

/**
 * Deterministic stand-in for tests and offline use.
 * Always reports mode 'simulated' so callers never mistake it for a real fork.
 */
export class SimulatedSessionForker implements SessionForker {
  private counter = 0;

  fork(request: ForkRequest): Promise<ForkResult> {
    this.counter++;
    return Promise.resolve({
      sessionId: `sim-${request.sourceSessionId}-${this.counter}`,
      mode: 'simulated'
    });
  }
}
