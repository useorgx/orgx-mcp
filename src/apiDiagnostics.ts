import { AsyncLocalStorage } from 'node:async_hooks';
import { addOriginTimings, originTimingPerformance, readContextPackTimings, type OriginTimings } from './originTimings';

/** Correlation is diagnostic only: it never grants actor or workspace authority. */
export interface ApiDiagnostics {
  trace_id: string;
  last_request_id: string;
  calls: number;
  attempts: number;
  fallbacks: number;
  failures: number;
  timeouts: number;
  headers_ms: number;
  body_ms: number;
  last_status: number;
  last_error: string;
  /** Per-stage sums/counts over API attempts; concurrent stages are not wall time. */
  origin_timings?: OriginTimings;
}

type ApiBodyOutcome = 'completed' | 'body_timeout' | 'body_error' | 'cancelled';

// Union of API intervals in one tool invocation. Unlike stage sums, overlapping
// requests count once. A completed zero and an unobserved interval differ.
class UpstreamWait {
  private active = 0;
  private startedAt = 0;
  private total?: number;

  begin(): () => void {
    if (this.active++ === 0) this.startedAt = performance.now();
    return () => {
      if (--this.active === 0) {
        this.total = (this.total ?? 0) + Math.max(0, performance.now() - this.startedAt);
      }
    };
  }

  performanceFields(): Record<string, number> {
    return this.active || this.total === undefined ? {} : { api_upstream_wall_ms: Math.round(this.total) };
  }
}

type Invocation = { traceparent: string; diagnostics: ApiDiagnostics; wait: UpstreamWait };
const invocations = new AsyncLocalStorage<Invocation>();
const requests = new AsyncLocalStorage<ApiRequestObservation>();
const responses = new WeakMap<Response, ApiRequestObservation>();

export function validTraceparent(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return /^00-(?!0{32}-)[a-f0-9]{32}-(?!0{16}-)[a-f0-9]{16}-0[01]$/.test(value)
    ? value
    : null;
}

function newTraceparent(): string {
  return `00-${crypto.randomUUID().replace(/-/g, '')}-${crypto
    .randomUUID()
    .replace(/-/g, '')
    .slice(0, 16)}-01`;
}

export function withInvocationDiagnostics<T>(extra: unknown, fn: () => T): T {
  const headers = (
    extra as { requestInfo?: { headers?: Record<string, unknown> } } | null
  )?.requestInfo?.headers;
  const traceparent =
    validTraceparent(headers?.traceparent) ?? newTraceparent();
  return invocations.run(
    {
      traceparent,
      wait: new UpstreamWait(),
      diagnostics: {
        trace_id: traceparent.split('-')[1],
        last_request_id: '',
        calls: 0,
        attempts: 0,
        fallbacks: 0,
        failures: 0,
        timeouts: 0,
        headers_ms: 0,
        body_ms: 0,
        last_status: 0,
        last_error: '',
      },
    },
    fn
  );
}

export function invocationDiagnostics(): ApiDiagnostics | undefined {
  const current = invocations.getStore();
  if (!current) return undefined;
  const { origin_timings, ...diagnostics } = current.diagnostics;
  return { ...diagnostics, ...(origin_timings ? { origin_timings: structuredClone(origin_timings) } : {}) };
}

export class ApiRequestObservation {
  readonly requestId = crypto.randomUUID();
  readonly traceparent: string;
  private failed = false;
  private lastError = 'request_failed';
  private readonly diagnostics = invocations.getStore()?.diagnostics;
  private readonly wait = invocations.getStore()?.wait;
  beginWait(): (() => void) | undefined {
    return this.wait?.begin();
  }
  constructor(headers: Headers, private readonly observeContextPack = false) {
    this.traceparent =
      invocations.getStore()?.traceparent ??
      validTraceparent(headers.get('traceparent')) ??
      newTraceparent();
    headers.set('traceparent', this.traceparent);
    headers.set('X-Request-ID', this.requestId);
    headers.set('X-Correlation-ID', this.requestId);
    if (this.diagnostics) {
      this.diagnostics.calls++;
      this.diagnostics.last_request_id = this.requestId;
    }
  }
  run<T>(fn: () => T): T {
    return requests.run(this, fn);
  }
  failure(code = this.lastError, status?: number): void {
    if (this.failed) return;
    this.failed = true;
    if (this.diagnostics) {
      this.diagnostics.failures++;
      this.diagnostics.last_error = code;
      if (status) this.diagnostics.last_status = status;
    }
    this.log('orgx_api_failure', { outcome: code, status: status ?? 0 });
  }
  log(event: string, fields: Record<string, string | number | boolean>): void {
    // Never log URLs, queries, headers, bodies, actor IDs or exception messages.
    console.info(
      JSON.stringify({
        event,
        request_id: this.requestId,
        trace_id: this.traceparent.split('-')[1],
        ...fields,
      })
    );
  }
  async fetch(
    url: string,
    init: RequestInit,
    fallback: boolean
  ): Promise<Response> {
    const started = performance.now();
    let status = 0;
    let outcome = 'network_error';
    let contextTimings: ReturnType<typeof readContextPackTimings> | undefined;
    if (this.diagnostics) {
      this.diagnostics.attempts++;
      if (fallback) this.diagnostics.fallbacks++;
    }
    const finishWait = this.beginWait();
    try {
      const response = await fetchUntilAbort(url, init);
      if (this.diagnostics) {
        const serverTiming = response.headers.get('server-timing');
        if (this.observeContextPack) contextTimings = readContextPackTimings(serverTiming);
        const timings = this.diagnostics.origin_timings ?? {};
        addOriginTimings(timings, serverTiming);
        if (Object.keys(timings).length) this.diagnostics.origin_timings = timings;
      }
      status = response.status;
      outcome = response.ok ? 'succeeded' : 'http_error';
      responses.set(response, this);
      return response;
    } catch (error) {
      if (init.signal?.aborted) {
        outcome =
          typeof init.signal.reason === 'string' &&
          init.signal.reason.startsWith('timeout after ')
            ? 'headers_timeout'
            : 'cancelled';
        if (outcome === 'headers_timeout' && this.diagnostics)
          this.diagnostics.timeouts++;
      }
      throw error;
    } finally {
      finishWait?.();
      if (outcome !== 'succeeded') this.lastError = outcome;
      const duration = Math.max(0, Math.round(performance.now() - started));
      if (this.diagnostics) {
        this.diagnostics.headers_ms += duration;
        this.diagnostics.last_status = status;
        if (outcome !== 'succeeded') this.diagnostics.last_error = outcome;
      }
      const method = (init.method ?? 'GET').toUpperCase();
      this.log('orgx_api_attempt', {
        method: /^(GET|HEAD|OPTIONS|POST|PATCH|PUT|DELETE)$/.test(method)
          ? method
          : 'OTHER',
        fallback,
        status,
        outcome,
        headers_ms: duration,
        ...contextTimings,
      });
    }
  }
  body(duration: number, outcome: ApiBodyOutcome, terminalFailure = true): void {
    if (outcome !== 'completed') {
      this.lastError = outcome;
      if (terminalFailure) this.failure(outcome);
    }
    if (this.diagnostics) {
      this.diagnostics.body_ms += duration;
      if (outcome === 'body_timeout') {
        this.diagnostics.timeouts++;
      }
    }
    this.log('orgx_api_body', {
      body_ms: duration,
      outcome,
    });
  }
}

// Some host transports acknowledge abort late, or never settle. Release the
// caller at the deadline even then, and dispose of any late response stream.
function fetchUntilAbort(url: string, init: RequestInit): Promise<Response> {
  const signal = init.signal;
  if (!signal) return fetch(url, init);
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<Response>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    try {
      fetch(url, init).then(response => {
        signal.removeEventListener('abort', abort);
        if (signal.aborted) {
          void response.body?.cancel().catch(() => undefined);
          return;
        }
        resolve(response);
      }, error => {
        signal.removeEventListener('abort', abort);
        reject(error);
      });
    } catch (error) {
      signal.removeEventListener('abort', abort);
      reject(error);
    }
  });
}

export function observedApiFetch(
  url: string,
  init: RequestInit,
  fallback: boolean
): Promise<Response> {
  const observation = requests.getStore();
  return observation
    ? observation.fetch(url, init, fallback)
    : fetchUntilAbort(url, init);
}

export function beginApiBodyWait(response: Response): (() => void) | undefined {
  return (responses.get(response) ?? requests.getStore())?.beginWait();
}

export function recordApiBody(
  response: Response,
  duration: number,
  outcome: ApiBodyOutcome,
  terminalFailure = true
): void {
  (responses.get(response) ?? requests.getStore())?.body(duration, outcome, terminalFailure);
}

export function currentApiReferences(): Record<string, string> {
  const current = requests.getStore();
  return current
    ? {
        request_id: current.requestId,
        trace_id: current.traceparent.split('-')[1],
      }
    : {};
}

export function withResponseDiagnostics<T>(response: Response, fn: () => T): T {
  const observation = responses.get(response);
  return observation ? observation.run(fn) : fn();
}

/** Support references travel with widget results without exposing request content. */
export function attachDiagnosticReferences(value: unknown, executionMs?: number): unknown {
  const diagnostics = invocationDiagnostics();
  if (
    !diagnostics?.calls ||
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('content' in value || 'structuredContent' in value)
  )
    return value;
  const result = value as Record<string, unknown>;
  const meta =
    result._meta &&
    typeof result._meta === 'object' &&
    !Array.isArray(result._meta)
      ? (result._meta as Record<string, unknown>)
      : {};
  return {
    ...result,
    _meta: {
      ...meta,
      'orgx/diagnostics': {
        trace_id: diagnostics.trace_id,
        request_id: diagnostics.last_request_id,
      },
      'orgx/performance': {
        tool_execution_ms: executionMs,
        api_calls: diagnostics.calls,
        api_attempts: diagnostics.attempts,
        api_fallbacks: diagnostics.fallbacks,
        api_failures: diagnostics.failures,
        api_timeouts: diagnostics.timeouts,
        api_headers_ms: diagnostics.headers_ms,
        api_body_ms: diagnostics.body_ms,
        ...invocations.getStore()?.wait.performanceFields(),
        ...originTimingPerformance(diagnostics.origin_timings),
      },
    },
  };
}
