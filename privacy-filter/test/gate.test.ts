import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_BODY, refuse } from '../src/gate.ts';

const ask = (init: RequestInit = {}, path = '/v1/find') =>
  new Request(`https://privacy-filter.example${path}`, { method: 'POST', body: '{}', ...init });
const status = async (request: Request, token?: string) => (await refuse(request, token))?.status ?? 200;

test('only a caller with the token gets through', async () => {
  assert.equal(await status(ask({ headers: { authorization: 'Bearer right' } }), 'right'), 200);
  assert.equal(await status(ask({ headers: { authorization: 'Bearer wrong' } }), 'right'), 401);
  assert.equal(await status(ask(), 'right'), 401);
});

test('without a configured token nobody gets through', async () => {
  assert.equal(await status(ask({ headers: { authorization: 'Bearer undefined' } })), 503);
  assert.equal(await status(ask({ headers: { authorization: 'Bearer ' } }), ''), 503);
});

test('other paths and oversized requests are refused', async () => {
  const headers = { authorization: 'Bearer right' };
  assert.equal(await status(ask({ headers }, '/health'), 'right'), 404);
  assert.equal(await status(ask({ headers: { ...headers, 'content-length': String(MAX_BODY + 1) } }), 'right'), 413);
});
