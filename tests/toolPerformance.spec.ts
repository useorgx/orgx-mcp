import { describe, expect, it } from 'vitest';
import { readOriginTrace, readToolPerformance } from '../src/toolPerformance';

describe('tool performance response projection', () => {
  it('accepts only finite, nonnegative numeric measurements', () => {
    expect(readToolPerformance([{ result: { _meta: { 'orgx/performance': {
      tool_execution_ms: 1200, api_calls: 2, api_attempts: 3,
      api_fallbacks: 1, api_headers_ms: 900, api_body_ms: 20,
      origin_total_ms: 700, origin_total_count: 2, origin_identity_ms: 22,
      api_failures: -1, api_timeouts: 'secret', raw_url: 'private',
    } } } }])).toEqual({
      tool_execution_ms: 1200, api_calls: 2, api_attempts: 3,
      api_fallbacks: 1, api_headers_ms: 900, api_body_ms: 20,
      origin_total_ms: 700, origin_total_count: 2, origin_identity_ms: 22,
    });
    expect(readToolPerformance([null])).toEqual({});
    expect(readToolPerformance([{ _meta: { 'orgx/performance': {
      api_body_ms: Infinity, api_calls: NaN,
    } } }])).toEqual({});
  });

  it('never attributes several response records to a single tool', () => {
    const record = { result: { _meta: { 'orgx/performance': { api_calls: 1 } } } };
    expect(readToolPerformance([record, record])).toEqual({});
  });
});

it('correlates only single-result canonical upstream traces', () => {
  const record = (trace_id: unknown) => ({result:{_meta:{'orgx/diagnostics':{trace_id}}}});
  const trace = 'a'.repeat(32);
  expect(readOriginTrace([record(trace)])).toBe(trace);
  for (const value of ['0'.repeat(32), 'private', null, {}, trace+'a']) {
    expect(readOriginTrace([record(value)])).toBeUndefined();
  }
  expect(readOriginTrace([record(trace), record(trace)])).toBeUndefined();
});
