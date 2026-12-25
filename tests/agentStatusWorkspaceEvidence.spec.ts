import { describe, expect, it } from 'vitest';

import { artifactProofScope } from '../src/artifactProofScope';

describe('agent status workspace evidence scope', () => {
  it('retains workspace scope and deduplicates initiative aliases in first-seen order', () => {
    const scope = artifactProofScope({
      toolId: 'get_agent_status',
      args: { workspace_id: 'workspace', initiative_id: 'hint' },
      sessionWorkspaceId: 'previous',
      data: {
        initiative_id: 'current',
        agents: [
          { initiative_id: ' current ', activeTasks: [{ initiativeId: 'task-parent' }] },
          { workspace_initiative_id: 'legacy', tasks: [{ initiative_id: 'task-parent' }] },
          { initiativeId: 'legacy', items: [{ initiative_id: 'extra' }] },
        ],
      },
    });
    expect(scope).toEqual({
      workspaceId: 'workspace',
      initiativeIds: ['current', 'task-parent', 'legacy', 'extra'],
    });
  });

  it('never expands a session workspace using metadata or malformed agent rows', () => {
    const metadata = { initiative_id: 'foreign' };
    const scope = artifactProofScope({
      toolId: 'get_agent_status', args: {}, sessionWorkspaceId: 'workspace',
      data: { agents: [null, [], { metadata, tasks: [false, { metadata, initiative_id: ' ' }] }] },
    });
    expect(scope).toEqual({ workspaceId: 'workspace', initiativeIds: [] });
  });
});
