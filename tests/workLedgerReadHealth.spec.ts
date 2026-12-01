// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountWidget } from './fixtures/live';

const workspace = '00000000-0000-4000-8000-000000000001';
const chronicle = {
  workspaceId:workspace, workspaceName:'Synthetic workspace',period:'week',generatedAt:new Date().toISOString(),
  headline:'Returned work records',metrics:{},continuity:{clients:[],events:[]},dataGaps:[] as string[],
};
const footer = () => document.querySelector('ox-footer');

describe('Work Ledger source read health', () => {
  afterEach(() => { document.documentElement.innerHTML='<head></head><body></body>'; });

  it('labels missing sources without a green freshness claim, then retries the exact workspace and recovers', async () => {
    const callTool=vi.fn().mockResolvedValue({structuredContent:{chronicle}});
    mountWidget('work-ledger',{payload:{chronicle:{...chronicle,dataGaps:["Couldn't read recent decisions.",'Session usage unavailable']}},callTool});
    await vi.waitFor(()=>expect(footer()?.getAttribute('heading')).toBe('Partial report'));
    expect(footer()?.getAttribute('state')).toBe('stale');
    expect(footer()?.getAttribute('detail')).toBe('2 sources unavailable');
    expect(document.body.textContent).toContain('Showing returned records');
    expect(callTool).not.toHaveBeenCalled();
    footer()!.dispatchEvent(new CustomEvent('ox-action',{bubbles:true}));
    await vi.waitFor(()=>expect(callTool).toHaveBeenCalledWith('orgx_get_operator_brief',{period:'week',workspace_id:workspace}));
    await vi.waitFor(()=>expect(footer()?.getAttribute('state')).toBe('fresh'));
    expect(document.body.textContent).not.toContain('Some sources did not load');
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('keeps a known row cap distinct from a failed source', async () => {
    mountWidget('work-ledger',{payload:{chronicle:{...chronicle,dataGaps:['Coverage: OrgX tasks preview contains at most 200 rows.']}}});
    await vi.waitFor(()=>expect(footer()?.getAttribute('state')).toBe('fresh'));
    expect(document.body.textContent).not.toContain('Some sources did not load');
  });

  it('keeps returned proofs in the explorer without claiming nothing else needs attention', async () => {
    mountWidget('work-ledger',{payload:{chronicle:{...chronicle,dataGaps:["Couldn't read recent decisions."],continuity:{clients:[],events:Array.from({length:4},(_,i)=>({id:`fixture-${i}`,kind:'artifact',proofState:'verified',title:`Proof ${i}`,occurredAt:chronicle.generatedAt}))}}}});
    await vi.waitFor(()=>expect(document.querySelector('.wl-explore')).not.toBeNull());
    (document.querySelector('.wl-explore') as HTMLElement).click();
    expect(document.querySelector('.kx-h')?.textContent).toContain('4 of 4 verified.');
    expect(document.querySelector('.kx-h')?.textContent).toContain('Some sources unavailable.');
    expect(document.querySelector('.kx-h')?.textContent).not.toContain('Nothing needs attention');
    expect(footer()?.getAttribute('heading')).toBe('Partial report');
  });
});
