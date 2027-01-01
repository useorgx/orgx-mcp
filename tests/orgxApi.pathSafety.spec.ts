import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

import { callOrgxApiJson } from '../src/orgxApi';

const env = { ORGX_API_URL: 'https://primary.example.test', ORGX_SERVICE_KEY: 'oxk-test-service-key' };

describe('the shared key only goes where the tool says', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['climbs out of the route', '/api/entities/task/../../internal/lifecycle?x=/delete'],
    ['climbs with encoded dots', '/api/entities/task/%2e%2e/%2E%2E/internal/lifecycle'],
    ['climbs with an encoded slash', '/api/initiatives/..%2f..%2finternal'],
    ['climbs with a backslash', '/api/initiatives/..\\..\\internal'],
    ['hides a tab in the dots', '/api/initiatives/.\t./internal'],
    ['names another host', '//elsewhere.example.test/api/health'],
    ['names a full address', 'https://elsewhere.example.test/api/health'],
    ['cuts the path short', '/api/entities/task/x#/delete'],
    ['has a broken escape', '/api/entities/task/%zz'],
  ])('refuses a path that %s', async (_name, path) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(callOrgxApiJson(env, path)).rejects.toMatchObject({ statusCode: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    '/api/entities/task/9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d/complete',
    '/api/entities?q=..%2Fnotes&type=task',
    `/api/entities/task/${encodeURIComponent('a name? 50%')}/actions`,
  ])('still sends %s', async (path) => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    await callOrgxApiJson(env, path);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('encodes every value a tool puts into an API path', () => {
    // A bare `/${value}` segment lets an id add its own `/` or `?`.
    const source = ['src/index.ts', 'src/completeWithProof.ts', 'src/workLeases.ts', 'src/scaffoldFollowups.ts']
      .flatMap((file) => readFileSync(file, 'utf8').split('\n'));
    const paths = source.filter((line) => /`\/api\//.test(line));
    expect(paths.length).toBeGreaterThan(20);
    const bare = paths.filter((line) => /\/\$\{(?!encodeURIComponent\(|encoded|verb\})/.test(line));
    expect(bare).toEqual([]);
  });
});
