/**
 * OrgX panel: the local preview gallery (?gallery=true&state=…).
 *
 * Fixture snapshots for every panel state, so the panel can be checked in a
 * browser without OrgX behind it. panel-app.js loads this file only when the
 * page asks for the gallery; it is never inlined into the MCP Apps resource
 * (keep it off MCP_APPS_SHARED_COMPONENT_PATHS and the build allowlists).
 *
 *   OrgXPanelGallery.boot(ctx) -> { run, work, history, focus, workspaces,
 *                                   receipts, receipt, behind, outputs, goals }
 *
 * ctx is the panel's own state and functions: ui, params, render, accept,
 * clock, and useShare(modelContext), which swaps in a share controller.
 */
(function attachPanelGallery(global) {
  'use strict';

  function boot(ctx) {
    var ui = ctx.ui;
    var params = ctx.params;
    var render = ctx.render;
    var accept = ctx.accept;
    var clock = ctx.clock;
    var NOW = Date.now();
    function isoAgo(ms) { return new Date(NOW - ms).toISOString(); }
    var H = 3600 * 1000;
    var D = 24 * H;
    var IDS = {
      ws: '0a1b2c3d-4e5f-4a6b-9c7d-8e9f0a1b2c3d',
      init: 'c9d8e7f6-a5b4-4c3d-9e2f-1a0b9c8d7e6f',
      d1: '3f1c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c',
      d2: '7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d',
      d3: 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e',
      art: 'e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b',
      billing: 'a7b6c5d4-e3f2-4a1b-8c9d-0e1f2a3b4c5d',
      activation: 'd4c3b2a1-f0e9-4d8c-9b7a-6f5e4d3c2b1a',
      docs: 'f9e8d7c6-b5a4-4f3e-8d2c-1b0a9f8e7d6c',
      g1: '11111111-2222-4333-8444-555555555555',
      g2: '66666666-7777-4888-8999-000000000000',
      d4: 'c0ffee00-1234-4567-89ab-cdef01234567',
    };
    // Where the fixture decisions sit, for the states that place them.
    var PLACED = {};
    PLACED[IDS.d1] = { initiative_id: IDS.init, task_id: 'w9' };
    PLACED[IDS.d2] = { initiative_id: IDS.billing, task_id: null };
    PLACED[IDS.d3] = { initiative_id: IDS.activation, task_id: 'w1' };
    function place(s) { s.queue.forEach(function p(item) { Object.assign(item, PLACED[item.id] || {}); }); if (s.focus && PLACED[s.focus.id]) s.focus.initiative_id = PLACED[s.focus.id].initiative_id; }
    function decisionUrl(id) { return window.OrgXLinks.decision(id); }
    var FIXTURE_QUEUE = [
      { id: IDS.d1, version: isoAgo(2 * D), title: 'Ship release 4.2 to production?', urgency: 'critical', waiting_since: isoAgo(2 * D), initiative_title: 'Release initiative', blocked: false, decide_in_orgx_reason: null, option_count: 0, kind: 'decision', widget_actions: null, asker: 'Eli - Engineering', url: decisionUrl(IDS.d1) },
      { id: IDS.d2, version: isoAgo(5 * H), title: 'Rotate billing API keys?', urgency: 'high', waiting_since: isoAgo(5 * H), initiative_title: 'Billing hardening', blocked: false, decide_in_orgx_reason: null, option_count: 0, kind: 'decision', widget_actions: null, asker: 'Orion - Operations', url: decisionUrl(IDS.d2) },
      { id: IDS.d3, version: isoAgo(26 * H), title: 'Publish the onboarding checklist v2?', urgency: 'medium', waiting_since: isoAgo(26 * H), initiative_title: 'Activation', blocked: false, decide_in_orgx_reason: null, option_count: 0, kind: 'decision', widget_actions: null, asker: 'Pace - Product', url: decisionUrl(IDS.d3) },
    ];
    var AGREE_ID = '5b1c9e2a-4f3d-4a8b-9e61-2c7d0a9f4b13';
    // Volume: a bar the size a real initiative reaches (five owners, ~30 checks).
    var VOLUME_CHECKS = (function volume() {
      var owners = [
        ['engineering-agent', 'Build the pricing page', ['Every PR is reviewed by a person:rule', 'The checkout e2e suite passes ten runs in a row:artifact_type:command', 'No regression in billing tests:artifact_type:command', 'Type checks pass:artifact_type:command', 'Old pricing URLs redirect:drafted:http', 'Prices render in the visitor’s currency:drafted:command', 'Lighthouse performance is 90 or higher:suggested:http', 'Plans match the billing catalog:learned:artifact:new', 'Feature flag guards the new page:learned:manual']],
        ['design-agent', 'Pricing page design', ['Every state has a mobile layout at 375px:artifact_type:artifact', 'Contrast passes WCAG AA:artifact_type:command', 'The plan table reads without horizontal scroll:learned:artifact', 'Empty and error states are designed:drafted:artifact']],
        ['marketing-agent', 'Launch post and email', ['Ends with one clear call to action:learned:manual', 'No claim without a source:artifact_type:artifact', 'Brand voice check passes:artifact_type:command', 'A person approves before it sends:rule', 'Subject line under 50 characters:suggested:artifact', 'The email links to the live page:drafted:http']],
        ['sales-agent', 'Trial follow-up', ['Every trial owner gets one follow-up:artifact_type:manual', 'No outbound email without approval:rule', 'Follow-up cites the new plan:drafted:artifact', 'Unsubscribed contacts are excluded:rule']],
        ['operations-agent', 'Rollout and monitoring', ['Rollback plan is written down:artifact_type:artifact', 'Error rate alert is set for checkout:learned:http:new', 'On-call knows the launch window:drafted:manual']],
      ];
      var out = [];
      owners.forEach(function each(o) {
        o[2].forEach(function c(spec) {
          var p = spec.split(':');
          out.push({ scope: 'workstream', scope_label: o[1], owner_agent: o[0], statement: p[0], source: p[1], verify: p[2] && p[2] !== 'new' ? p[2] : 'manual', new_since_last: p.indexOf('new') !== -1, source_label: p[1] === 'learned' ? 'your call on #32' + (out.length + 10) : null });
        });
      });
      out.push({ scope: 'initiative', statement: 'The launch stays inside the approved budget', source: 'rule', verify: 'manual' });
      return out;
    })();

    function galleryBar() {
      function c(owner, statement, source, verify, extra) {
        return Object.assign({ id: null, scope: owner ? 'workstream' : 'initiative', scope_id: null, statement: statement, verify: verify, required: source === 'rule', source: source,
          source_ref: null, source_label: null, owner_agent: owner, new_since_last: false }, extra || {});
      }
      return {
        id: 'exp-402', status: 'drafted', version: '3', initiative_id: null, decision_id: AGREE_ID, agreed_at: null, agreed_by: null, omitted_count: 0, origin: 'app',
        checks: [
          c('engineering-agent', 'Plans on the page match the billing catalog', 'learned', 'artifact', { new_since_last: true, source_label: 'your call on #3211' }),
          c('engineering-agent', 'Every PR is reviewed by a person', 'rule', 'manual'),
          c('engineering-agent', 'The checkout e2e suite passes ten runs in a row', 'artifact_type', 'command'),
          c('engineering-agent', 'Lighthouse performance is 90 or higher on the pricing page', 'suggested', 'http'),
          c('engineering-agent', 'No regression in the existing billing tests', 'drafted', 'command'),
          c('engineering-agent', 'The old pricing URLs redirect to the new page', 'drafted', 'http'),
          c('engineering-agent', 'Prices render in the visitor’s currency', 'drafted', 'command'),
          c('marketing-agent', 'Ends with one clear call to action', 'learned', 'manual', { source_label: 'your call on the launch post' }),
          c('marketing-agent', 'No claim without a source', 'artifact_type', 'artifact'),
          c(null, 'No outbound email goes out without approval', 'rule', 'manual'),
        ],
      };
    }
    function galleryFocus(item) {
      if (item && item.agreement) {
        var bar = galleryBar();
        if (params.get('state') === 'agree-volume') bar.checks = VOLUME_CHECKS.map(function fill(c) { return Object.assign({ id: null, scope_id: null, required: c.source === 'rule', source_ref: null, source_label: null, new_since_last: false }, c); });
        return {
          type: 'decision', id: item.id, kind: 'decision', version: item.version, question: 'Is this what done means for “Launch the new pricing page”?', urgency: 'high',
          waiting_since: item.waiting_since, initiative_title: item.initiative_title, recommendation: null, evidence: [], evidence_total: 0,
          consequence_if_approved: null, consequence_if_rejected: null, blocked: true, decide_in_orgx_reason: null, options: [], multiselect: false,
          widget_actions: null, asker: null, asker_kind: 'system', expectations: bar, url: item.url,
        };
      }
      var packets = {};
      packets[IDS.d1] = {
        question: 'Ship release 4.2 to production?',
        recommendation: { status: 'ready', action: 'Approve' },
        evidence: [
          { title: 'CI run 1182 · passed', source_url: window.OrgXLinks.artifact(IDS.art) },
          { title: 'Rollback plan · v3', source_url: null },
          { title: 'Load test · p95 212 ms', source_url: null },
          { title: 'Security review · no findings', source_url: null },
          { title: 'Changelog draft', source_url: null },
        ],
        evidence_total: 5,
        consequence_if_approved: 'The deploy job starts and release 4.2 reaches production within 15 minutes.',
      };
      packets[IDS.d2] = {
        question: 'Rotate billing API keys?',
        recommendation: { status: 'ready', action: 'Approve' },
        evidence: [{ title: 'Key age report · 212 days', source_url: null }],
        evidence_total: 1,
        consequence_if_approved: 'New keys are issued and the old ones stop working in 24 hours.',
      };
      packets[IDS.d3] = {
        question: 'Publish the onboarding checklist v2?',
        recommendation: { status: 'unverified', action: 'Approve with edits' },
        evidence: [],
        evidence_total: 0,
        consequence_if_approved: 'The checklist replaces v1 for new workspaces.',
      };
      var p = packets[item.id] || packets[IDS.d1];
      return {
        type: 'decision', id: item.id, version: item.version, question: p.question, urgency: item.urgency,
        waiting_since: item.waiting_since, initiative_title: item.initiative_title, recommendation: p.recommendation,
        evidence: p.evidence, evidence_total: p.evidence_total, consequence_if_approved: p.consequence_if_approved,
        consequence_if_rejected: null, blocked: item.blocked, decide_in_orgx_reason: item.decide_in_orgx_reason,
        options: [], multiselect: false, widget_actions: null, asker: item.asker || null, url: item.url,
      };
    }
    function baseSnapshot() {
      return {
        schema: 'orgx.panel.v1',
        generated_at: new Date(NOW - 4 * 60 * 1000).toISOString(),
        state: 'ok',
        workspace: { id: IDS.ws, name: 'Acme workspace' },
        attention: { pending: 3, oldest_at: FIXTURE_QUEUE[0].waiting_since, blocking: false },
        queue: FIXTURE_QUEUE.map(function copy(item) { return Object.assign({}, item); }),
        focus: galleryFocus(FIXTURE_QUEUE[0]),
        selection: { requested_id: null, status: 'default' },
        proof: {
          last_accepted: { artifact_id: IDS.art, title: 'Release checklist v3', accepted_at: isoAgo(2 * D), accepted_by: 'you', url: window.OrgXLinks.artifact(IDS.art) },
          completed_unaccepted: 2,
        },
        degraded: [],
      };
    }
    function calmSnapshot() {
      var s = baseSnapshot();
      s.attention = { pending: 0, oldest_at: null, blocking: false };
      s.queue = [];
      s.focus = null;
      return s;
    }
    function allTokens(s) {
      var t = {};
      s.queue.forEach(function add(item) { t[item.id] = 'gallery-token'; });
      return t;
    }
    function galleryActions(extra) {
      return Object.assign({ kind: 'decision', actions: ['approve', 'reject'], labels: { approve: 'Approve', reject: 'Send back' }, reject_requires_reason: true, answer: null, selection: null }, extra);
    }
    function runGallery() {
      var name = params.get('state') || 'needs-you';
      // Visual check of the live indicator; the gallery has no feed of its own.
      if (['live', 'reconnecting'].indexOf(params.get('live')) !== -1) ui.live = params.get('live');
      var s = baseSnapshot();
      var tokens = allTokens(s);
      var failed = false;
      switch (name) {
        case 'loading':
          render();
          return;
        case 'signed-out':
          ui.auth = { code: 'authentication_required' };
          render();
          return;
        case 'first-use':
          s = calmSnapshot();
          s.proof = { last_accepted: null, completed_unaccepted: 0 };
          tokens = {};
          break;
        case 'calm':
          s = calmSnapshot();
          s.proof.completed_unaccepted = 0;
          tokens = {};
          break;
        case 'merges': {
          // The production shape: several merge approvals that share one title
          // and differ only in the PR named in the question, whose command runs
          // straight into the approval wording, plus one blocking run approval.
          // Shaped like production: the whole question as the title, the
          // command on its own line, the floor as the asker.
          var mergeTitle = 'The OrgX floor stopped a merge action in a agent-cli session and is waiting for you.';
          var merges = [3236, 3237, 3238, 3239].map(function merge(pr, i) {
            var id = '5b1e0c3a-1d2f-4c3b-9a8e-0000000032' + String(30 + i);
            var question = mergeTitle + '\n\nAgent\'s reason: PR #' + pr + ' (https://github.com/hopeatina/orgx/pull/' + pr + ') adds accessible decision action tiles. All GitHub checks pass; please review and decide whether to merge.\n\nCommand:\ngh pr merge ' + pr + '\n\nApprove to let exactly this action run once in the next 24 hours. Decline and the agent is told to continue without it.';
            return {
              id: id, version: isoAgo((8 * 24 - i) * H), title: question.slice(0, 160), urgency: 'medium', waiting_since: isoAgo(8 * D), initiative_title: null,
              blocked: true, decide_in_orgx_reason: null, option_count: 0, kind: 'decision', asker: null, asker_kind: 'floor', session_label: 'agent-cli session', url: decisionUrl(id),
              widget_actions: { kind: 'decision', actions: ['approve', 'reject'], labels: { approve: 'Allow once', reject: 'Deny' }, reject_requires_reason: false, answer: null, selection: null },
              detail: question,
            };
          });
          s = baseSnapshot();
          s.queue = merges.concat([Object.assign({}, FIXTURE_QUEUE[1])]);
          s.attention = { pending: s.queue.length, oldest_at: isoAgo(8 * D), blocking: true };
          var first = merges[0];
          s.focus = Object.assign(galleryFocus(FIXTURE_QUEUE[0]), {
            id: first.id, version: first.version, urgency: 'medium', blocked: true, waiting_since: first.waiting_since, initiative_title: null, asker: null, url: first.url,
            question: first.detail, recommendation: { status: 'unavailable', action: null }, evidence: [], evidence_total: 0, consequence_if_approved: null,
            asker_kind: 'floor', session_label: 'agent-cli session', widget_actions: first.widget_actions,
            why: { authority: 'This gate blocks work until an authorized person answers.', policy: null, uncertainty: [], run_url: null, initiative_url: window.OrgXLinks.initiative('14985d6c-214c-4f9e-96ac-4f6b254e1770') },
          });
          tokens = allTokens(s);
          break;
        }
        case 'agree':
        case 'agree-volume':
        case 'agreed':
        case 'agree-sent-back': {
          var agreeRow = { id: AGREE_ID, version: isoAgo(20 * 60 * 1000), title: 'Agree on what done means for “Launch the new pricing page”', urgency: 'high', waiting_since: isoAgo(20 * 60 * 1000),
            initiative_title: 'Launch the new pricing page', blocked: true, decide_in_orgx_reason: null, option_count: 0, kind: 'decision', widget_actions: null, asker: null, asker_kind: 'system', agreement: true, url: decisionUrl(AGREE_ID) };
          s.queue = [agreeRow].concat(s.queue);
          s.attention = { pending: s.queue.length, oldest_at: s.queue[1].waiting_since, blocking: true };
          s.focus = galleryFocus(agreeRow);
          tokens = allTokens(s);
          if (name === 'agreed') ui.rulings[AGREE_ID] = { action: 'approve', phase: 'confirmed', title: s.focus.question, approveLabel: 'Agree · start work', rejectLabel: 'Send back', kind: 'decision', detail: 'agents start; every receipt is judged against this bar' };
          if (name === 'agree-sent-back') ui.rulings[AGREE_ID] = { action: 'reject', phase: 'rejected', title: s.focus.question, approveLabel: 'Agree · start work', rejectLabel: 'Send back', kind: 'decision', detail: 'OrgX redrafts it and asks again' };
          break;
        }
        case 'completed-not-accepted':
          s = calmSnapshot();
          s.proof = { last_accepted: null, completed_unaccepted: 2 };
          tokens = {};
          break;
        case 'blocking':
          s.attention.blocking = true;
          s.queue[0].blocked = true;
          s.focus.blocked = true;
          break;
        case 'decide-in-orgx':
          s.queue[0].decide_in_orgx_reason = 'critical';
          s.focus.decide_in_orgx_reason = 'critical';
          tokens = {};
          break;
        case 'long': {
          var longTitle = 'Approve moving the entire EU customer base to the new billing provider before the quarter closes, including the 41 enterprise accounts on custom contracts and the legacy invoicing exports that finance still depends on?';
          s.workspace.name = 'Acme Holdings International · Operations and Finance Shared Workspace';
          s.queue[0].title = longTitle.slice(0, 159) + '…';
          s.queue[0].initiative_title = 'European billing consolidation and provider migration program';
          s.focus = galleryFocus(s.queue[0]);
          s.focus.question = longTitle;
          s.focus.initiative_title = s.queue[0].initiative_title;
          s.focus.consequence_if_approved = 'Migration jobs start for all 1,284 EU accounts tonight; enterprise contracts move after finance signs off on the export mapping, and the old provider is retired at the end of next month.';
          s.focus.evidence[0].title = 'Reconciliation dry run across 1,284 accounts · 3 mismatches, all explained and…';
          s.queue[1].title = 'Rotate the billing API keys for every regional integration, including the partner sandbox keys that are still shared with the reseller';
          break;
        }
        case 'degraded':
          failed = true;
          break;
        case 'stale':
          ui.changedSince = clock(new Date(NOW - 12 * 60 * 1000));
          break;
        case 'permission-limited':
          s.selection = { requested_id: '9e8d7c6b-5a49-4382-9716-a5b4c3d2e1f0', status: 'unavailable' };
          s.focus = null;
          break;
        case 'approved':
          ui.rulings[IDS.d1] = { action: 'approve', phase: 'confirmed', title: s.focus.question, detail: 'the agent can continue' };
          break;
        case 'done':
          ui.session = [
            { id: IDS.d2, title: 'Rotate billing API keys?', action: 'approve', verb: 'Approved', phase: 'confirmed', detail: 'the agent can continue', at: clock(new Date(NOW - 6 * 60 * 1000)), url: decisionUrl(IDS.d2) },
            { id: IDS.d3, title: 'Publish the onboarding checklist v2?', action: 'reject', verb: 'Sent back', phase: 'recorded', detail: '', at: clock(new Date(NOW - 15 * 60 * 1000)), url: decisionUrl(IDS.d3) },
          ];
          ui.openReceipt = IDS.d2;
          ui.tab = 'done';
          break;
        case 'work':
          ui.tab = 'work';
          ui.work = galleryWork();
          ui.workPhase = 'ready';
          break;
        case 'options':
          s.queue[0].title = s.focus.question = 'When does release 4.2 go to production?';
          s.queue[0].option_count = 3;
          s.focus.recommendation = { status: 'ready', action: 'Tonight after the freeze' };
          s.focus.options = [
            { id: 'opt-tonight', label: 'Tonight, 22:00 UTC' },
            { id: 'opt-tomorrow', label: 'Tomorrow, 09:00 UTC' },
            { id: 'opt-monday', label: 'Monday, after the change review' },
          ];
          s.queue[1].option_count = 2;
          break;
        case 'multiselect':
          s.queue[0].title = s.focus.question = 'Which regions get release 4.2 first?';
          s.queue[0].option_count = 3;
          s.focus.recommendation = { status: 'ready', action: 'EU and US' };
          s.focus.multiselect = true;
          s.focus.options = [
            { id: 'eu', label: 'EU (Frankfurt)' },
            { id: 'us', label: 'US (Virginia)' },
            { id: 'apac', label: 'APAC (Singapore)' },
          ];
          ui.selections[IDS.d1] = ['eu', 'us'];
          break;
        case 'external-question':
        case 'validation-error':
          s.queue[0].title = s.focus.question = 'Which staging database should the 4.2 migration run against?';
          s.focus.recommendation = { status: 'ready', action: 'staging-eu-2 (last night’s snapshot)' };
          s.focus.consequence_if_approved = 'Eli runs the migration against your answer and resumes the release.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Send answer', reject: 'Decline' }, reject_requires_reason: false,
            answer: { required_for: ['approve'], max_length: 2000 },
          });
          if (name === 'validation-error') ui.fieldErrors[IDS.d1] = { action: 'approve', field: 'answer', message: 'Type an answer to send.' };
          break;
        case 'option-multiselect':
          s.queue[0].title = s.focus.question = 'Which regions get release 4.2 first?';
          s.focus.recommendation = { status: 'ready', action: 'EU and US' };
          s.focus.consequence_if_approved = 'Release 4.2 reaches the chosen regions first.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.queue[0].option_count = 3;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Confirm selection', reject: 'Request changes' },
            selection: {
              mode: 'multiple', min: 1, max: 2, required_for: ['approve', 'reject'],
              options: [
                { id: 'eu', label: 'EU (Frankfurt)', description: '1,284 workspaces', implied_action: null, requires_reason: false },
                { id: 'us', label: 'US (Virginia)', description: '2,031 workspaces', implied_action: null, requires_reason: false },
                { id: 'apac', label: 'APAC (Singapore)', description: 'On-call is thin this week', implied_action: null, requires_reason: false },
              ],
            },
          });
          ui.selections[IDS.d1] = ['eu', 'us'];
          break;
        case 'option-recommended':
          s.queue[0].title = s.focus.question = 'When should release 4.2 go out?';
          s.focus.recommendation = { status: 'ready', action: 'Monday morning' };
          s.focus.consequence_if_approved = 'Eli schedules the release for the time you pick.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.queue[0].option_count = 3;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Approve selected', reject: 'Request changes' },
            selection: {
              mode: 'single', min: 1, max: 1, required_for: ['approve'],
              options: [
                { id: 'tonight', label: 'Tonight, 9 pm', description: 'Fastest; on-call is one person', implied_action: null, requires_reason: false, recommended: false },
                { id: 'monday', label: 'Monday morning', description: 'Full team on hand; two days later', implied_action: null, requires_reason: false, recommended: true },
                { id: 'hold', label: 'Hold for 4.2.1', description: 'Waits on the billing fix', implied_action: null, requires_reason: true, recommended: false },
              ],
            },
          });
          break;
        case 'questions':
          s.queue[0].title = s.focus.question = 'Three things before the launch posts are written';
          s.focus.recommendation = null;
          s.focus.consequence_if_approved = 'Pace writes the posts to your answers.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Send answers', reject: 'Send back' },
            questions: { fields: [
              { id: 'tone', step_title: 'Voice', type: 'single_select', label: 'Which tone fits this launch?', description: 'It sets every post’s opening line.', placeholder: null, required: true, min_select: null, max_select: null, max_length: 2000,
                options: [
                  { id: 'calm', label: 'Calm and specific', description: 'Lead with what changed', recommended: true },
                  { id: 'bold', label: 'Bold', description: 'Lead with the outcome', recommended: false },
                ] },
              { id: 'channels', step_title: 'Reach', type: 'multi_select', label: 'Where should it go?', description: null, placeholder: null, required: true, min_select: 1, max_select: 2, max_length: 2000,
                options: [
                  { id: 'x', label: 'X', description: null, recommended: false },
                  { id: 'linkedin', label: 'LinkedIn', description: null, recommended: true },
                  { id: 'blog', label: 'Blog', description: null, recommended: false },
                ] },
              { id: 'avoid', step_title: null, type: 'text', label: 'Anything to avoid?', description: null, placeholder: 'For example: no pricing numbers', required: false, min_select: null, max_select: null, max_length: 2000, options: [] },
            ] },
          });
          if (params.get('step')) ui.forms[IDS.d1] = Object.assign(window.OrgXPanelForms.newForm(window.OrgXPanelForms.fieldsOf(s.focus.widget_actions.questions)), { step: Number(params.get('step')) || 0 });
          break;
        case 'items':
          s.queue[0].title = s.focus.question = 'Review the six launch posts';
          s.focus.recommendation = null;
          s.focus.consequence_if_approved = 'Kept posts are scheduled; the rest go back to Pace with your notes.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Keep all', reject: 'Send all back' }, reject_requires_reason: false,
            items: { note_required_for_send_back: true, items: [
              { id: 'p1', label: 'Teaser: “4.2 lands Monday”', description: 'X · 212 characters', url: 'https://useorgx.com/live', type: 'social_post', flagged: false, flag_note: null },
              { id: 'p2', label: 'What changed in billing', description: 'LinkedIn · 4 paragraphs', url: null, type: 'social_post', flagged: true, flag_note: 'Claims 40% faster; the benchmark says 22%' },
              { id: 'p3', label: 'Customer quote card', description: 'Image · 1080×1080', url: null, type: 'image', flagged: false, flag_note: null },
              { id: 'p4', label: 'Release notes post', description: 'Blog · 900 words', url: null, type: 'doc', flagged: false, flag_note: null },
              { id: 'p5', label: 'Launch thread', description: 'X · 5 posts', url: null, type: 'social_post', flagged: false, flag_note: null },
              { id: 'p6', label: '30-second demo', description: 'Video · 0:31', url: null, type: 'video', flagged: false, flag_note: null },
            ] },
          });
          break;
        case 'saved-answer':
          s.queue[0].title = s.focus.question = 'Which bucket should exports go to?';
          s.focus.recommendation = { status: 'ready', action: 'The staging bucket' };
          s.focus.consequence_if_approved = 'Orion writes exports there and continues.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Send answer', reject: 'Decline' }, reject_requires_reason: false,
            answer: { required_for: ['approve'], max_length: 2000, save_as_precedent: true },
          });
          break;
        case 'access-request':
          s.queue[0].title = s.focus.question = 'Mara Lin asks for edit access to Billing hardening.';
          s.focus.recommendation = null;
          s.focus.consequence_if_approved = 'Mara can edit the initiative and its tasks.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({ labels: { approve: 'Grant access', reject: 'Deny' }, reject_requires_reason: false });
          break;
        case 'gateway-action':
          s.queue[0].title = s.focus.question = 'send_email (gmail.send)';
          s.queue[0].kind = s.focus.kind = 'action';
          s.queue[0].initiative_title = s.focus.initiative_title = null;
          s.focus.recommendation = null;
          s.focus.consequence_if_approved = null;
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({ kind: 'action', labels: { approve: 'Approve', reject: 'Deny' }, reject_requires_reason: false });
          break;
        case 'artifact-review':
          s.queue[0].title = s.focus.question = 'Review the 4.2 release notes before they publish.';
          s.focus.recommendation = { status: 'ready', action: 'Approve' };
          s.focus.consequence_if_approved = 'The notes publish with the 4.2 tag.';
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({ labels: { approve: 'Approve', reject: 'Request changes' }, reject_requires_reason: true });
          ui.composer = { id: IDS.d1, draft: 'The export line still says CSV only.', focus: false, opener: IDS.d1 };
          break;
        case 'chat-unavailable':
          ui.chatCannotDecide = true;
          s.queue[0].decide_in_orgx_reason = s.focus.decide_in_orgx_reason = 'chat_unavailable';
          break;
        case 'no-recommendation': {
          var question = 'The OrgX floor stopped a merge action in an agent-cli session and is waiting for you. Agent’s reason: please review PR #3239. Required GitHub CI did not start because the Actions budget is exhausted. Approve to let exactly this action run once in the next 24 hours.';
          s.queue[0].title = question.slice(0, 159) + '…';
          s.focus.question = question;
          s.focus.recommendation = { status: 'unavailable', action: null };
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.consequence_if_approved = null;
          break;
        }
        case 'decide-reason':
          s.queue[0].title = s.focus.question = 'Connect the production Stripe key for the billing agent.';
          s.queue[0].decide_in_orgx_reason = s.focus.decide_in_orgx_reason = 'credential_required';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          delete tokens[IDS.d1];
          break;
        // ── The redesign's views ──
        case 'ladder':
          place(s);
          s.focus.levels = {
            goal: null, initiative: { id: IDS.init, title: 'Release initiative' },
            workstream: { id: 'ws-rollout', title: 'Rollout' }, milestone: { id: 'ms-42', title: '4.2 in production' }, task: null,
          };
          s.focus.consequence_if_rejected = 'Eli holds the deploy and reworks the rollout plan with your note.';
          s.focus.consequence_if_deferred = 'The release window closes Friday; 4.2 waits for next week’s train.';
          s.focus.consequence_not_covered = 'The marketing announcement. That is its own decision.';
          s.focus.evidence[0] = Object.assign({}, s.focus.evidence[0], { pointer: 'ci:run-1182', confidence: 0.95, freshness: isoAgo(12 * 60 * 1000) });
          s.focus.evidence[1] = Object.assign({}, s.focus.evidence[1], { pointer: 'docs/rollback.md:14', confidence: 0.8 });
          ui.ladderOpen[IDS.d1] = true;
          ui.evidenceRaw = params.get('raw') !== '0';
          ui.goals = galleryGoals(); ui.goalReasons = galleryGoalReasons();
          ui.goalsPhase = 'ready';
          break;
        case 'suggestions':
          s.queue[0].title = s.focus.question = 'Which bucket should exports go to?';
          s.focus.recommendation = null;
          s.focus.consequence_if_approved = 'Orion writes exports there and continues.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Send answer', reject: 'Decline' }, reject_requires_reason: false,
            answer: { required_for: ['approve'], max_length: 2000, save_as_precedent: false, suggestions: ['s3://acme-exports-staging', 's3://acme-exports', 'Hold exports until Monday'] },
          });
          if (params.get('picked') === '1') ui.answers[IDS.d1] = 's3://acme-exports-staging';
          break;
        case 'number':
          s.queue[0].title = s.focus.question = 'How much can Mark spend on the launch ads?';
          s.focus.recommendation = null;
          s.focus.consequence_if_approved = 'Mark books the ads up to this amount and reports spend daily.';
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Set budget', reject: 'Send back' },
            questions: { fields: [
              { id: 'budget', step_title: 'Budget', type: 'number', label: 'Ad budget for launch week', description: 'Mark stops booking at this amount.', placeholder: null, required: true, min_select: null, max_select: null, max_length: 2000, options: [],
                number: { min: 500, max: 10000, step: 250, unit: '$', recommended: 2500 } },
            ] },
          });
          break;
        case 'question-suggestions':
          s.queue[0].title = s.focus.question = 'What should the launch post lead with?';
          s.focus.recommendation = null;
          s.focus.evidence = [];
          s.focus.evidence_total = 0;
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Send answers', reject: 'Send back' },
            questions: { fields: [
              { id: 'lead', step_title: 'Launch post', type: 'text', label: 'Opening line', description: 'Mark writes the post around it.', placeholder: null, required: true, min_select: null, max_select: null, max_length: 200, options: [],
                suggestions: ['Exports now run on a schedule', 'Your data, where you want it, every night'] },
            ] },
          });
          break;
        case 'quality-bar':
          s.queue[0].title = s.focus.question = 'Approve the launch post draft?';
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Approve', reject: 'Send back' }, reject_requires_reason: true,
            quality_bar: { id: 'qb-post', name: 'Launch post' },
          });
          ui.composer = { id: IDS.d1, draft: 'It never says which customers asked for this.', focus: false, opener: IDS.d1 };
          if (params.get('bar') !== '0') ui.barCriteria[IDS.d1] = { on: true, text: 'Every launch post names the customers who asked for it.' };
          break;
        case 'own-answer':
          s.queue[0].title = s.focus.question = 'When does release 4.2 go to production?';
          s.queue[0].option_count = 3;
          s.focus.recommendation = { status: 'ready', action: 'Tonight after the freeze' };
          s.focus.widget_actions = s.queue[0].widget_actions = galleryActions({
            labels: { approve: 'Choose', reject: 'Send back' }, reject_requires_reason: true,
            selection: { mode: 'single', min: 1, max: 1, required_for: ['approve'], options: [
              { id: 'opt-tonight', label: 'Tonight, 22:00 UTC', description: null, recommended: true, implied_action: null, requires_reason: false },
              { id: 'opt-tomorrow', label: 'Tomorrow, 09:00 UTC', description: null, recommended: false, implied_action: null, requires_reason: false },
              { id: 'opt-monday', label: 'Monday, after the change review', description: null, recommended: false, implied_action: null, requires_reason: false },
            ] },
          });
          if (params.get('open') === '1') ui.composer = { id: IDS.d1, draft: 'Wednesday 14:00 UTC, after the billing freeze lifts', focus: false, opener: IDS.d1, own: true };
          break;
        case 'switching':
        case 'switch-failed':
          ui.wsGoing = { id: IDS.d4, name: 'Northbeam Studio', from: s.workspace ? s.workspace.name : null, failed: name === 'switch-failed' };
          break;
        case 'bulk-many':
        case 'bulk-run':
        case 'bulk-failed': {
          place(s);
          s.queue.forEach(function plain(item) { item.widget_actions = galleryActions({ reject_requires_reason: false }); });
          ['Claude Code', 'Codex', 'Cursor', 'Codex', 'ChatGPT'].forEach(function rule(tool, i) {
            var rid = 'ab12cd34-0000-4000-8000-00000000be0' + i;
            s.queue.push({ id: rid, version: isoAgo((3 + i) * H), title: 'Make this a rule? ' + ['Run the billing tests before a release.', 'Ask before changing prices.', 'Use the shared date helper.', 'Keep pull requests under 400 lines.', 'Link the source for every claim.'][i], urgency: 'low', waiting_since: isoAgo((3 + i) * H), initiative_title: 'Billing hardening', initiative_id: IDS.billing, blocked: false, decide_in_orgx_reason: null, option_count: 0, kind: 'decision', widget_actions: galleryActions({ reject_requires_reason: false }), asker: tool, asker_kind: 'agent', url: decisionUrl(rid) });
          });
          s.attention.pending = s.queue.length;
          s.focus.widget_actions = s.queue[0].widget_actions;
          tokens = allTokens(s);
          if (name === 'bulk-many') ui.bulkMode = true;
          else ui.bulkRun = { action: 'approve', note: '', queue: [], active: {}, ok: name === 'bulk-run' ? 3 : 6, failed: name === 'bulk-run' ? [] : [IDS.d2, IDS.d3], total: 8, finished: name === 'bulk-failed' };
          break;
        }
        case 'bulk':
        case 'bulk-undo':
        case 'bulk-note': {
          place(s);
          var plain = function plain(item) { item.widget_actions = galleryActions({ reject_requires_reason: false }); return item; };
          s.queue.forEach(plain);
          s.queue.push(plain({ id: IDS.d4, version: isoAgo(8 * H), title: 'Renew the status page domain?', urgency: 'low', waiting_since: isoAgo(8 * H), initiative_title: 'Billing hardening', initiative_id: IDS.billing, blocked: false, decide_in_orgx_reason: null, option_count: 0, kind: 'decision', widget_actions: null, asker: 'Orion - Operations', url: decisionUrl(IDS.d4) }));
          s.queue.push({ id: 'ab12cd34-0000-4000-8000-00000000beef', version: isoAgo(30 * H), title: 'Which launch date should Mark announce?', urgency: 'medium', waiting_since: isoAgo(30 * H), initiative_title: 'Activation', initiative_id: IDS.activation, blocked: false, decide_in_orgx_reason: null, option_count: 2, kind: 'decision',
            widget_actions: galleryActions({ selection: { mode: 'single', min: 1, max: 1, required_for: ['approve'], options: [{ id: 'mon', label: 'Monday', description: null, recommended: true, implied_action: null, requires_reason: false }, { id: 'tue', label: 'Tuesday', description: null, recommended: false, implied_action: null, requires_reason: false }] } }),
            asker: 'Mark - Marketing', url: decisionUrl('ab12cd34') });
          s.attention.pending = s.queue.length;
          s.focus.widget_actions = s.queue[0].widget_actions;
          tokens = allTokens(s);
          if (name === 'bulk-undo') {
            ui.bulkPending = { ids: [IDS.d2, IDS.d3], action: 'approve', note: '', until: Date.now() + 3200, window: 5000 };
          } else {
            ui.bulkMode = true;
            ui.bulkSel[IDS.d2] = true;
            ui.bulkSel[IDS.d3] = true;
            if (name === 'bulk-note') ui.bulkNote = { text: 'Hold until the billing freeze lifts on Wednesday.' };
          }
          break;
        }
        case 'outputs':
        case 'outputs-empty':
        case 'outputs-unavailable':
        case 'outputs-filtered':
          place(s);
          ui.tab = 'outputs';
          ui.outputs = name === 'outputs-empty' ? { status: 'ok', items: [], total: 0 } : name === 'outputs-unavailable' ? { status: 'unavailable', items: [], total: 0, reason: 'Outputs could not be read right now.' } : galleryOutputs();
          ui.outputsPhase = 'ready';
          ui.outPreviews = galleryPreviews();
          ui.goals = galleryGoals(); ui.goalReasons = galleryGoalReasons();
          ui.goalsPhase = 'ready';
          if (name === 'outputs') ui.outSel = params.get('sel') || 'out-pr';
          if (name === 'outputs-filtered') { ui.outRange = 'today'; ui.outFamily = 'media'; }
          if (params.get('pop')) ui.pop = params.get('pop');
          break;
        case 'goals':
        case 'goals-first':
        case 'goals-unlinked':
        case 'goals-unavailable':
        case 'goals-new':
          place(s);
          ui.tab = 'goals';
          ui.goals = name === 'goals-first' ? { status: 'ok', items: [], total: 0, unlinked: [], unlinked_total: 0, quality_bars: [] }
            : name === 'goals-unavailable' ? { status: 'unavailable', items: [], total: 0, unlinked: [], unlinked_total: 0, quality_bars: null, reason: 'Goals could not be read right now.' } : galleryGoals();
          ui.goalReasons = galleryGoalReasons();
          ui.goalsPhase = 'ready';
          if (name === 'goals-unlinked') ui.goalSel = 'none';
          if (name === 'goals-new') ui.goalForm = { open: true, text: '40 paid workspaces by Dec 31', status: null };
          break;
        case 'work-detail':
        case 'work-initiative':
          place(s);
          ui.tab = 'work';
          ui.work = galleryWork();
          ui.workPhase = 'ready';
          ui.goals = galleryGoals(); ui.goalReasons = galleryGoalReasons();
          ui.goalsPhase = 'ready';
          if (name === 'work-detail') { ui.workSel = params.get('sel') || 'w9'; if (params.get('steer')) ui.steer = { id: ui.workSel, text: params.get('steer') === 'sent' ? '' : 'Lead with the rollback plan, not the timeline', status: params.get('steer') === 'sent' ? 'sent' : null }; }
          if (name === 'work-initiative') ui.workGroup = 'initiative';
          if (params.get('pop')) ui.pop = params.get('pop');
          break;
        case 'start-menu':
          ui.pop = 'start';
          break;
        // Empty and all-clear states, one per tab (the empty-state review).
        case 'clear':
          // Nothing pending; the warm read of In progress has landed.
          s = calmSnapshot();
          s.proof.completed_unaccepted = 0;
          tokens = {};
          ui.work = galleryWork(); ui.workPhase = 'ready';
          break;
        case 'cleared':
          // The moment after the last decision: the queue is empty, the
          // receipt line is up, and Done holds what was just settled.
          s = calmSnapshot();
          tokens = {};
          ui.work = galleryWork(); ui.workPhase = 'ready';
          ui.session = [
            { id: IDS.d1, title: 'Ship release 4.2 to production?', action: 'approve', verb: 'Approved', phase: 'confirmed', detail: 'the agent can continue', at: clock(new Date(NOW - 1 * 60 * 1000)), url: decisionUrl(IDS.d1) },
            { id: IDS.d2, title: 'Rotate billing API keys?', action: 'approve', verb: 'Approved', phase: 'confirmed', detail: 'the agent can continue', at: clock(new Date(NOW - 3 * 60 * 1000)), url: decisionUrl(IDS.d2) },
            { id: IDS.d3, title: 'Publish the onboarding checklist v2?', action: 'reject', verb: 'Sent back', phase: 'rejected', detail: '', at: clock(new Date(NOW - 5 * 60 * 1000)), url: decisionUrl(IDS.d3) },
          ];
          ui.lastRuling = { id: IDS.d1, action: 'approve', title: 'Ship release 4.2 to production?', elsewhere: false, verb: 'Approved' };
          break;
        case 'work-empty':
          s = calmSnapshot();
          s.proof.completed_unaccepted = 0;
          tokens = {};
          ui.tab = 'work';
          ui.work = { status: 'ok', items: [], total: 0 };
          ui.workPhase = 'ready';
          break;
        case 'outputs-reviewed': {
          // Outputs exist and every one has been looked at: nothing to review.
          place(s);
          ui.tab = 'outputs';
          var reviewed = galleryOutputs();
          reviewed.items = reviewed.items.filter(function seen(o) { return o.accepted.state !== 'waiting' && o.accepted.state !== 'not_reviewed'; });
          reviewed.total = reviewed.items.length;
          ui.outputs = reviewed;
          ui.outputsPhase = 'ready';
          ui.outPreviews = galleryPreviews();
          ui.goals = galleryGoals(); ui.goalReasons = galleryGoalReasons();
          ui.goalsPhase = 'ready';
          break;
        }
        case 'done-empty':
          s = calmSnapshot();
          s.proof = { last_accepted: null, completed_unaccepted: 0 };
          tokens = {};
          ui.tab = 'done';
          ui.receipts['7d'] = { status: 'ok', query: 'since:', total: 0, reason: null, items: [] };
          ui.receiptsPhase = 'ready';
          if (params.get('lens') === 'decisions') ui.doneLens = 'decisions';
          break;
        case 'done-all':
          // Everything is done: nothing pending, the session's decisions
          // settled, and the week's receipts in.
          s = calmSnapshot();
          s.proof.completed_unaccepted = 0;
          tokens = {};
          ui.tab = 'done';
          ui.receipts['7d'] = galleryReceipts('7d');
          ui.receiptsPhase = 'ready';
          ui.session = [
            { id: IDS.d2, title: 'Rotate billing API keys?', action: 'approve', verb: 'Approved', phase: 'confirmed', detail: 'the agent can continue', at: clock(new Date(NOW - 6 * 60 * 1000)), url: decisionUrl(IDS.d2) },
            { id: IDS.d3, title: 'Publish the onboarding checklist v2?', action: 'reject', verb: 'Sent back', phase: 'recorded', detail: '', at: clock(new Date(NOW - 15 * 60 * 1000)), url: decisionUrl(IDS.d3) },
          ];
          if (params.get('lens') === 'decisions') ui.doneLens = 'decisions';
          break;
        case 'brand-new':
          // A new workspace with nothing anywhere: every tab's read is empty.
          s = calmSnapshot();
          s.proof = { last_accepted: null, completed_unaccepted: 0 };
          tokens = {};
          ui.work = { status: 'ok', items: [], total: 0 }; ui.workPhase = 'ready';
          ui.outputs = { status: 'ok', items: [], total: 0 }; ui.outputsPhase = 'ready';
          ui.goals = { status: 'ok', items: [], total: 0, unlinked: [], unlinked_total: 0, quality_bars: [] }; ui.goalsPhase = 'ready';
          ui.receipts['7d'] = { status: 'ok', query: 'since:', total: 0, reason: null, items: [] }; ui.receiptsPhase = 'ready';
          break;
        case 'disconnected':
          // The queue itself could not be read: nothing to show but the error.
          s = calmSnapshot();
          s.state = 'degraded';
          tokens = {};
          break;
        default:
          break;
      }
      // ?real=1: the shape of a large, messy workspace (long titles, a
      // hundred unlinked initiatives, repeated quality bars, old acceptance).
      if (params.get('real')) {
        var longT = ['Sales run blocked — no prospect list source configured for the outbound agent', 'Gateway code-change proof for the delegated stream admission acknowledgement fix', 'AfroTech follow-up sequence, variant B with founder voice and three subject lines', 'Weekly operating review packet: runs, receipts, spend and open decisions'];
        s.workspace = { id: IDS.ws, name: 'OrgX Business Operations Workspace' };
        s.proof = {
          last_accepted: { artifact_id: IDS.art, title: longT[1], accepted_at: isoAgo(75 * D), accepted_by: 'you', url: window.OrgXLinks.artifact(IDS.art) },
          completed_unaccepted: 2656,
        };
        s.awaiting_acceptance = longT.slice(0, 3).map(function a(t, k) { return { artifact_id: 'aw-' + k, title: t }; });
        if (ui.goals && ui.goals.status === 'ok' && ui.goals.items.length) {
          ui.goals.items[1] = Object.assign({}, ui.goals.items[1], { current: null, target: null, history: [], moves: [], due: null });
          ui.goals.unlinked = []; 
          for (var ri = 0; ri < 135; ri += 1) ui.goals.unlinked.push({ id: 'ul-' + ri, title: longT[ri % 4] + ' ' + (ri + 1), status: 'active', risk: null, milestones_total: ri % 3 ? 4 : 0, milestones_done: ri % 3, url: window.OrgXLinks.initiative('ul-' + ri) });
          ui.goals.unlinked_total = 135;
          ui.goals.quality_bars = [0, 1, 2, 3].map(function qb(k) { return { id: 'qb-' + k, name: 'Gateway code-change proof', domain: 'engineering', criteria: 4, version: 1, updated_at: isoAgo(k * D) }; }).concat([{ id: 'qb-x', name: 'Launch post', domain: 'marketing', criteria: 4, version: 2, updated_at: isoAgo(9 * D) }]);
        }
        if (ui.outputs && ui.outputs.status === 'ok') {
          var makers = ['Codex', 'ChatGPT', 'claude-code', null, 'Eli'];
          var base = ui.outputs.items.slice();
          ui.outputs.items = []; 
          for (var ro = 0; ro < 15; ro += 1) ui.outputs.items.push(Object.assign({}, base[ro % base.length], { id: 'ro-' + ro, title: longT[ro % 4], made_by: makers[ro % 5], accepted: { state: 'not_reviewed', at: null, by: null }, landed: null, moved: null, decision_id: null }));
          ui.outputs.total = 15;
          ui.outSel = null;
        }
        if (ui.tab === 'done' && params.get('lens') === 'decisions') { ui.doneLens = 'decisions'; ui.doneRange = '7d'; ui.history['7d'] = galleryHistory('7d'); }
      }
      // Thread-mode brief: ?mode=thread&brief=populated|empty|degraded|long.
      if (params.get('mode') === 'thread') ui.mode = 'thread';
      var briefState = params.get('brief');
      if (briefState) {
        var briefInit = briefState === 'long' ? 'European billing consolidation and provider migration program' : 'Launch the new pricing page';
        s.thread = Object.assign({}, s.thread || {}, { initiative_id: IDS.init, initiative_title: briefInit });
        s.brief = { initiative_id: IDS.init, events: [], decisions: 0, precedents: 0, degraded: briefState === 'degraded' };
        if (briefState === 'populated' || briefState === 'long' || briefState === 'degraded') {
          s.brief.events = [
            { at: isoAgo(35 * 60 * 1000), kind: 'run', title: briefState === 'long' ? 'Reconciled 1,284 EU accounts against the new provider export and flagged three contract mismatches for finance review before cut-over' : 'Built the pricing table component', source: 'claude-code' },
            { at: isoAgo(3 * H), kind: 'session', title: 'Planned the launch checklist', source: 'chatgpt' },
            { at: isoAgo(26 * H), kind: 'decision', title: 'Ship annual plans at a 20% discount', source: 'you' },
            { at: isoAgo(3 * D), kind: 'run', title: 'Drafted the pricing FAQ', source: 'codex' },
          ];
          s.brief.decisions = 3;
          s.brief.precedents = 2;
        }
      }
      if (params.get('caps') === 'share') {
        ui.caps.modelContext = true;
        var share = ctx.useShare({ update: function noop() { return Promise.resolve(undefined); } });
        if (name === 'stale') share.restore({ status: 'match', entity: { id: IDS.d1, version: 'older' } }, IDS.ws);
      }
      ui.tokens = tokens;
      if (['work', 'done', 'outputs', 'goals'].indexOf(params.get('tab')) !== -1) {
        ui.tab = params.get('tab');
        if (ui.tab === 'work' && !ui.work) { ui.work = galleryWork(); ui.workPhase = 'ready'; }
        if (ui.tab === 'outputs' && !ui.outputs) { ui.outputs = galleryOutputs(); ui.outputsPhase = 'ready'; ui.outPreviews = galleryPreviews(); }
        if ((ui.tab === 'outputs' || ui.tab === 'goals') && !ui.goals) { ui.goals = galleryGoals(); ui.goalReasons = galleryGoalReasons(); ui.goalsPhase = 'ready'; }
      }
      accept(s, undefined, 'host');
      ui.syncedAt = new Date(NOW - 4 * 60 * 1000);
      if (failed) ui.readState = { phase: 'failed', focusId: null };
      render();
    }

    function galleryReceipts(range) {
      var rows = [
        ['Fix the flaky checkout test and open a PR', 'Eli', 'succeeded', 'verified', 'accepted', [3, 0, 1], ['useorgx/orgx#3236']],
        ['Draft the launch post for the new pricing', 'Mark', 'succeeded', 'unverified', null, [2, 0, 2], []],
        ['Add rate limiting to the public API', 'Eli', 'partially_succeeded', 'verified', null, [2, 1, 0], ['useorgx/orgx#3237']],
        ['Build an ICP list of 50 founder-led SaaS companies', 'Sage', 'succeeded', 'unverified', 'accepted', [1, 0, 2], []],
        ['Audit the onboarding flow for friction', 'Dana', 'failed', 'failed', 'rejected', [0, 2, 1], []],
        ['Write a runbook for a failed deploy', 'Orion', 'succeeded', 'unverified', null, [0, 0, 0], []],
      ];
      var n = range === 'today' ? 2 : range === '7d' ? 5 : 6;
      return { status: 'ok', query: 'since:', total: n, reason: null, items: rows.slice(0, n).map(function r(x, i) {
        return { id: 'rcpt-' + i, at: new Date(Date.now() - (i + 1) * 4 * 3600 * 1000).toISOString(), actor: x[1], summary: x[0], outcome: x[2], verification: x[3], accepted: x[4],
          work_type: null, area: null, entity_title: i < 3 ? 'Release initiative' : null, criteria: { met: x[5][0], unmet: x[5][1], unknown: x[5][2] }, prs: x[6], confidence: i === 1 ? 0.5 : 0.8 };
      }) };
    }
    function galleryReceipt(id) {
      var row = ui.receiptRows[id] || galleryReceipts('30d').items[0];
      var texts = ['The checkout suite passes ten runs in a row', 'The fix has a regression test', 'No new console errors on checkout', 'The PR is reviewed by a person'];
      // Each check names where it came from; the learned one names the call behind it.
      var sources = [['artifact_type', null], ['learned', 'your call on #3211'], ['drafted', null], ['rule', null]];
      var crit = [];
      ['met', 'unmet', 'unknown'].forEach(function k(status) {
        for (var i = 0; i < row.criteria[status]; i += 1) {
          var src = sources[crit.length % sources.length];
          crit.push({ id: 'c' + crit.length, text: texts[crit.length % texts.length], kind: 'test', status: status, confidence: status === 'unknown' ? null : 0.85, source: src[0], source_label: src[1] });
        }
      });
      return { status: 'ok', id: id, row: row, objective: null, outcome_summary: row.outcome === 'failed' ? 'Stopped after two attempts; the flow still drops users at step 3.' : 'Opened the change and ran the checks listed below.',
        criteria: crit, artifacts: row.prs.map(function a(pr) { return { kind: 'pull_request', name: pr, url: 'https://github.com/' + pr.replace('#', '/pull/') }; }),
        uncertain: row.criteria.unknown ? ['no evidence either way for: ' + texts[3]] : [], workstream_title: null, cost_usd: 0.42, completed_at: row.at, reason: null,
        bar: { agreed_at: isoAgo(3 * D), agreed_by: 'you' } };
    }
    function galleryBehind(pr) {
      var all = galleryReceipts('30d').items.filter(function m(r) { return r.prs.some(function has(x) { return x.slice(-pr.length - 1) === '#' + pr; }); });
      return { status: 'ok', query: 'pr:' + pr, total: all.length, items: all, reason: null };
    }

    function galleryHistory(range) {
      var titles = ['Ship release 4.1 to production?', 'Approve the Q4 pricing page copy', 'Allow gh pr merge 3221', 'Rotate the staging database password', 'Publish the September changelog', 'Pause the low-intent ads campaign'];
      var n = range === 'today' ? 2 : range === '7d' ? 5 : 6;
      return { status: 'ok', range: range, items: titles.slice(0, n).map(function item(t, i) {
        return { id: 'h' + i + '-0000-4000-8000-000000000000', title: t, outcome: i % 4 === 3 ? 'declined' : 'approved', settled_at: new Date(Date.now() - (i + 1) * 5 * 3600 * 1000).toISOString(), url: decisionUrl('h' + i) };
      }) };
    }

    function galleryWork() {
      var live = window.OrgXLinks.live();
      var h = function hoursAgo(n) { return new Date(Date.now() - n * 3600 * 1000).toISOString(); };
      var extra = {
        w1: { initiative_id: IDS.activation, blocker: 'Waiting on your call on the onboarding checklist.' },
        w2: { initiative_id: IDS.init, steps: [{ title: 'Pulled the event schema from production', state: 'done' }, { title: 'Matched 41 of 44 fields', state: 'done' }, { title: 'Reconciling the last three fields', state: 'live' }, { title: 'Open the PR', state: 'pending' }] },
        '0f6c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c': { initiative_id: IDS.init },
        w8: { initiative_id: IDS.activation, steps: [{ title: 'Pulled objections from 31 sales calls', state: 'done' }, { title: 'Outlined the page', state: 'done' }, { title: 'Drafting the plans section, 2 of 4 tiers', state: 'live' }, { title: 'Check claims against the product', state: 'pending' }, { title: 'Hand to Dana for layout', state: 'pending' }] },
        w9: { initiative_id: IDS.init, blocker: 'Release 4.2 needs your go-ahead before the deploy job can start.', steps: [{ title: 'Built the release', state: 'done' }, { title: 'Ran the checks', state: 'done' }, { title: 'Waiting on your decision', state: 'live' }, { title: 'Deploy to production', state: 'pending' }] },
        w10: { initiative_id: IDS.billing, blocker: 'Needs production read access to collect proof.' },
        w11: { initiative_id: IDS.docs },
      };
      var items = [
        ['w1', 'Dana', 'Design', 'Design plan for OrgX Live', 'blocked', 3],
        ['w2', 'Eli', 'Engineering', 'Reconcile launch telemetry fields', 'running', 0.2],
        ['0f6c2a9e-6b7d-4c1e-9a2b-1d2e3f4a5b6c', 'Eli', 'Engineering', 'Upgrade the actual Mac and replay its backlog without duplicates', 'running', 150],
        ['w4', 'Eli', 'Engineering', 'tokens.json to CSS variables and dashboard theme', 'queued', 30],
        ['w5', 'Eli', 'Engineering', 'One AgentAvatar on ox-avatar', 'queued', 30],
        ['w6', 'Eli', 'Engineering', 'Rebuild 12 widgets on orgx-ui-kit elements', 'queued', 31],
        ['w7', 'Eli', 'Engineering', 'Widget-only orgx_approve tool', 'queued', 31],
        ['w8', 'Mark', 'Marketing', 'Pricing page copy, variant B', 'running', 1],
        ['w9', 'Orion', 'Operations', 'Agent routing fixture', 'blocked', 120],
        ['w10', 'Orion', 'Operations', 'PR6: collect production proof and independent verification', 'blocked', 96],
        ['w11', 'Sage', 'Sales', 'ICP list for founder-led SaaS', 'queued', 4],
      ];
      return {
        status: 'ok', total: items.length,
        items: items.map(function row(x) {
          return Object.assign({ id: x[0], agent: x[1], domain: x[2], title: x[3], state: x[4], url: live, updated_at: h(x[5]), stale: x[4] === 'running' && x[5] > 24 }, extra[x[0]] || {});
        }),
      };
    }

    // Widget-only previews, as the read's _meta carries them.
    var PREVIEWS = {
      'out-pr': { summary: null, preview: '-  permissions: DEFAULT_GRANTS\n+  permissions: owner.autopilotPermissions ?? []\n+  // nothing is granted until an owner turns it on' },
      'out-post': { summary: 'You can now tell a running agent what to change, from the panel or straight from chat.', preview: null },
      'out-routine': { summary: 'Checks billing, uptime and agent queues. Posts to #ops only if something failed.', preview: null },
    };
    function galleryPreviews() { return PREVIEWS; }
    function galleryOutputs() {
      var L = window.OrgXLinks;
      var o = function out(id, title, type, family, by, hoursAgo, extra) {
        return Object.assign({
          id: id, title: title, type: type, family: family, status: 'draft', has_preview: Boolean(PREVIEWS[id]), external_url: null, initiative_id: IDS.init, task_id: null,
          made_at: isoAgo(hoursAgo * H), made_by: by, accepted: { state: 'not_reviewed', at: null, by: null }, landed: null, moved: null,
          checks: [], checks_source: null, eval_score: null, decision_id: null, url: L.artifact(id),
        }, extra || {});
      };
      var items = [
        o('out-pr', 'Autopilot grants nothing until an owner turns it on', 'pull_request', 'code', 'Eli', 2, {
          status: 'in_review', accepted: { state: 'waiting', at: null, by: null }, decision_id: IDS.d1, external_url: 'https://github.com/useorgx/orgx/pull/3620',
          checks: [{ label: 'Every PR is reviewed by a person', met: true }, { label: 'The checkout e2e suite passes ten runs in a row', met: true }, { label: 'No regression in billing tests', met: false }],
          checks_source: 'Code',
        }),
        o('out-post', 'October in OrgX: steer work while it runs', 'blog', 'writing', 'Mark', 5, {
          status: 'approved', accepted: { state: 'accepted', at: isoAgo(3 * H), by: 'you' }, landed: { label: 'Published', at: isoAgo(2 * H) }, initiative_id: IDS.activation,
          checks: [{ label: 'Ends with one clear call to action', met: true }, { label: 'No claim without a source', met: true }], checks_source: 'Launch post',
        }),
        o('out-email', 'Onboarding email sequence', 'email', 'writing', 'Sage', 30, {
          status: 'approved', accepted: { state: 'accepted', at: isoAgo(28 * H), by: 'workspace_member' }, landed: { label: 'Sending', at: isoAgo(26 * H) },
          moved: { objective_id: IDS.g2, label: '+6 pts on trial activation' }, initiative_id: IDS.activation,
        }),
        o('out-video', '30-second demo', 'video', 'media', 'Dana', 50, { accepted: { state: 'sent_back', at: isoAgo(40 * H), by: 'you' }, initiative_id: IDS.activation }),
        o('out-routine', 'Monday ops check', 'routine', 'routine', 'Orion', 72, {
          status: 'approved', accepted: { state: 'accepted', at: isoAgo(70 * H), by: 'you' }, landed: { label: 'Running every Monday', at: isoAgo(70 * H) }, initiative_id: IDS.billing,
        }),
        o('out-sheet', 'ICP list: 50 founder-led SaaS companies', 'spreadsheet', 'code', 'Sage', 140, { initiative_id: IDS.docs }),
        o('out-deck', 'Q4 board update', 'deck', 'writing', 'Pace', 400, { initiative_id: null }),
      ];
      return { status: 'ok', items: items, total: items.length };
    }

    /** What the widget-only _meta carries for the goals read: why each move happened. */
    function galleryGoalReasons() {
      var out = {};
      out[IDS.g1] = ['Two trials converted after the pricing page landed'];
      out[IDS.g2] = ['Onboarding email sequence landed'];
      return out;
    }

    function galleryGoals() {
      var L = window.OrgXLinks;
      var init = function i(id, title, done, total, risk) { return { id: id, title: title, status: 'active', risk: risk || null, milestones_total: total, milestones_done: done, url: L.initiative(id) }; };
      var hist = function series(values, daysBack) { return values.map(function p(v, k) { return { at: isoAgo((daysBack - k * (daysBack / (values.length - 1))) * D), value: v }; }); };
      return {
        status: 'ok', total: 2,
        items: [
          { id: IDS.g1, title: '40 paid workspaces by Dec 31', status: 'active', unit: 'workspaces', due: new Date(NOW + 74 * D).toISOString().slice(0, 10), target: 40, current: 23, baseline: 12,
            history: hist([12, 14, 15, 18, 19, 21, 23], 60), moves: [{ at: isoAgo(4 * D), from: 21, to: 23, delta: 2, has_reason: true, decision_id: null }],
            initiatives: [init(IDS.init, 'Release initiative', 3, 5), init(IDS.billing, 'Billing hardening', 1, 4, 'at_risk')], initiative_total: 2,
            pace: { per_week: 1.6, direction: 'up', remaining: 17, weeks_left: 10.6 }, url: L.goal(IDS.g1) },
          { id: IDS.g2, title: 'Trial activation to 45%', status: 'active', unit: '%', due: 'Q4 2026', target: 45, current: 32, baseline: null,
            history: hist([24, 26, 26, 32], 30), moves: [{ at: isoAgo(9 * D), from: 26, to: 32, delta: 6, has_reason: true, decision_id: IDS.d3 }],
            initiatives: [init(IDS.activation, 'Activation', 2, 6)], initiative_total: 1, pace: null, url: L.goal(IDS.g2) },
        ],
        unlinked: [init(IDS.docs, 'Docs refresh', 0, 0)], unlinked_total: 1,
        quality_bars: [
          { id: 'qb-code', name: 'Code', domain: 'engineering', criteria: 6, version: 4, updated_at: isoAgo(3 * D) },
          { id: 'qb-post', name: 'Launch post', domain: 'marketing', criteria: 4, version: 2, updated_at: isoAgo(9 * D) },
        ],
      };
    }

    function galleryWorkspaces() {
      return { status: 'ok', items: [
        { id: 'g-acme', name: 'Acme workspace', current: true },
        { id: 'g-labs', name: 'Acme Labs', current: false },
        { id: 'g-personal', name: 'Personal', current: false },
      ] };
    }

    return {
      run: runGallery, work: galleryWork, history: galleryHistory, focus: galleryFocus, workspaces: galleryWorkspaces,
      receipts: galleryReceipts, receipt: galleryReceipt, behind: galleryBehind, outputs: galleryOutputs, previews: galleryPreviews, goals: galleryGoals, goalReasons: galleryGoalReasons,
    };
  }

  global.OrgXPanelGallery = { boot: boot };
})(window);
