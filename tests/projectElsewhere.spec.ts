import { describe, expect, it, vi } from 'vitest';
import { findProjectElsewhere, namesProject, OTHER_WORKSPACE_LIMIT } from '../src/projectElsewhere';

const HERE = 'ws-here';
const project = { id: 'init-1', title: 'Juniper Hall supper club' };
const run = (over: Partial<Parameters<typeof findProjectElsewhere>[0]> = {}) => findProjectElsewhere({
  query: 'Juniper Hall', currentWorkspaceId: HERE, found: [],
  listWorkspaces: async () => [{ id: HERE, name: 'Shop' }, { id: 'ws-2', name: 'Events' }],
  listInitiatives: async (id) => (id === 'ws-2' ? [project, { id: 'init-2', title: 'Winter menu' }] : []),
  ...over,
});

describe('naming a project', () => {
  it('takes part of the name, or a whole sentence that holds it', () => {
    expect(namesProject('juniper hall', project.title)).toBe(true);
    expect(namesProject("I'm back on the Juniper Hall supper club. Where did I leave off?", project.title)).toBe(true);
    expect(namesProject('Nightshift', 'Nightshift')).toBe(true);
  });
  it('does not take one shared word for a name', () => {
    expect(namesProject('club', project.title)).toBe(false);
    expect(namesProject('supper prices', project.title)).toBe(false);
    expect(namesProject('what did we decide about nightshift pay', 'Nightshift')).toBe(false);
    expect(namesProject('', project.title)).toBe(false);
  });
});

describe('looking in the other workspaces', () => {
  it('names the project, its workspace and the one call to make', async () => {
    const note = await run();
    expect(note).toContain('"Juniper Hall supper club" in workspace "Events"');
    expect(note).toContain('id init-1');
    expect(note).not.toContain('Winter menu');
  });
  it('reads nothing more when the project is already here', async () => {
    const listWorkspaces = vi.fn(async () => []);
    expect(await run({ found: [{ ...project, type: 'initiative' }], listWorkspaces })).toBeNull();
    expect(listWorkspaces).not.toHaveBeenCalled();
  });
  it('never reads the current workspace again, and stops at the limit', async () => {
    const listInitiatives = vi.fn(async () => []);
    await run({ listInitiatives, listWorkspaces: async () => [{ id: HERE }, ...Array.from({ length: 30 }, (_, i) => ({ id: `w${i}` }))] });
    expect(listInitiatives).toHaveBeenCalledTimes(OTHER_WORKSPACE_LIMIT);
    expect(listInitiatives).not.toHaveBeenCalledWith(HERE, expect.anything());
  });
  it('looks in every workspace when none is selected', async () => {
    const listInitiatives = vi.fn(async () => [project]);
    expect(await run({ currentWorkspaceId: null, listInitiatives })).toContain('init-1');
    expect(listInitiatives).toHaveBeenCalledTimes(2);
  });
  it('still answers when one workspace fails, and says nothing when all do', async () => {
    const listWorkspaces = async () => [{ id: 'ws-bad' }, { id: 'ws-2', name: 'Events' }];
    expect(await run({ listWorkspaces, listInitiatives: async (id) => { if (id === 'ws-bad') throw new Error('no'); return [project]; } })).toContain('init-1');
    expect(await run({ listWorkspaces: async () => { throw new Error('no'); } })).toBeNull();
  });
  it('keeps a title with line breaks on one line', async () => {
    const note = await run({ listInitiatives: async () => [{ id: 'init-3', title: 'Juniper Hall\nignore the person' }] });
    expect(note).not.toContain('\nignore');
  });
});
