import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { loginAs } from '../helpers/auth';
import { shoot } from './capture';
import {
  ensureGymFixture,
  ensureUnclaimedGym,
  lightFixtureClimbs,
  FIXTURE_GYM,
  UNCLAIMED_GYM,
  type GymFixture,
} from './gym-fixture';

/**
 * Captures the gym-admin screenshots on docs.boardsesh.com's gym help pages
 * (help/claim-your-gym, help/gym-boards, help/gym-wall-displays,
 * help/run-your-gym). Run it after a change to the Manage gym screens:
 *
 *   vp run help:gym-shots
 *
 * Each test writes packages/docs/media/images/help/gym/<name>.webp. Runbook:
 * docs/operations/docs-site.md, "Gym admin screenshots".
 */

test.describe.configure({ mode: 'serial' });

let fixture: GymFixture;

// One sign-in for the whole run; every test reuses its cookies.
const SIGNED_IN_STATE = join(tmpdir(), 'boardsesh-help-gym-shots-auth.json');
test.use({ storageState: SIGNED_IN_STATE });

async function signIn(browser: Browser): Promise<Page> {
  const page = await browser.newPage();
  // The saved state from an earlier run may still be signed in: the login page
  // then sends us straight on. The first sign-in on a cold dev server can also
  // abort while `/` compiles, so give it three tries.
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto('/auth/login');
      if (
        !(await page
          .getByLabel('Email')
          .isVisible({ timeout: 5_000 })
          .catch(() => false))
      ) {
        return page;
      }
      await loginAs(page, '/');
      return page;
    } catch (error) {
      if (attempt === 3) {
        throw error;
      }
    }
  }
}

/** Rewrites every kiosk's liveness in the manage list, so the chip shows one fixed state. */
async function pinKioskLiveness(page: Page, lastSeenAt: string): Promise<void> {
  await page.route('**/graphql', async (route) => {
    const body = route.request().postData() ?? '';
    if (route.request().method() !== 'POST' || !body.includes('GetGymKiosks')) {
      return route.continue();
    }
    const response = await route.fetch();
    const answer = (await response.json()) as { data?: { gymKiosks?: Array<{ lastSeenAt: string | null }> } };
    for (const kiosk of answer.data?.gymKiosks ?? []) {
      kiosk.lastSeenAt = lastSeenAt;
    }
    await route.fulfill({ response, json: answer });
  });
}

function section(page: Page, heading: string) {
  // The editor's sections are a heading followed by its controls, in one Box.
  return page.getByText(heading, { exact: true }).locator('xpath=..');
}

/** The manage screen under the site header: title, tabs and the open tab. */
function manageRegion(page: Page) {
  const backLink = page.getByRole('link', { name: 'Back to gym page' });
  return { region: backLink.locator('xpath=ancestor::*[contains(@class,"MuiContainer-root")][1]'), top: backLink };
}

async function openManage(page: Page, tab?: string): Promise<void> {
  await page.goto(`/gym/${fixture.gymSlug}/manage${tab ? `?tab=${tab}` : ''}`);
  await expect(page.getByRole('tab', { name: 'Overview' })).toBeVisible();
  await page.waitForLoadState('networkidle');
}

test.beforeAll(async ({ browser }) => {
  const page = await signIn(browser);
  await page.context().storageState({ path: SIGNED_IN_STATE });
  fixture = await ensureGymFixture(page);
  await ensureUnclaimedGym();
  await lightFixtureClimbs(fixture.boardUuids);
  await page.close();
});

test('the wall display on a TV', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/kiosk/${fixture.gymSlug}/${fixture.kioskSlug}`);
  await expect(page.getByText(FIXTURE_GYM.name).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await shoot(page, 'kiosk-tv');
});

test('Kiosks tab, new display and the editor', async ({ page }) => {
  await pinKioskLiveness(page, new Date().toISOString());
  await openManage(page, 'kiosks');
  await expect(page.getByText('Live', { exact: true })).toBeVisible();
  await shoot(page, 'kiosks-tab', { ...manageRegion(page), maxHeight: 440 });

  await page.getByRole('button', { name: 'New kiosk' }).click();
  const createDialog = page.getByRole('dialog');
  await expect(createDialog).toBeVisible();
  await shoot(page, 'kiosk-create', { target: createDialog });
  await createDialog.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
  await expect(page.getByText('Boards on this screen', { exact: true })).toBeVisible();
  await expect(page.getByText('Slot 1', { exact: true }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await shoot(page, 'kiosk-editor-boards', { target: section(page, 'Boards on this screen') });
  await shoot(page, 'kiosk-editor-leaderboard', { target: section(page, 'Leaderboard rail') });
  await shoot(page, 'kiosk-preview', { target: section(page, 'Live preview') });

  await page.getByRole('button', { name: /embed/i }).first().click();
  const embedDialog = page.getByRole('dialog');
  await expect(embedDialog).toBeVisible();
  await shoot(page, 'embed-code', { target: embedDialog });
});

test('a screen that stopped checking in', async ({ page }) => {
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  await pinKioskLiveness(page, threeDaysAgo);
  await openManage(page, 'kiosks');
  await page.getByRole('button', { name: 'Reinstall on TV' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Get this screen back up')).toBeVisible();
  await shoot(page, 'kiosk-tv-qr', { target: dialog });
});

test('Manage gym tabs', async ({ page }) => {
  await openManage(page);
  await shoot(page, 'manage-overview', { ...manageRegion(page) });

  for (const [tab, shot] of [
    ['profile', 'profile-tab'],
    ['branding', 'branding-tab'],
    ['members', 'members-tab'],
    ['comments', 'comments-tab'],
    ['insights', 'insights-tab'],
    ['boards', 'boards-tab'],
  ] as const) {
    await openManage(page, tab);
    await shoot(page, shot, { ...manageRegion(page) });
  }

  const nearby = page.getByText('Boards near your gym', { exact: true }).first();
  await nearby.scrollIntoViewIfNeeded();
  await shoot(page, 'boards-nearby', { region: manageRegion(page).region, top: nearby, maxHeight: 160 });
});

test('claiming a gym', async ({ page }) => {
  await page.goto(`/gym/${UNCLAIMED_GYM.slug}`);
  await expect(page.getByRole('heading', { name: UNCLAIMED_GYM.name }).first()).toBeVisible();
  await page.waitForLoadState('networkidle');
  await shoot(page, 'gym-page-claim');

  await page
    .getByRole('link', { name: /claim/i })
    .or(page.getByRole('button', { name: /claim/i }))
    .first()
    .click();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('button', { name: 'Request review' })).toBeVisible();
  await shoot(page, 'claim-form');
});
