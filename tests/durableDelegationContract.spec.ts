import { describe, expect, it } from 'vitest';

import {
  DURABLE_DELEGATION_CONTRACT,
  QUEUED_DELEGATION_CONTRACT,
  queuedStartFields,
  validateDurableDelegationResponse,
} from '../src/durableDelegationContract';

const claimedData = {
  delegation_contract: DURABLE_DELEGATION_CONTRACT,
  task_id: 'task-123',
  run_id: 'run-456',
  job_id: 'job-789',
  dispatch_receipt: {
    dispatch: 'inline_claimed',
    jobStatus: 'running',
    acceptedAt: '2026-08-29T00:00:00.000Z',
  },
};

describe('queued starts', () => {
  const queuedData = {
    ...claimedData,
    delegation_contract: QUEUED_DELEGATION_CONTRACT,
    dispatch_receipt: { dispatch: 'cloud_enqueued', jobStatus: 'queued', eventIds: ['run_abc'] },
  };

  it('accepts a queued job only under its own contract', () => {
    expect(validateDurableDelegationResponse({ data: queuedData })).toMatchObject({ ok: true, jobId: 'job-789', dispatchReceipt: { jobStatus: 'queued' } });
    expect(validateDurableDelegationResponse({ data: { ...queuedData, delegation_contract: DURABLE_DELEGATION_CONTRACT } })).toMatchObject({ ok: false });
    expect(validateDurableDelegationResponse({ data: { ...claimedData, delegation_contract: QUEUED_DELEGATION_CONTRACT } })).toMatchObject({ ok: false });
  });

  it('refuses a queued answer without the handle the queue gave', () => {
    expect(validateDurableDelegationResponse({ data: { ...queuedData, dispatch_receipt: { dispatch: 'cloud_enqueued', jobStatus: 'queued' } } }))
      .toEqual({ ok: false, message: expect.stringContaining('queue did not accept') });
  });

  it('asks for a queued answer only for calls that start an agent', () => {
    expect(queuedStartFields('spawn_agent_task', {})).toEqual({ accepts_queued_delegation: true });
    expect(queuedStartFields('handoff_task', { task_id: 't' })).toEqual({ accepts_queued_delegation: true });
    expect(queuedStartFields('handoff_task', { spawn: false })).toEqual({});
    expect(queuedStartFields('check_spawn_guard', {})).toEqual({});
  });
});

describe('validateDurableDelegationResponse', () => {
  it('accepts distinct durable IDs with a claimed job receipt', () => {
    expect(
      validateDurableDelegationResponse({ ok: true, data: claimedData })
    ).toMatchObject({
      ok: true,
      taskId: 'task-123',
      runId: 'run-456',
      jobId: 'job-789',
      dispatchReceipt: {
        dispatch: 'inline_claimed',
        jobStatus: 'running',
      },
    });
  });

  it('accepts a durable cloud claim', () => {
    expect(
      validateDurableDelegationResponse({
        data: {
          ...claimedData,
          dispatch_receipt: {
            dispatch: 'cloud_claimed',
            jobStatus: 'running',
            publishId: 'inngest-event-1',
          },
        },
      })
    ).toMatchObject({
      ok: true,
      taskId: 'task-123',
      runId: 'run-456',
      jobId: 'job-789',
      dispatchReceipt: {
        dispatch: 'cloud_claimed',
        jobStatus: 'running',
      },
    });
  });

  it('accepts a claimed managed orchestrator session', () => {
    expect(
      validateDurableDelegationResponse({
        data: {
          ...claimedData,
          dispatch_receipt: {
            dispatch: 'session_orchestrator',
            jobStatus: 'running',
            publishId: 'session-1',
          },
        },
      })
    ).toMatchObject({
      ok: true,
      taskId: 'task-123',
      runId: 'run-456',
      jobId: 'job-789',
      dispatchReceipt: {
        dispatch: 'session_orchestrator',
        jobStatus: 'running',
      },
    });
  });

  it('rejects stale and synthetic contracts', () => {
    expect(
      validateDurableDelegationResponse({
        data: { ...claimedData, delegation_contract: 'durable_delegation_v1' },
      }).ok
    ).toBe(false);
    expect(
      validateDurableDelegationResponse({
        data: { ...claimedData, task_id: 'api-parent' },
      }).ok
    ).toBe(false);
  });

  it('accepts a claimed run spawned without a task', () => {
    expect(
      validateDurableDelegationResponse({ data: { ...claimedData, task_id: undefined } })
    ).toMatchObject({ ok: true, taskId: null });
  });

  it('rejects a task id that is the run id or synthetic', () => {
    expect(validateDurableDelegationResponse({ data: { ...claimedData, task_id: claimedData.run_id } }).ok).toBe(false);
    expect(validateDurableDelegationResponse({ data: { ...claimedData, run_id: undefined } }).ok).toBe(false);
  });

  it('rejects missing job evidence', () => {
    expect(
      validateDurableDelegationResponse({
        data: { ...claimedData, job_id: undefined },
      }).ok
    ).toBe(false);
    expect(
      validateDurableDelegationResponse({
        data: { ...claimedData, dispatch_receipt: undefined },
      }).ok
    ).toBe(false);
  });

  it('rejects queued or rejected dispatches', () => {
    expect(
      validateDurableDelegationResponse({
        data: {
          ...claimedData,
          dispatch_receipt: {
            dispatch: 'cloud_claimed',
            jobStatus: 'queued',
          },
        },
      }).ok
    ).toBe(false);
    expect(
      validateDurableDelegationResponse({
        data: {
          ...claimedData,
          dispatch_receipt: {
            dispatch: 'dispatch_rejected',
            jobStatus: 'queued',
          },
        },
      }).ok
    ).toBe(false);
    expect(
      validateDurableDelegationResponse({
        data: {
          ...claimedData,
          dispatch_receipt: {
            dispatch: 'session_orchestrator',
            jobStatus: 'queued',
          },
        },
      }).ok
    ).toBe(false);
  });
});


describe('assignment without paid dispatch', () => {
  it('accepts a matching reassignment without inventing a run', () => {
    expect(validateDurableDelegationResponse({ data: { task_id: 'task-1', agent_id: 'sales-agent' } }, { taskId: 'task-1' })).toMatchObject({ ok: true, reassigned: true });
  });
  it('rejects mismatched assignment and still requires a receipt for ordinary dispatch', () => {
    const payload = { data: { task_id: 'task-1', agent_id: 'sales-agent' } };
    expect(validateDurableDelegationResponse(payload, { taskId: 'task-2' }).ok).toBe(false);
    expect(validateDurableDelegationResponse(payload).ok).toBe(false);
  });
});
