import { describe, expect, it } from 'vitest';

import { redirectPlainHttp } from '../src/httpsOnly';

const edge = { 'cf-ray': '9b2f0c1d2e3f4a5b-IAD' };

describe('plain http at the edge', () => {
  it('sends the caller to the same address over https, keeping the method', () => {
    const response = redirectPlainHttp(new Request('http://mcp.useorgx.com/mcp?a=1', { method: 'POST', headers: edge }));
    expect(response?.status).toBe(308);
    expect(response?.headers.get('location')).toBe('https://mcp.useorgx.com/mcp?a=1');
  });

  it('leaves https and local development alone', () => {
    expect(redirectPlainHttp(new Request('https://mcp.useorgx.com/mcp', { headers: edge }))).toBeNull();
    expect(redirectPlainHttp(new Request('http://mcp.useorgx.com/mcp'))).toBeNull();
  });
});
