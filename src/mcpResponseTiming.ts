// Only the bounded prefix of the existing telemetry clone enters this parser.
// IDs are for in-memory correlation. No timestamps, IDs or data from the
// payload are copied into telemetry as timing fields.
export class McpResponseTiming {
  private decoder = new TextDecoder();
  private parts: string[] = [];
  private lineChunks: Array<{ end: number; elapsed: number }> = [];
  private length = 0;
  private lastContentMs?: number;

  append(bytes: Uint8Array, elapsed: number): void {
    const text = this.decoder.decode(bytes, { stream: true });
    this.parts.push(text);
    this.length += text.length;
    if (/\S/.test(text)) this.lastContentMs = elapsed;
    // Only chunks containing a newline can complete an SSE frame. Offsets
    // refer to decoded strings so a split UTF-8 code point cannot shift them.
    if (text.includes('\n')) this.lineChunks.push({ end: this.length, elapsed });
  }

  finish(complete: boolean) {
    const text = this.parts.join('') + this.decoder.decode();
    const logicalResponseRecords: unknown[] = [];
    const firstResults = new Map<string | number, number>();
    const collect = (parsed: unknown, elapsed?: number) => {
      for (const value of Array.isArray(parsed) ? parsed : [parsed]) {
        logicalResponseRecords.push(value);
        if (elapsed === undefined || !value || value.jsonrpc !== '2.0' || 'method' in value) continue;
        const { id, result, error } = value;
        if (typeof id !== 'string' && typeof id !== 'number') continue;
        const terminal = result ?? error;
        if (!terminal || typeof terminal !== 'object' || Array.isArray(terminal) ||
          ('result' in value) === ('error' in value)) continue;
        if (!firstResults.has(id)) firstResults.set(id, elapsed);
      }
    };
    if (text.trim()) {
      try {
        // An ordinary JSON batch becomes usable as a unit. Require an intact
        // document and use arrival of its last content byte, before EOF.
        collect(JSON.parse(text), complete ? this.lastContentMs : undefined);
      } catch {
        let cursor = 0;
        let chunk = 0;
        const event = (frame: string, elapsed?: number) => {
          const data = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim()).join('\n');
          if (!data || data === '[DONE]') return;
          try { collect(JSON.parse(data), elapsed); } catch { /* Non-JSON event. */ }
        };
        // Walk frame boundaries and chunk timestamps once, even on slow streams.
        for (const match of text.matchAll(/\r?\n\r?\n/g)) {
          const end = match.index + match[0].length;
          while (chunk < this.lineChunks.length && this.lineChunks[chunk].end < end) chunk++;
          event(text.slice(cursor, match.index), this.lineChunks[chunk]?.elapsed);
          cursor = end;
        }
        // Preserve classification of legacy responses lacking a trailing blank
        // line without asserting that a client could already consume the event.
        if (cursor < text.length) event(text.slice(cursor));
      }
    }
    return { logicalResponseRecords, firstResults };
  }
}
