// @ts-check
import { test, expect } from '@playwright/test';

/**
 * "Copied" is said only once the browser has taken the text.
 *
 * Three of the four copy buttons asked for the write and said it had worked in
 * the same breath, so a coach whose browser refused pasted whatever was on the
 * clipboard before into the team chat.
 */
const USER = { id: 'u1', email: 'coach@example.com', displayName: 'Coach' };
const TEAM = { id: 'team-1', name: 'Tigers', role: 'owner', ageDivision: '10U' };
const FIXTURE = { id: 'f1', opponent: 'Hawks', gameDate: '2099-03-06', gameTime: '09:00', homeAway: 'home', status: 'upcoming' };

/** A clipboard whose answer the test gives; or, for 'missing', none at all. */
async function open(page, clipboard) {
  await page.addInitScript((missing) => {
    const w = /** @type {any} */ (window);
    const fake = { writeText: (text) => new Promise((resolve, reject) => { w.copy = { text, resolve, reject }; }) };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: missing ? undefined : fake });
    localStorage.setItem('ayso_migration_status', 'completed');
  }, clipboard === 'missing');
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data, extra = {}) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, ...extra }),
    });
    if (path === '/api/auth/me') return ok(USER);
    if (path === '/api/csrf-token') return ok(null, { token: 't' });
    if (path === '/api/teams') return ok([TEAM]);
    if (path === '/api/settings') return ok({ default_team_id: TEAM.id });
    if (/\/invites?$/.test(path)) return ok({ token: 'abc123' });
    if (path.endsWith('/members')) return ok([{ id: 'm1', userId: 'u1', displayName: 'Coach', role: 'owner' }]);
    if (path.endsWith('/players')) {
      return ok(['Ana', 'Ben', 'Cy', 'Dee', 'Eli', 'Flo', 'Gus', 'Hal', 'Ivy']
        .map((name, i) => ({ id: `p${i}`, name, number: i + 1, status: 'available' })), { version: 1 });
    }
    if (path.endsWith('/games')) return ok([]);
    if (path.endsWith('/fixtures')) return ok([FIXTURE]);
    return ok({});
  });
  await page.goto('/');
  await expect(page.locator('#playerList [aria-label="Ana"]').first()).toBeAttached();
}

const generate = async (page) => {
  await page.click('#generateLineup');
  await expect(page.locator('#lineupGrid')).toBeVisible();
  // On a phone these buttons are folded away until asked for
  const more = page.locator('[data-action="toggleActions"]');
  if (await more.isVisible()) await more.click();
  await expect(page.locator('#copyLineup')).toBeVisible();
};
const COPIES = {
  'the lineup': {
    ready: generate, click: (page) => page.click('#copyLineup'),
    text: 'Quarter 1', said: 'Lineup copied', refused: 'Could not copy the lineup. Export it as Text instead.',
  },
  'the share link': {
    ready: generate, click: (page) => page.click('#shareLineup'),
    text: '?lineup=', said: 'Share link copied', refused: 'Failed to copy share link',
  },
  'an invite link': {
    ready: async (page) => {
      await page.evaluate(() => /** @type {any} */ (window).lineupGenerator.showTeamModal());
      await page.getByTitle('Team settings & members').first().click();
      await page.click('#generateInviteLink');
      await page.locator('#inviteLinkInput').waitFor();
    },
    click: (page) => page.click('#copyInviteLink'),
    text: '/?invite=abc123', said: 'Invite link copied', refused: 'Could not copy the link. It is selected',
    // Left ready to copy by hand
    after: (page) => expect.poll(() => page.locator('#inviteLinkInput').evaluate((el) =>
      document.activeElement === el && el.value.slice(el.selectionStart, el.selectionEnd))).toContain('/?invite=abc123'),
  },
  'a match reminder': {
    ready: (page) => page.click('#schedule-tab-btn'),
    click: (page) => page.getByRole('button', { name: /^Copy parent reminder memo/ }).first().click(),
    text: 'Hawks', said: 'Match reminder memo copied', refused: 'Could not copy the match reminder',
  },
};

test.use({ serviceWorkers: 'block' });

const SCREENS = {
  'on a laptop': {},
  'on a phone': { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
};

for (const [where, screen] of Object.entries(SCREENS)) for (const [what, copy] of Object.entries(COPIES)) {
  test.describe(`copying ${what} ${where}`, () => {
    test.use(screen);

    test('says so once the browser has taken it, and not before', async ({ page }) => {
      await open(page, 'asked');
      await copy.ready(page);
      await copy.click(page);
      await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).copy?.text)).toContain(copy.text);
      await page.waitForTimeout(300);
      await expect(page.getByText(copy.said)).toHaveCount(0);

      await page.evaluate(() => /** @type {any} */ (window).copy.resolve());
      await expect(page.getByText(copy.said)).toBeVisible();
    });

    for (const clipboard of ['refused', 'missing']) {
      test(`says it failed when the clipboard is ${clipboard}`, async ({ page }) => {
        await open(page, clipboard);
        await copy.ready(page);
        await copy.click(page);
        if (clipboard === 'refused') {
          await page.waitForFunction(() => /** @type {any} */ (window).copy);
          await page.evaluate(() => /** @type {any} */ (window).copy.reject(new Error('NotAllowedError')));
        }
        await expect(page.getByText(copy.refused)).toBeVisible();
        await expect(page.getByText(copy.said)).toHaveCount(0);
        await copy.after?.(page);
      });
    }
  });
}
