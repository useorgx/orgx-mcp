import { describe, expect, it } from 'vitest';
import { getOpenAiOutputSchema } from '../src/openaiOutputSchemas';

import {
  buildBroadSearchPagination,
  memorySearchCoverage,
  buildOrgxSearchNextCall,
  filterEntitySearchRecords,
  normalizeEntitySearchPage,
  searchProjectionFields,
  withAbsoluteRecordUrls,
} from '../src/orgxSearch';

describe('memory search record urls', () => {
  it('makes app paths absolute and leaves the rest alone', () => {
    expect(withAbsoluteRecordUrls([
      { id: 'a', url: '/runs/run-1' },
      { id: 'b', url: '/work-ledger/receipts/r%201' },
      { id: 'c' },
      { id: 'd', url: '//evil.test/x' },
      { id: 'e', url: 'https://github.com/acme/app/pull/1' },
    ])).toEqual([
      { id: 'a', url: 'https://useorgx.com/runs/run-1' },
      { id: 'b', url: 'https://useorgx.com/work-ledger/receipts/r%201' },
      { id: 'c' },
      { id: 'd', url: '//evil.test/x' },
      { id: 'e', url: 'https://github.com/acme/app/pull/1' },
    ]);
  });
});

describe('orgx search pagination', () => {
  it('preserves display and lifecycle filters in compact projections', () => {
    expect(searchProjectionFields(['id', 'summary'])).toEqual(['id', 'title', 'name', 'status', 'risk_level', 'summary']);
    expect(searchProjectionFields(null)).not.toContain('content');
    expect(filterEntitySearchRecords([{ risk_level: 'at_risk' }], 'at_risk').records).toHaveLength(1);
  });
  it('rejects malformed collection responses instead of manufacturing zero results', () => {
    expect(() => normalizeEntitySearchPage({ pagination: { total: 0 } }, {})).toThrow('incomplete search response');
  });
  it('preserves API cursor pagination in the exact canonical next call', () => {
    const page = normalizeEntitySearchPage(
      {
        data: [{ id: 't-1' }, { id: 't-2' }],
        pagination: {
          total: 5,
          limit: 2,
          offset: 0,
          has_more: true,
          next_cursor: 'cursor-2',
        },
      },
      { limit: 2, offset: 0 }
    );

    expect(page.pagination).toMatchObject({
      total: 5,
      limit: 2,
      has_more: true,
      next_cursor: 'cursor-2',
    });
    expect(
      buildOrgxSearchNextCall(
        { type: 'task', status: 'active', limit: 2, offset: 0 },
        page.pagination
      )
    ).toEqual({
      tool: 'orgx_search',
      args: { type: 'task', status: 'active', limit: 2, cursor: 'cursor-2' },
    });
  });

  it('infers offset continuation only when the API reports a larger total', () => {
    const page = normalizeEntitySearchPage(
      { data: [{ id: 'i-1' }, { id: 'i-2' }], pagination: { total: 5 } },
      { limit: 2, offset: 0 }
    );
    expect(page.pagination).toMatchObject({
      has_more: true,
      next_offset: 2,
      next_cursor: null,
    });
  });

  it('labels mixed relevance results as bounded and non-exhaustive', () => {
    expect(buildBroadSearchPagination(20, 7)).toEqual({
      mode: 'relevance_window',
      total: null,
      limit: 20,
      offset: 0,
      returned: 7,
      has_more: false,
      next_offset: null,
      next_cursor: null,
      previous_cursor: null,
      exhaustive: false,
    });
  });

  it('stops an empty page even when upstream leaves has_more=true', () => {
    const page = normalizeEntitySearchPage(
      {
        data: [],
        pagination: { limit: 50, offset: 1000, has_more: true },
      },
      { limit: 50, offset: 1000 }
    );

    expect(page.pagination).toMatchObject({
      has_more: false,
      next_offset: null,
      next_cursor: null,
    });
  });

  it('retains lifecycle risk and canonical decision aliases', () => {
    const risk = { id: 'milestone', status: 'at_risk' };
    expect(filterEntitySearchRecords([risk], 'at_risk').records).toEqual([risk]);
    const decision = { id: 'decision', status: 'declined' };
    expect(filterEntitySearchRecords([decision], 'rejected', 'decision').records).toEqual([decision]);
    expect(filterEntitySearchRecords([{ status: 'approved' }], 'Accepted', 'decision').records).toHaveLength(1);
  });
  it('enforces the at-risk alias and exact lifecycle status filters', () => {
    const records = [
      { id: 'risk', status: 'blocked', risk_level: 'at_risk' },
      { id: 'healthy', status: 'active', risk_level: 'on_track' },
      { id: 'unknown', status: 'draft', risk_level: 'unknown' },
    ];

    expect(filterEntitySearchRecords(records, 'at_risk')).toEqual({
      records: [{ id: 'risk', status: 'blocked', risk_level: 'at_risk' }],
      dropped: 2,
    });
    expect(filterEntitySearchRecords(records, 'active')).toEqual({
      records: [{ id: 'healthy', status: 'active', risk_level: 'on_track' }],
      dropped: 2,
    });
    expect(filterEntitySearchRecords(records, null)).toEqual({
      records,
      dropped: 0,
    });
  });
});


describe('memory search coverage', () => {
  it('declares incomplete search fields in the strict published tool contract', () => {
    const payload = { _v2_tool: 'orgx_search', type: 'all', search_mode: 'mixed_relevance', query: 'proof', count: 0, results: [], pagination: buildBroadSearchPagination(5, 0), next_call: null,
      ...memorySearchCoverage({ complete: false, results: [], retrieval: { status: 'partial', unavailable_sources: ['keyword'] } }) };
    expect(getOpenAiOutputSchema('orgx_search')?.safeParse(payload).success).toBe(true);
  });

  it('retains an incomplete empty search instead of establishing no matches', () => {
    expect(memorySearchCoverage({ complete: false, results: [], retrieval: { status: 'partial', unavailable_sources: ['keyword'] } }))
      .toMatchObject({ complete: false, degraded: true, retrieval: { status: 'partial', unavailable_sources: ['keyword'] } });
  });
  it('retains coverage from populated result metadata', () => {
    expect(memorySearchCoverage({ results: [{ metadata: { retrieval: { status: 'partial', unavailable_sources: ['vector'] } } }] }))
      .toMatchObject({ complete: false, retrieval: { unavailable_sources: ['vector'] } });
    expect(memorySearchCoverage({ results: [] })).toEqual({});
  });
});
