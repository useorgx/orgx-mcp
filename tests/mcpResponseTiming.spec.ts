import { describe, expect, it } from 'vitest';
import { McpResponseTiming } from '../src/mcpResponseTiming';

const encode = (text: string) => new TextEncoder().encode(text);

describe('bounded MCP response timing', () => {
  it('timestamps matching complete frames by typed id across UTF-8 and CRLF splits', () => {
    const reader = new McpResponseTiming();
    reader.append(encode(': ping\n\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n'), 3);
    const frame = encode('data: {"jsonrpc":"2.0","id":"1","result":{"text":"🌊"}}\r\n\r');
    const start = frame.indexOf(240);
    reader.append(frame.slice(0, start + 2), 6);
    reader.append(frame.slice(start + 2), 8);
    reader.append(encode('\n'), 13);
    reader.append(encode('data: {"jsonrpc":"2.0","id":1,"error":{"code":-1}}\n\n'), 21);
    reader.append(encode('data: {"jsonrpc":"2.0","id":1,"result":{}}\n\n'), 35);
    // A later timeout cannot erase an already complete frame.
    const { firstResults, logicalResponseRecords } = reader.finish(false);
    expect([...firstResults]).toEqual([['1', 13], [1, 21]]);
    expect(logicalResponseRecords[1]).toMatchObject({ result: { text: '🌊' } });
  });

  it('requires an intact JSON batch and ignores trailing whitespace', () => {
    for (const complete of [true, false]) {
      const reader = new McpResponseTiming();
      reader.append(encode('[{"jsonrpc":"2.0","id":1,"result":{}},'), 1);
      reader.append(encode('{"jsonrpc":"2.0","id":"1","result":{}}]'), 9);
      reader.append(encode('\n'), 16);
      expect([...reader.finish(complete).firstResults]).toEqual(complete ? [[1, 9], ['1', 9]] : []);
    }
  });

  it('ignores notifications, malformed envelopes, keepalives and unfinished events', () => {
    const reader = new McpResponseTiming();
    for (const value of [
      'keepalive', '[DONE]', '{"id":5,"result":{}}',
      '{"jsonrpc":"2.0","id":1,"method":"ping","result":{}}',
      '{"jsonrpc":"2.0","id":3,"result":{},"error":{}}',
      '{"jsonrpc":"2.0","id":4,"first_result_ms":6}',
    ]) reader.append(encode('data: ' + value + '\n\n'), 4);
    reader.append(encode('data: {"jsonrpc":"2.0","id":1,"result":{}}'), 5);
    expect(reader.finish(false).firstResults.size).toBe(0);
  });
});
