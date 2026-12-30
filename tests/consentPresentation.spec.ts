import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const consentHtml = readFileSync(resolve('public/consent.html'), 'utf8');
const consentScript = readFileSync(resolve('public/consent.js'), 'utf8');

const resources = [
  {
    id: 'decisions',
    label: 'Decisions',
    description: 'Organizational decisions, approvals, and decision history.',
    actions: [
      {
        access: 'read',
        scope: 'decisions:read',
        description: 'View decisions, approvals, and their history.',
      },
      {
        access: 'operate',
        scope: 'decisions:write',
        description: 'Create, approve, reject, or update decisions.',
      },
    ],
  },
  {
    id: 'agents',
    label: 'Agents',
    description: 'Delegated agent work, status, handoffs, and lifecycle.',
    actions: [
      {
        access: 'read',
        scope: 'agents:read',
        description: 'View agent work, status, and execution history.',
      },
      {
        access: 'operate',
        scope: 'agents:write',
        description: 'Delegate, hand off, retry, pause, resume, or cancel work.',
      },
    ],
  },
  {
    id: 'initiatives',
    label: 'Initiatives',
    description: 'Initiatives, milestones, tasks, artifacts, and receipts.',
    actions: [
      {
        access: 'read',
        scope: 'initiatives:read',
        description: 'View initiatives, work state, artifacts, and receipts.',
      },
      {
        access: 'operate',
        scope: 'initiatives:write',
        description: 'Create or update work and attach artifacts or proof.',
      },
    ],
  },
  {
    id: 'memory',
    label: 'Organizational memory',
    description: 'Durable organizational context and recalled knowledge.',
    actions: [
      {
        access: 'read',
        scope: 'memory:read',
        description: 'Search and recall organizational memory.',
      },
    ],
  },
];

type ConsentPayload = {
  client: {
    id: string;
    name: string;
    icon: string;
    identity_trust: string;
    redirect_uri: string;
    redirect_host: string;
  };
  account: { email: string; scope_boundary: string };
  authorization_policy: { version: string; resources: unknown[] };
  requested_scopes: string[];
  scope_resolution: { source: string; status: string };
};

const defaultPayload: ConsentPayload = {
  client: {
    id: 'claude-code-orgx',
    name: 'Claude Code (orgx)',
    icon: 'claude',
    identity_trust: 'registered_metadata',
    redirect_uri: 'http://127.0.0.1:3118/callback',
    redirect_host: '127.0.0.1:3118',
  },
  account: {
    email: 'operator@example.com',
    scope_boundary: 'accessible_workspaces',
  },
  authorization_policy: { version: 'test.v1', resources },
  requested_scopes: [
    'decisions:read',
    'agents:read',
    'initiatives:read',
    'memory:read',
  ],
  scope_resolution: { source: 'server_read_default', status: 'ready' },
};

async function openConsent(
  browser: Browser,
  payload: ConsentPayload,
  viewport: { width: number; height: number }
): Promise<Page> {
  const page = await browser.newPage({ viewport });
  await page.route('https://mcp.useorgx.test/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/consent.html') {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: consentHtml,
      });
      return;
    }
    if (url.pathname === '/orgx-logo.png') {
      await route.fulfill({ contentType: 'image/png', body: readFileSync(resolve('public/orgx-logo.png')) });
      return;
    }
    if (url.pathname === '/consent.js') {
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: consentScript });
      return;
    }

    if (url.pathname === '/oauth/consent-session') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
      return;
    }
    await route.fulfill({ status: 404, body: 'not found' });
  });
  await page.goto('https://mcp.useorgx.test/consent.html?state_key=test-state');
  await page.waitForSelector('#shell:not(.loading)');
  return page;
}

describe('OAuth consent presentation', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser.close();
  });

  it('offers a first read in the granted resource without submitting consent', async () => {
    const page = await openConsent(browser, {
      ...defaultPayload,
      requested_scopes: ['decisions:read'],
    }, { width: 390, height: 844 });
    try {
      await page.getByRole('button', { name: 'Review access' }).click();
      const prompt = page.locator('#first-request-text');
      const request = await prompt.textContent();
      expect(request).toContain('decisions in my workspace and its source');
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          writeText: async (text: string) => { document.body.dataset.copied = text; },
        } });
      });
      await page.getByRole('button', { name: 'Copy request' }).click();
      await page.waitForFunction(() => Boolean(document.body.dataset.copied));
      expect(await page.locator('body').getAttribute('data-copied')).toBe(request);
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
      await page.getByRole('button', { name: 'Copy request' }).click();
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(request);
      expect(await page.getByRole('button', { name: 'Authorize' }).isVisible()).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('opens on Operate when the client requested it, and says what Read access cannot do', async () => {
    const page = await openConsent(browser, {
      ...defaultPayload,
      requested_scopes: ['initiatives:read', 'initiatives:write', 'memory:read'],
      scope_resolution: { source: 'client_request', status: 'ready' },
    }, { width: 390, height: 844 });
    try {
      // One screen: the review is already open, with no blank in the request.
      expect(await page.locator('#review-stage').getAttribute('aria-hidden')).toBe('false');
      expect(await page.getByRole('button', { name: 'Authorize' }).isVisible()).toBe(true);
      expect(await page.locator('[data-preset="operate"]').getAttribute('aria-pressed')).toBe('true');
      const prompt = page.locator('#first-request-text');
      const note = page.locator('#first-request-note');
      expect(await prompt.textContent()).toBe(
        'Use OrgX to check my draft against its source and show me the riskiest claim. Ask me for both.'
      );
      expect(await prompt.textContent()).not.toMatch(/\[/);
      expect(await note.isHidden()).toBe(true);

      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      await page.locator('[data-preset="read"]').click();
      await page.getByRole('button', { name: 'Review access' }).click();
      expect(await prompt.textContent()).toContain('initiatives in my workspace and its source');
      expect(await note.isVisible()).toBe(true);
      expect(await note.textContent()).toContain('set Initiatives to Operate');
    } finally {
      await page.close();
    }
  });

  it.each([375, 1440])('offers Operate by default for omitted scopes at %spx and lets the person narrow it', async (width) => {
    const page = await openConsent(browser, {
      ...defaultPayload,
      requested_scopes: ['decisions:read', 'decisions:write', 'agents:read', 'agents:write',
        'initiatives:read', 'initiatives:write', 'memory:read'],
      scope_resolution: { source: 'server_operate_default', status: 'ready' },
    }, { width, height: 960 });
    try {
      expect(await page.locator('[data-preset="operate"]').getAttribute('aria-pressed')).toBe('true');
      expect(await page.locator('.level-button[data-level="write"]').count()).toBe(3);
      expect(await page.locator('#scope-notice').textContent()).toContain('Access is granted only after you authorize.');
      expect(await page.locator('#offline-row').isVisible()).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(await page.locator('img').evaluateAll((imgs) => imgs.every((img) => img.complete && img.naturalWidth > 0))).toBe(true);
      if (process.env.ORGX_CONSENT_EVIDENCE_DIR) {
        mkdirSync(process.env.ORGX_CONSENT_EVIDENCE_DIR, { recursive: true });
        await page.screenshot({ path: resolve(process.env.ORGX_CONSENT_EVIDENCE_DIR, `operate-default-${width}.png`), fullPage: true });
      }
      await page.locator('[data-preset="read"]').click();
      await page.getByRole('button', { name: 'Review access' }).click();
      expect(await page.locator('#review-permissions .access-pill.operate').count()).toBe(0);
      expect(await page.locator('#form-final-scope').inputValue()).not.toContain(':write');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    } finally {
      await page.close();
    }
  });

  it('keeps Read as the opening access when the client requested no write scope', async () => {
    const page = await openConsent(browser, defaultPayload, { width: 390, height: 844 });
    try {
      expect(await page.locator('[data-preset="read"]').getAttribute('aria-pressed')).toBe('true');
      expect(await page.locator('.level-button[data-level="write"]').count()).toBe(0);
    } finally {
      await page.close();
    }
  });

  it.each([375, 1440])('discloses agent costs only for selected agent writes at %spx', async (width) => {
    const page = await openConsent(browser, {
      ...defaultPayload,
      requested_scopes: ['agents:read', 'agents:write', 'initiatives:read', 'initiatives:write'],
      scope_resolution: { source: 'client_request', status: 'ready' },
    }, { width, height: 960 });
    try {
      const warning = 'This client can start agents that spend your OrgX budget.';
      const budgetNotice = page.locator('[data-resource="agents"] .budget-notice');
      const review = page.getByRole('button', { name: 'Review access' });
      const edit = page.getByRole('button', { name: 'Edit', exact: true });
      await edit.click();
      for (const [preset, agentAccess, initiativeAccess] of [
        ['operate', 'write', 'write'],
        ['read', 'read', 'read'],
        ['custom', 'write', 'read'],
        ['custom', 'read', 'write'],
      ]) {
        await page.locator(`[data-preset="${preset}"]`).click();
        if (preset === 'custom') {
          await page.locator(`[data-resource="agents"] [data-level="${agentAccess}"]`).click();
          await page.locator(`[data-resource="initiatives"] [data-level="${initiativeAccess}"]`).click();
        }
        const hasAgentWrite = agentAccess === 'write';
        expect(await budgetNotice.isVisible()).toBe(hasAgentWrite);
        if (hasAgentWrite) {
          expect(await budgetNotice.textContent()).toBe(warning);
          expect(await budgetNotice.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        await review.click();
        expect((await page.locator('#review-permissions').innerText()).includes('agents:write')).toBe(hasAgentWrite);
        const reviewText = await page.locator('#review-stage').innerText();
        expect(reviewText.includes(warning)).toBe(hasAgentWrite);
        if (hasAgentWrite) expect(reviewText).not.toContain('cannot plan or start');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await edit.click();
      }
    } finally {
      await page.close();
    }
  });

  it('shows Claude identity, the closed-registry ambient theme, and disclosed read defaults', async () => {
    const page = await openConsent(browser, defaultPayload, {
      width: 1440,
      height: 960,
    });
    try {
      expect(await page.locator('#client-name').textContent()).toBe(
        'Claude Code (orgx)'
      );
      expect(
        await page.locator('#client-icon').getAttribute('data-client-kind')
      ).toBe('claude');
      expect(await page.locator('#client-icon path').getAttribute('fill')).toBe(
        '#D97757'
      );
      expect(await page.locator('#client-identity-copy').textContent()).toBe(
        'Name supplied by this OAuth client'
      );
      expect(await page.locator('#scope-notice').textContent()).toContain(
        'Read-only baseline applied.'
      );
      expect(await page.locator('.resource-row').count()).toBe(4);
      expect(await page.locator('#review-button').isEnabled()).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.dataset.clientKind)
      ).toBe('claude');
      expect(
        await page.evaluate(() =>
          getComputedStyle(document.documentElement)
            .getPropertyValue('--client-accent-rgb')
            .trim()
        )
      ).toBe('217, 119, 87');
      expect(
        await page.locator('#field-client-mark path').getAttribute('fill')
      ).toBe('#D97757');
    } finally {
      await page.close();
    }
  });

  it('renders Cursor explicit-empty access as a blocked explanation, never a blank policy well', async () => {
    const page = await openConsent(
      browser,
      {
        ...defaultPayload,
        client: {
          ...defaultPayload.client,
          id: 'cursor-orgx',
          name: 'Cursor (orgx)',
          icon: 'cursor',
        },
        requested_scopes: [],
        scope_resolution: { source: 'client_request', status: 'empty' },
      },
      { width: 768, height: 960 }
    );
    try {
      expect(await page.locator('.resource-row').count()).toBe(0);
      expect(await page.locator('.resource-empty').textContent()).toContain(
        'No OrgX access requested'
      );
      expect(await page.locator('#scope-notice').textContent()).toContain(
        'Nothing can be authorized yet.'
      );
      expect(await page.locator('#review-button').isDisabled()).toBe(true);
      expect(await page.locator('[data-preset="read"]').isDisabled()).toBe(
        true
      );
      expect(
        await page.evaluate(() => document.documentElement.dataset.clientKind)
      ).toBe('cursor');
    } finally {
      await page.close();
    }
  });

  it('fails visibly when the canonical authorization policy is unavailable', async () => {
    const page = await openConsent(
      browser,
      {
        ...defaultPayload,
        authorization_policy: { version: 'test.v1', resources: [] },
      },
      { width: 768, height: 960 }
    );
    try {
      expect(await page.locator('#status-panel').getAttribute('class')).toContain(
        'active'
      );
      expect(await page.locator('#status-panel').textContent()).toContain(
        'Connection could not be prepared'
      );
      expect(await page.locator('#status-panel').textContent()).toContain(
        'authorization policy could not be loaded'
      );
      expect(
        await page.evaluate(() => document.documentElement.dataset.clientKind)
      ).toBe('claude');
    } finally {
      await page.close();
    }
  });

  it('keeps long identity and policy content usable at 375px with keyboard-visible controls', async () => {
    const longResource = {
      ...resources[0],
      label:
        'Decisions, authorization reviews, delegated approvals, and durable organizational judgments',
      description:
        'Organizational decisions with unusually long explanatory context that must stay contained on a narrow viewport.',
    };
    const page = await openConsent(
      browser,
      {
        ...defaultPayload,
        client: {
          ...defaultPayload.client,
          name: 'Claude Code (orgx) — long local workspace connection identity',
        },
        account: {
          ...defaultPayload.account,
          email: 'operator-with-a-very-long-address@example-long-domain.test',
        },
        authorization_policy: {
          version: 'test.long.v1',
          resources: [longResource],
        },
        requested_scopes: ['decisions:read'],
        scope_resolution: { source: 'client_request', status: 'ready' },
      },
      { width: 375, height: 812 }
    );
    try {
      await page.getByRole('button', { name: 'Edit', exact: true }).press('Enter');
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true);
      const readPreset = page.locator('[data-preset="read"]');
      await readPreset.focus();
      expect(
        await readPreset.evaluate((element) => {
          const style = getComputedStyle(element);
          return style.outlineStyle !== 'none' && Number.parseFloat(style.outlineWidth) >= 2;
        })
      ).toBe(true);

      const resourceSummary = page.locator('.resource-summary');
      await resourceSummary.focus();
      await page.keyboard.press('Enter');
      expect(await resourceSummary.getAttribute('aria-expanded')).toBe('true');
      const minimumTarget = await resourceSummary.evaluate((element) =>
        Math.min(element.getBoundingClientRect().width, element.getBoundingClientRect().height)
      );
      expect(minimumTarget).toBeGreaterThanOrEqual(44);
    } finally {
      await page.close();
    }
  });

  it('uses Operate for write-capable access and keeps phase geometry stable', async () => {
    const page = await openConsent(
      browser,
      {
        ...defaultPayload,
        requested_scopes: [
          'decisions:read',
          'decisions:write',
          'agents:read',
          'agents:write',
          'initiatives:read',
          'initiatives:write',
          'memory:read',
        ],
        scope_resolution: { source: 'client_request', status: 'ready' },
      },
      { width: 375, height: 812 }
    );
    try {
      await page.getByRole('button', { name: 'Edit', exact: true }).click();
      expect(
        await page.locator('.level-button[data-level="write"]').allTextContents()
      ).toEqual(['Operate', 'Operate', 'Operate']);
      expect(
        await page.locator('#configure-stage').getAttribute('aria-hidden')
      ).toBe('false');
      expect(
        await page.locator('#review-stage').getAttribute('aria-hidden')
      ).toBe('true');

      const before = await page.locator('#panel').evaluate((element) =>
        Math.round(element.getBoundingClientRect().height)
      );
      await page.getByRole('button', { name: 'Operate', exact: true }).first().click();
      await page.getByRole('button', { name: 'Review access', exact: true }).click();
      const after = await page.locator('#panel').evaluate((element) =>
        Math.round(element.getBoundingClientRect().height)
      );

      expect(after).toBe(before);
      expect(
        await page.locator('#configure-stage').getAttribute('aria-hidden')
      ).toBe('true');
      expect(
        await page.locator('#review-stage').getAttribute('aria-hidden')
      ).toBe('false');
      expect(await page.locator('.access-pill.operate').allTextContents()).toContain(
        'Operate'
      );
    } finally {
      await page.close();
    }
  });
  for (const width of [1440, 375]) {
    it(`defaults requested refresh access on and allows opt-out at ${width}px`, async () => {
      const page = await openConsent(browser, {
        ...defaultPayload,
        requested_scopes: [...defaultPayload.requested_scopes, 'offline_access'],
      }, { width, height: 960 });
      try {
        expect(await page.locator('#offline-toggle').isChecked()).toBe(true);
        await page.getByRole('button', { name: 'Review access', exact: true }).click();
        expect(await page.locator('#review-stage').textContent()).toContain('offline_access');
        await page.getByRole('button', { name: 'Edit', exact: true }).click();
        await page.locator('#offline-toggle').uncheck();
        await page.getByRole('button', { name: 'Review access', exact: true }).click();
        expect(await page.locator('#review-stage').textContent()).not.toContain('offline_access');
      } finally {
        await page.close();
      }
    });
  }

});
