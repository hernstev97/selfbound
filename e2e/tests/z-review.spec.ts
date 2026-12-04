// Acceptance areas per team (SELF-117): independent Decisions & Testing toggles in Team Settings
// and via MCP, Decisions Desktop + Mobile + Keyboard + Lightbox, and Testing protocol Desktop +
// Mobile + Keyboard + test steps + screenshots + Approve / Needs rework / Skip.
// File name starts with "z-" so it runs at the end and its dedicated team REV does not affect other specs.
import { expect, test } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { agentCall, api, backend, open, settled, uploadImage } from '../support/helpers.ts';

function png(width: number, height: number, rgb: [number, number, number]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) raw.set(rgb, y * (width * 3 + 1) + 1 + x * 3);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

let shotUrl: string;
let decShotUrl: string;

async function makeTeam(key: string, name: string, features?: { decisions?: boolean; testing?: boolean }) {
  const client = backend();
  const created = await client.mutation(api.teams.create, { key, name, hue: 195 });
  await client.mutation(api.projects.create, { teamId: created.teamId as never, name: 'Release 1.0', state: 'active' });
  if (features?.decisions || features?.testing) {
    await agentCall('update_team_features', { team: key, ...(features.decisions ? { decisions: true } : {}), ...(features.testing ? { testing: true } : {}) });
  }
  return created.teamId;
}

test.beforeAll(async () => {
  shotUrl = await uploadImage(png(160, 100, [52, 130, 196]));
  decShotUrl = await uploadImage(png(180, 110, [110, 82, 196]));
});

test('Team settings toggles Decisions and Testing independently and updates sidebar', async ({ page }) => {
  await makeTeam('REVT', 'Review Toggles');
  await open(page, '/team/REVT');
  // Off by default: neither appears in the sidebar.
  await expect(page.getByTestId('nav-team-REVT-decisions')).toHaveCount(0);
  await expect(page.getByTestId('nav-team-REVT-testing')).toHaveCount(0);

  await page.goto('/settings/teams/REVT');
  await expect(page.getByTestId('team-acceptance')).toBeVisible();
  const decToggle = page.getByTestId('team-decisions-on');
  const tstToggle = page.getByTestId('team-testing-on');
  await expect(decToggle).toHaveAttribute('aria-checked', 'false');
  await expect(tstToggle).toHaveAttribute('aria-checked', 'false');

  // Turn on Decisions only.
  await decToggle.click();
  await expect(decToggle).toHaveAttribute('aria-checked', 'true');
  await settled(page);

  await page.goto('/team/REVT');
  await expect(page.getByTestId('nav-team-REVT-decisions')).toBeVisible();
  await expect(page.getByTestId('nav-team-REVT-testing')).toHaveCount(0);

  // Enable Testing via MCP too.
  await agentCall('update_team_features', { team: 'REVT', testing: true });
  await expect(page.getByTestId('nav-team-REVT-testing')).toBeVisible();
});

test('Decisions: Desktop keyboard navigation, Lightbox, confirm, reopen, dismiss, and MCP readback', async ({ page }) => {
  await makeTeam('REVD', 'Review Decisions', { decisions: true });
  // Seed two decisions via MCP (one with screenshot).
  const d1 = await agentCall('create_decision', {
    requestId: 'e2e-dec-0001',
    team: 'REVD',
    title: 'Which navigation style on mobile?',
    context: `Two prototypes compared:\n\n![Mobile nav mockup](${decShotUrl})`,
    options: [
      { label: 'Floating pill bar', description: 'Matches existing MobileBar', recommended: true },
      { label: 'Edge-to-edge footer', description: 'Classic native tab bar' },
    ],
    project: 'Release 1.0',
  });
  const d1Id = JSON.parse(d1!.content![0]!.text).id as string;

  await agentCall('create_decision', {
    requestId: 'e2e-dec-0002',
    team: 'REVD',
    title: 'Default sort order for audit log?',
    options: [
      { label: 'Newest first' },
      { label: 'Oldest first' },
    ],
  });

  await open(page, '/team/REVD');
  await expect(page.getByTestId('nav-team-REVD-decisions-count')).toHaveText('2');
  await page.keyboard.press('g');
  await page.keyboard.press('d');
  await expect(page).toHaveURL(/\/team\/REVD\/decisions$/);
  await expect(page.getByTestId('decisions-page')).toBeVisible();
  await expect(page.getByTestId('decision-row')).toHaveCount(2);

  // Navigate to the decision with screenshot and open Lightbox.
  await page.getByTestId('decision-row').filter({ hasText: 'Which navigation style on mobile?' }).click();
  await expect(page.getByTestId('decision-title')).toHaveText('Which navigation style on mobile?');
  const img = page.getByTestId('decision-context').locator('img').first();
  await expect(img).toBeVisible();
  await img.click();
  await expect(page.getByTestId('image-viewer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('image-viewer')).toHaveCount(0);

  // Pick option 1 with keyboard, add a note, confirm via button (or Enter after blur).
  await page.keyboard.press('1');
  await expect(page.getByTestId('decision-option').first()).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('decision-note').fill('Feels fast and familiar.');
  await page.getByTestId('decision-note').blur();
  await page.keyboard.press('Enter');
  await settled(page);

  // One open decision remains; agent reads back the chosen option and note via MCP.
  await expect(page.getByTestId('decision-row')).toHaveCount(1);
  const readBack = await agentCall('get_decision', { id: d1Id });
  const parsed = JSON.parse(readBack!.content![0]!.text);
  expect(parsed).toMatchObject({ status: 'decided', chosenOptionId: 'A', note: 'Feels fast and familiar.' });

  // Switch to Decided tab, verify outcome, then reopen with R.
  await page.getByTestId('decisions-filter-decided').click();
  await expect(page.getByTestId('decision-outcome-answer')).toContainText('Floating pill bar');
  await page.keyboard.press('r');
  await settled(page);
  await page.getByTestId('decisions-filter-open').click();
  await expect(page.getByTestId('decision-row')).toHaveCount(2);

  // Create a new decision from the UI with N.
  await page.keyboard.press('n');
  await expect(page.getByTestId('decision-create-dialog')).toBeVisible();
  await page.getByTestId('decision-create-title').fill('Keep dark mode as default?');
  await page.getByTestId('decision-option-label-0').fill('Yes, dark default');
  await page.getByTestId('decision-option-label-1').fill('Follow system');
  await page.getByTestId('decision-create-submit').click();
  await settled(page);
  await expect(page.getByTestId('decision-row')).toHaveCount(3);

  // Dismiss current decision with D.
  await page.keyboard.press('d');
  await settled(page);
  await expect(page.getByTestId('decision-row')).toHaveCount(2);
});

test('Testing protocol: test steps, Lightbox, Skip, Needs rework, Approve and fallback issue', async ({ page }) => {
  await makeTeam('REVQ', 'Review Testing', { testing: true });
  // Agent creates 3 in_review issues: 1 with test steps + screenshot, 1 legacy without steps, 1 for skip/approve.
  await agentCall('create_issues', {
    requestId: 'e2e-tst-0001',
    issues: [
      {
        team: 'REVQ',
        title: 'Verify checkout banner',
        status: 'in_review',
        priority: 'high',
        project: 'Release 1.0',
        testSteps: ['Banner renders above fold', 'Dismiss button persists choice'],
        testingNotes: `Captured banner:\n\n![Checkout banner](${shotUrl})`,
      },
      {
        team: 'REVQ',
        title: 'Legacy issue without test steps',
        status: 'in_review',
        priority: 'medium',
        description: `Plain issue description with screenshot.\n\n![Legacy shot](${shotUrl})`,
      },
      {
        team: 'REVQ',
        title: 'Quick smoke check',
        status: 'in_review',
        priority: 'low',
      },
    ],
  });

  await open(page, '/team/REVQ');
  await expect(page.getByTestId('nav-team-REVQ-testing-count')).toHaveText('3');
  await page.keyboard.press('g');
  await page.keyboard.press('q');
  await expect(page).toHaveURL(/\/team\/REVQ\/testing$/);
  await expect(page.getByTestId('testing-page')).toBeVisible();
  await expect(page.getByTestId('testing-progress')).toContainText('0 checked · 3 remaining');

  // First issue has structured steps + screenshot gallery.
  await expect(page.getByTestId('testing-issue-title')).toHaveText('Verify checkout banner');
  const firstStep = page.getByTestId('testing-step').first();
  await firstStep.click();
  await expect(firstStep).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('testing-steps-count')).toHaveText('1 / 2 done');
  await settled(page);

  // Step state persists across reload.
  await page.reload();
  await expect(page.getByTestId('testing-page')).toBeVisible();
  await expect(page.getByTestId('testing-step').first()).toHaveAttribute('aria-checked', 'true');

  // Screenshot gallery opens Lightbox cleanly.
  await page.getByTestId('testing-screenshot').first().click();
  await expect(page.getByTestId('image-viewer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('image-viewer')).toHaveCount(0);

  // Press 3 (Skip): moves "Verify checkout banner" to the end (Skipped group) and advances to legacy issue.
  await page.keyboard.press('3');
  await expect(page.getByTestId('testing-issue-title')).toHaveText('Legacy issue without test steps');
  await expect(page.getByTestId('testing-description')).toContainText('No structured test steps');
  await expect(page.getByTestId('testing-row').last()).toHaveAttribute('data-skipped', '1');

  // Press 1 (Approve) on legacy issue: moves to done, progress updates to 1 checked · 2 remaining.
  await page.keyboard.press('1');
  await settled(page);
  await expect(page.getByTestId('testing-progress')).toContainText('1 checked · 2 remaining');

  // Press 2 (Needs rework) on current issue: opens focused note textarea, posts warning comment, moves to todo.
  const reworkKey = await page.getByTestId('testing-issue-key').innerText();
  await page.keyboard.press('2');
  await expect(page.getByTestId('testing-rework-panel')).toBeVisible();
  const noteBox = page.getByTestId('testing-rework-note');
  await expect(noteBox).toBeFocused();
  await noteBox.fill('Focus ring disappears on dark theme.');
  await page.getByTestId('testing-rework-submit').click();
  await settled(page);
  await expect(page.getByTestId('testing-progress')).toContainText('2 checked · 1 remaining');

  // Verify via MCP that the reworked issue is now todo and carries the warning comment.
  const got = await agentCall('get_issue', { identifier: reworkKey.trim() });
  const issueDoc = JSON.parse(got!.content![0]!.text);
  expect(issueDoc.statusType).toBe('unstarted');
  expect(issueDoc.comments.at(-1).body).toContain('[!WARNING] Needs rework (Testing protocol)');
  expect(issueDoc.comments.at(-1).body).toContain('Focus ring disappears on dark theme.');
});

test('Mobile viewport (390×844): Decisions and Testing 2-layer touch flow without horizontal overflow', async ({ page }) => {
  await makeTeam('REVM', 'Review Mobile', { decisions: true, testing: true });
  await agentCall('create_decision', {
    requestId: 'e2e-mob-dec-1',
    team: 'REVM',
    title: 'Confirm mobile spacing?',
    options: [{ label: 'Compact' }, { label: 'Roomy' }],
  });
  await agentCall('create_issues', {
    requestId: 'e2e-mob-tst-1',
    issues: [{ team: 'REVM', title: 'Mobile banner smoke check', status: 'in_review', testSteps: ['Renders without overflow'] }],
  });

  await page.setViewportSize({ width: 390, height: 844 });

  // Decisions mobile flow.
  await open(page, '/team/REVM');
  await page.goto('/team/REVM/decisions');
  await expect(page.getByTestId('decisions-page')).toHaveAttribute('data-layer', 'list');
  const decOverflowList = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(decOverflowList).toBe(false);

  await page.getByTestId('decision-row').first().click();
  await expect(page.getByTestId('decisions-page')).toHaveAttribute('data-layer', 'detail');
  await expect(page.getByTestId('decisions-back')).toBeVisible();
  const decOverflowDetail = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(decOverflowDetail).toBe(false);

  await page.getByTestId('decision-option').first().click();
  await page.getByTestId('decision-confirm').click();
  await settled(page);

  // Testing mobile flow.
  await page.goto('/team/REVM/testing');
  await expect(page.getByTestId('testing-page')).toHaveAttribute('data-layer', 'list');
  await page.getByTestId('testing-row').first().click();
  await expect(page.getByTestId('testing-page')).toHaveAttribute('data-layer', 'detail');
  await expect(page.getByTestId('testing-back')).toBeVisible();
  const tstOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(tstOverflow).toBe(false);

  await page.getByTestId('testing-approve').click();
  await settled(page);
  await expect(page.getByTestId('testing-queue-empty')).toBeVisible();
});
