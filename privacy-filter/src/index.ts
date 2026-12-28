/**
 * Finds names in text for OrgX, before OrgX stores or shows it. The work runs
 * in a container that wakes for a request and stops a minute after the last
 * one. The container has no internet access and nothing here keeps the text.
 */
import { DurableObject } from 'cloudflare:workers';
import { refuse } from './gate.ts';

interface Env {
  FILTER: DurableObjectNamespace<PrivacyFilter>;
  PRIVACY_FILTER_TOKEN?: string;
}

const PORT = 8080;
const IDLE_MS = 60_000;
const WAKE_MS = 45_000;
// The models peak at 1.3 GiB. CPU is billed only while it is busy.
const SIZE = { vcpu: 2, memoryMib: 3072, diskMb: 6000 };

export class PrivacyFilter extends DurableObject<Env> {
  private waking: Promise<void> | undefined;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const container = ctx.container;
    if (container?.running) void ctx.blockConcurrencyWhile(() => container.setInactivityTimeout(IDLE_MS));
  }

  /** Starts the container if it is asleep and waits until both models are loaded. */
  private async wake(): Promise<void> {
    const container = this.ctx.container;
    if (!container) throw new Error('no container');
    const deadline = Date.now() + WAKE_MS;
    while (Date.now() < deadline) {
      if (!container.running) {
        container.start({ image: container.images.filter, instance: SIZE, enableInternet: false });
        await container.setInactivityTimeout(IDLE_MS);
      }
      try {
        const health = await container.getTcpPort(PORT).fetch('http://container/health', { signal: AbortSignal.timeout(2_000) });
        await health.body?.cancel();
        if (health.ok) return;
      } catch {
        // Not listening yet.
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('container did not wake in time');
  }

  async fetch(request: Request): Promise<Response> {
    const started = Date.now();
    try {
      this.waking ??= this.wake().finally(() => { this.waking = undefined; });
      await this.waking;
      const wakeMs = Date.now() - started;
      const answer = await this.ctx.container!.getTcpPort(PORT).fetch('http://container/v1/find', { method: 'POST', body: request.body });
      const body = await answer.text();
      // Times only. Never the text.
      console.log(JSON.stringify({ status: answer.status, wakeMs, totalMs: Date.now() - started }));
      return new Response(body, { status: answer.status, headers: { 'content-type': 'application/json' } });
    } catch (error) {
      console.error('privacy filter unavailable:', error instanceof Error ? error.name : 'error');
      return Response.json({ error: 'unavailable' }, { status: 503 });
    }
  }
}

export default {
  async fetch(request, env): Promise<Response> {
    return (await refuse(request, env.PRIVACY_FILTER_TOKEN)) ?? env.FILTER.getByName('filter').fetch(request);
  },
} satisfies ExportedHandler<Env>;
