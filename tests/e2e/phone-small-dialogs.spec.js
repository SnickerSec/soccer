// @ts-check
import { test, expect } from '@playwright/test';
import { faintText, layoutFaults } from './helpers/readable.js';

/**
 * Every smaller dialog, on a phone, with the long names a real team has.
 *
 * phone-dialogs.spec.js covers the roster and the live match. These are the
 * rest: nothing in them may be pushed past the edge, cut off where it cannot
 * be scrolled to, or laid over another control. And in both themes, everything
 * in them has to be readable: light is the one a coach uses in the sun.
 */
const LONG_TEAM = 'Honolulu Lightning Strikers Football Club 2016 G';
const LONG_NAME = 'Maximiliano Fernandez-Garcia';
const NAMES = [LONG_NAME, 'Brady Kim', 'Henry Lee', 'Olivia Nakamura', 'Kai', 'Noah Smith',
  'Ava Johnson', 'Liam Brown', 'Emma Davis', 'Lucas Wong', 'Mia Chen', 'Ethan Park', 'Sofia Reyes'];
// One of each way a roster row can look
const STATES = [
  { isCaptain: true, overallRating: 3 }, { status: 'absent' }, { status: 'injured' }, { noKeeper: true, mustRest: true },
];
const TEAM = { id: 'team-1', name: LONG_TEAM, role: 'owner', ageDivision: '10U' };
const GAME = {
  id: 'g1', name: 'vs Kapiolani Thunderbolts Academy Select (3-2)', date: '2026-09-05', notes: '',
  lineup: [1, 2, 3, 4].map((quarter) => ({
    quarter,
    positions: Object.fromEntries(
      ['Keeper', 'Left Back', 'Right Back', 'Left Wing', 'Center Mid', 'Right Wing', 'Striker'].map((p, i) => [p, NAMES[i]])
    ),
  })),
  settings: { ageDivision: '10U', formation: '2-3-1', fieldPlayers: 7 },
  players: NAMES.map((name) => ({ name, status: 'available' })), captains: [LONG_NAME],
};
const FIXTURE = {
  id: 'f1', opponent: 'Kapiolani Thunderbolts Academy Select', gameDate: '2027-03-06', gameTime: '09:00',
  homeAway: 'home', location: 'Kapiolani Regional Park Field 4', status: 'upcoming',
};

async function open(page, url = '/', theme = 'dark') {
  await page.addInitScript((chosen) => {
    localStorage.setItem('ayso_theme', chosen);
    localStorage.setItem('ayso_migration_status', 'completed');
    localStorage.setItem('ayso_custom_formations', localStorage.getItem('ayso_custom_formations') || '[]');
  }, theme);
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data, extra = {}) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, ...extra }),
    });
    if (path === '/api/auth/me') return ok({ id: 'u1', email: 'maximiliano.fernandez-garcia@example.com', displayName: LONG_NAME });
    if (path === '/api/csrf-token') return ok(null, { token: 't' });
    if (path === '/api/teams') return ok([TEAM, { ...TEAM, id: 'team-2', name: 'Tigers', role: 'coach' }]);
    if (path === '/api/settings') return ok({ default_team_id: TEAM.id });
    if (path.startsWith('/api/invites/')) {
      return ok({ teamName: LONG_TEAM, role: 'coach', invitedBy: LONG_NAME, expiresAt: '2027-01-01' });
    }
    if (/\/invites?$/.test(path)) return ok({ inviteUrl: `https://example.com/?invite=${'a'.repeat(48)}`, token: 'a'.repeat(48) });
    if (path.endsWith('/members')) {
      return ok([
        { id: 'm1', userId: 'u1', displayName: LONG_NAME, email: 'a@example.com', role: 'owner', joinedAt: '2026-01-01' },
        { id: 'm2', userId: 'u2', displayName: 'maximiliano.fernandez-garcia@honolulustrikers.example.com', role: 'coach', joinedAt: '2026-01-01' },
        { id: 'm3', userId: 'u3', displayName: 'Second Owner', role: 'owner', joinedAt: '2026-01-01' },
      ]);
    }
    if (path.endsWith('/players')) {
      return ok(NAMES.map((name, i) => ({ id: `p${i}`, name, number: i + 1, status: 'available', ...STATES[i] })), { version: 1 });
    }
    if (path.endsWith('/games')) return ok([GAME]);
    if (path.endsWith('/fixtures')) return ok([FIXTURE]);
    return ok({});
  });
  await page.goto(url);
  await expect(page.locator('#playerList [aria-label="Brady Kim"]').first()).toBeAttached();
}

const upload = (page, id, name, text) => page.locator(id).setInputFiles({
  name, mimeType: 'text/csv', buffer: Buffer.from(text),
});
const team = (page) => page.evaluate(() => window.lineupGenerator.showTeamModal());
const teamDetails = async (page) => {
  await team(page);
  await page.getByTitle('Team settings & members').first().click();
  await expect(page.getByText('Second Owner')).toBeVisible();
};

const DIALOGS = {
  'invitation': { url: '/?invite=abc', open: async (page) => { await page.locator('#acceptInvite').waitFor(); } },
  'team list': { open: team },
  'new team': { open: async (page) => { await team(page); await page.click('#createTeamBtn'); } },
  'team members and invite link': {
    open: async (page) => {
      await teamDetails(page);
      await page.click('#generateInviteLink');
      await page.locator('#inviteLinkInput').waitFor();
    },
  },
  'delete team confirmation': {
    root: '[role="alertdialog"]',
    open: async (page) => { await teamDetails(page); await page.click('#deleteTeamBtn'); },
  },
  'clear history confirmation': {
    root: '[role="alertdialog"]',
    open: async (page) => { await page.click('#season-tab-btn'); await page.click('#clearSeasonHistory'); },
  },
  'account menu': { root: '#accountPanel', open: (page) => page.click('#accountTrigger') },
  'custom formation': {
    open: async (page) => {
      await page.click('#openCustomFormation');
      await page.fill('#customFormName', 'Defensive diamond with a holding midfielder');
      await page.click('#saveCustomFormation');
      await expect(page.locator('#customFormationModal')).toBeHidden();
      await page.click('#openCustomFormation');
      await expect(page.getByText(/Saved Custom Formations/)).toBeAttached();
    },
  },
  'player ratings': { root: '.rating-dialog', open: (page) => page.locator('#playerList .player-rating-btn').first().click() },
  'roster import': {
    open: (page) => upload(page, '#fileInput', 'r.csv',
      `First Name,Last Name,Jersey,Position,Status,Rating\nMaximiliano,Fernandez-Garcia,10,Midfield,Active,4\nLuke,Shaw,23,Defense,Active,3`),
  },
  'schedule import': {
    open: async (page) => {
      await page.click('#schedule-tab-btn');
      await upload(page, '#scheduleFileInput', 's.csv',
        'Date,Time,Opponent,Home/Away,Location / Field\n2027-04-03,10:00,Kapiolani Thunderbolts Academy Select,Away,Kapiolani Regional Park Field 4');
    },
  },
  'edit match': {
    open: async (page) => {
      await page.click('#schedule-tab-btn');
      await page.locator('#schedule-tab').getByRole('button', { name: /edit/i }).first().click();
    },
  },
  'game notes': {
    root: 'dialog[open]',
    open: async (page) => { await page.click('#season-tab-btn'); await page.click('[data-action="notes-game"]'); },
  },
  'edit game': {
    open: async (page) => { await page.click('#season-tab-btn'); await page.locator('[data-action="view-game"]').first().click(); },
  },
  'season roster': {
    open: async (page) => { await page.click('#season-tab-btn'); await page.getByRole('button', { name: /roster/i }).first().click(); },
  },
  'save game': {
    open: async (page) => { await page.click('#generateLineup'); await page.locator('.action-buttons-inline [data-action="saveGame"]').click(); },
  },
  'live match': {
    open: async (page) => {
      await page.click('#generateLineup');
      await page.getByRole('button', { name: /live match/i }).first().click();
      await page.getByRole('dialog').locator('[role="button"]', { hasText: 'Striker:' }).click();
      await page.getByText('Sub for:').waitFor();
    },
  },
  'load game': {
    open: (page) => page.getByRole('button', { name: 'Load Saved Game' }).click(),
  },
};

test.use({ serviceWorkers: 'block' });

for (const theme of ['light', 'dark']) {
  for (const width of [390, 360]) {
    test.describe(`${theme}, ${width}px wide`, () => {
      test.use({ viewport: { width, height: width === 390 ? 844 : 740 } });

      for (const [what, dialog] of Object.entries(DIALOGS)) {
        test(`${what} fits and can be read`, async ({ page }) => {
          await open(page, dialog.url, theme);
          await dialog.open(page);
          const root = page.locator(dialog.root || '[role="dialog"]').last();
          await expect(root).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          // Dialogs scale up as they open, and some fade in with their backdrop,
          // which is outside them
          await page.evaluate(() => Promise.all(document.getAnimations()
            .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
          expect.soft(await root.evaluate(layoutFaults)).toEqual([]);
          expect(await root.evaluate(faintText)).toEqual([]);
        });
      }
    });
  }
}

test('an invitation names the team and who sent it', async ({ page }) => {
  await open(page, '/?invite=abc');
  await expect(page.locator('#inviteTeamName')).toHaveText(LONG_TEAM);
  await expect(page.locator('#inviteByName')).toHaveText(LONG_NAME);
});

test('the Players header keeps Create Team on screen when someone is absent', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await open(page);
  await expect(page.locator('#markAllAvailable')).toBeVisible();
  // The card clips what does not fit, and this row was one unwrapping line
  const spill = await page.locator('#rosterHeading').evaluate((h) => {
    const edge = h.closest('.overflow-hidden').getBoundingClientRect().right;
    return [...h.parentElement.querySelectorAll('button')]
      .filter((b) => b.getBoundingClientRect().right > edge).map((b) => b.id || b.textContent);
  });
  expect(spill).toEqual([]);
});
