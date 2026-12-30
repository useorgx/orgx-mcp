import { afterEach, describe, expect, it, vi } from 'vitest';

import { callOrgxApiJson } from '../src/orgxApi';

const env = {
  ORGX_API_URL: 'https://primary.example.test',
  ORGX_API_FALLBACK_URL: 'https://fallback.example.test',
  ORGX_SERVICE_KEY: 'oxk-operation-deadline-test',
};

function stalledFetch() {
  return vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    const abort = () => reject(new DOMException('aborted', 'AbortError'));
    if (init.signal?.aborted) abort();
    else init.signal?.addEventListener('abort', abort, { once: true });
  }));
}

describe('per-operation API deadline', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shares the shorter operation budget across stalled primary and fallback headers', async () => {
    vi.useFakeTimers();
    const fetch = stalledFetch();
    vi.stubGlobal('fetch', fetch);
    let settled = false;
    const rejected = expect(callOrgxApiJson(env, '/api/read', undefined, { timeoutMs: 10_000 }))
      .rejects.toThrow('took too long').finally(() => { settled = true; });

    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits longer for a slow operation, and only for that one', async () => {
    vi.useFakeTimers();
    const fetch = stalledFetch();
    vi.stubGlobal('fetch', fetch);
    const settled: string[] = [];
    const post = (name: string, slowOperationMs?: number) =>
      expect(callOrgxApiJson(env, `/api/${name}`, { method: 'POST', body: '{}' }, { allowFallback: false, slowOperationMs }))
        .rejects.toThrow('took too long').finally(() => { settled.push(name); });
    const both = Promise.all([post('usual'), post('checked', 55_000)]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(settled).toEqual(['usual']);
    await vi.advanceTimersByTimeAsync(24_999);
    expect(settled).toEqual(['usual']);
    await vi.advanceTimersByTimeAsync(1);
    await both;
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('still recovers a stalled primary using the remaining operation budget', async () => {
    vi.useFakeTimers();
    const stalled = stalledFetch();
    const fetch = vi.fn()
      .mockImplementationOnce(stalled)
      .mockResolvedValueOnce(Response.json({ data: { workspace: { id: 'authorized-workspace' } } }));
    vi.stubGlobal('fetch', fetch);
    const request = callOrgxApiJson(env, '/api/read', undefined, { timeoutMs: 10_000 });

    await vi.advanceTimersByTimeAsync(5_000);

    await expect((await request).json()).resolves.toMatchObject({ data: { workspace: { id: 'authorized-workspace' } } });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lets the primary return a partial chronicle after its six-second read budget', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json({ ok: true, chronicle: { dataGaps: ['Decision chronology unavailable'] } })), 6_000);
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(new DOMException('aborted', 'AbortError'));
      }, { once: true });
    }));
    vi.stubGlobal('fetch', fetch);
    const request = callOrgxApiJson(env, '/api/operator/chronicle?period=week', undefined, { timeoutMs: 10_000 });

    await vi.advanceTimersByTimeAsync(6_000);

    await expect((await request).json()).resolves.toMatchObject({ chronicle: { dataGaps: ['Decision chronology unavailable'] } });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps chronicle fallback within the shared budget when the primary stalls', async () => {
    vi.useFakeTimers();
    const fetch = stalledFetch();
    vi.stubGlobal('fetch', fetch);
    const rejected = expect(callOrgxApiJson(env, '/api/operator/chronicle', undefined, { timeoutMs: 10_000 }))
      .rejects.toThrow('took too long');

    await vi.advanceTimersByTimeAsync(7_999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(2_000);

    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('includes stalled body delivery on both origins in the operation budget', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const fetch = vi.fn(async () => new Response(new ReadableStream({ cancel }), {
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetch);
    const rejected = expect(callOrgxApiJson(env, '/api/read', undefined, { timeoutMs: 10_000 }))
      .rejects.toThrow('took too long');

    await vi.advanceTimersByTimeAsync(10_000);

    await rejected;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never extends a shorter configured budget', async () => {
    vi.useFakeTimers();
    const fetch = stalledFetch();
    vi.stubGlobal('fetch', fetch);
    const rejected = expect(callOrgxApiJson({ ...env, ORGX_API_TIMEOUT_MS: '100' }, '/api/read', undefined, { timeoutMs: 10_000 }))
      .rejects.toThrow('took too long');

    await vi.advanceTimersByTimeAsync(100);

    await rejected;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels the active origin without starting fallback when the caller leaves', async () => {
    vi.useFakeTimers();
    const fetch = stalledFetch();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const rejected = expect(callOrgxApiJson(env, '/api/read', { signal: controller.signal }, { timeoutMs: 10_000 }))
      .rejects.toThrow('cancelled');
    await vi.advanceTimersByTimeAsync(1);

    controller.abort();

    await rejected;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('recovers even when the primary ignores abort and discards late data', async () => {
    vi.useFakeTimers();
    let late!: (r: Response) => void;
    const cancel = vi.fn();
    const fetch = vi.fn().mockImplementationOnce(() => new Promise<Response>(resolve => { late = resolve; }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const result = callOrgxApiJson(env, '/api/read', undefined, { timeoutMs: 10_000 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect((await result).json()).resolves.toEqual({ ok: true });
    late(new Response(new ReadableStream({ cancel })));
    await vi.advanceTimersByTimeAsync(0);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds a hung write without replaying it', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetch);
    const result = expect(callOrgxApiJson(env, '/api/write', { method: 'POST' }, { timeoutMs: 800 }))
      .rejects.toThrow('took too long');
    await vi.advanceTimersByTimeAsync(800);
    await result;
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
