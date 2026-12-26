// @ts-check
import { test, expect } from '@playwright/test';
import { faintText, layoutFaults } from './helpers/readable.js';

/**
 * The four tabs on a phone, in both themes, in each of the states a season puts
 * them in: everything on them can be read and nothing is cut off.
 *
 * phone-small-dialogs.spec.js does the same for what opens over them.
 */
const NAMES = ['Maximiliano Fernandez-Garcia', 'Brady Kim', 'Henry Lee', 'Olivia Nakamura', 'Kai', 'Noah Smith',
  'Ava Johnson', 'Liam Brown', 'Emma Davis', 'Lucas Wong', 'Mia Chen', 'Ethan Park', 'Sofia Reyes'];
const STATES = [
  { isCaptain: true, overallRating: 3 }, { status: 'absent' }, { status: 'injured' }, { noKeeper: true, mustRest: true },
];
const SLOTS = ['Keeper', 'Left Back', 'Right Back', 'Left Wing', 'Center Mid', 'Right Wing', 'Striker'];
const LINEUP = [1, 2, 3, 4].map((quarter) => ({
  quarter, positions: Object.fromEntries(SLOTS.map((p, i) => [p, NAMES[i]])),
}));
// The first player has been up front more than anywhere, so the heatmap has a zone of each strength
const GAMES = [1, 2].map((n) => ({
  id: `g${n}`, name: 'vs Kapiolani Thunderbolts Academy Select (3-2)', date: `2026-09-0${n}`, notes: 'Good passing', lineup: LINEUP,
  settings: { ageDivision: '10U', formation: '2-3-1', fieldPlayers: 7 }, captains: [NAMES[0]],
  players: NAMES.map((name, i) => ({
    name, status: i === 1 && n === 1 ? 'absent' : 'available', isCaptain: i === 0,
    quartersPlayed: i === 1 && n === 1 ? [] : [1, 2, 3, 4], quartersSitting: [], goalieQuarter: i === 0 ? 1 : null,
    offensiveQuarters: i === 0 ? 3 : 2, defensiveQuarters: i === 0 ? 1 : 2,
    positionsPlayed: i === 0
      ? [{ quarter: 1, position: 'Keeper' }, { quarter: 2, position: 'Striker' }, { quarter: 3, position: 'Striker' }, { quarter: 4, position: 'Striker' }]
      : [{ quarter: 1, position: 'Left Back' }, { quarter: 2, position: 'Left Back' }, { quarter: 3, position: 'Center Mid' }, { quarter: 4, position: 'Striker' }],
  })),
}));
const DUTIES = { snackParent: 'Fernandez-Garcia Family', fruitParent: NAMES[1], refereeDuty: 'Nakamura Family', fieldSetup: 'Kim Family' };
const MATCH = {
  opponent: 'Kapiolani Thunderbolts Academy Select', gameTime: '09:00', homeAway: 'home',
  location: 'Kapiolani Regional Park Field 4', jerseyColor: 'Royal Blue', status: 'upcoming', notes: 'Bring both kits',
};
const FIXTURES = [
  { ...MATCH, id: 'f1', gameDate: '2027-03-06' },
  { ...MATCH, ...DUTIES, id: 'f2', gameDate: '2027-03-13', homeAway: 'away' },
  { ...MATCH, ...DUTIES, id: 'f3', gameDate: '2026-09-05', status: 'completed' },
  { ...MATCH, ...DUTIES, id: 'f4', gameDate: '2027-03-20', status: 'canceled' },
];

async function open(page, theme, { empty = false } = {}) {
  await page.addInitScript((chosen) => {
    localStorage.setItem('ayso_theme', chosen);
    localStorage.setItem('ayso_migration_status', 'completed');
  }, theme);
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data, extra = {}) => route.fulfill({
      status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data, ...extra }),
    });
    if (path === '/api/auth/me') return ok({ id: 'u1', email: 'coach@example.com', displayName: NAMES[0] });
    if (path === '/api/csrf-token') return ok(null, { token: 't' });
    if (path === '/api/teams') return ok([{ id: 'team-1', name: 'Honolulu Lightning Strikers 2016 G', role: 'owner', ageDivision: '10U' }]);
    if (path === '/api/settings') return ok({ default_team_id: 'team-1' });
    if (path.endsWith('/players')) {
      return ok(empty ? [] : NAMES.map((name, i) => ({ id: `p${i}`, name, number: i + 1, status: 'available', ...STATES[i] })), { version: 1 });
    }
    if (path.endsWith('/games')) return ok(empty ? [] : GAMES);
    if (path.endsWith('/fixtures')) return ok(empty ? [] : FIXTURES);
    return ok({});
  });
  await page.goto('/');
  if (!empty) await expect(page.locator('#playerList [aria-label="Brady Kim"]').first()).toBeAttached();
}

const tab = (name) => (page) => page.click(`#${name}-tab-btn`);
const generate = async (page) => {
  await page.click('#generateLineup');
  await expect(page.locator('#lineupGrid')).toBeVisible();
  await page.locator('[data-action="toggleActions"]').click();
};
const schedule = (filter) => async (page) => {
  await tab('schedule')(page);
  await page.getByRole('button', { name: new RegExp(`^${filter} \\(`) }).click();
};

const SCREENS = {
  'an empty lineup': { empty: true, open: tab('roster') },
  'an empty season': { empty: true, open: tab('season') },
  'an empty schedule': { empty: true, open: tab('schedule') },
  'an empty evaluation': { empty: true, open: tab('evaluation') },
  'a generated lineup': { open: generate },
  'the lineup beside the pitch': {
    open: async (page) => { await generate(page); await page.getByRole('button', { name: 'Combined' }).click(); },
  },
  'the season': { open: tab('season') },
  'the schedule': { open: schedule('All') },
  'the volunteer duties': {
    open: async (page) => { await tab('schedule')(page); await page.getByRole('button', { name: /Volunteer Duty Matrix/ }).click(); },
  },
  'the evaluation': { open: tab('evaluation') },
};

test.use({ serviceWorkers: 'block' });

for (const theme of ['light', 'dark']) {
  for (const width of [390, 360]) {
    test.describe(`${theme}, ${width}px wide`, () => {
      test.use({ viewport: { width, height: 844 } });

      for (const [what, screen] of Object.entries(SCREENS)) {
        test(`${what} fits and can be read`, async ({ page }) => {
          await open(page, theme, screen);
          await screen.open(page);
          // Off whatever was last clicked: a phone has no hover
          await page.mouse.move(0, 0);
          const main = page.locator('#root');
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await page.evaluate(() => Promise.all(document.getAnimations()
            .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))));
          expect.soft(await main.evaluate(layoutFaults, { page: true })).toEqual([]);
          expect(await main.evaluate(faintText)).toEqual([]);
        });
      }
    });
  }
}

test.describe('what is wider than a phone scrolls instead of squashing', () => {
  test.use({ viewport: { width: 360, height: 844 } });

  test('every player in the heatmap can be reached', async ({ page }) => {
    await open(page, 'light');
    await tab('season')(page);
    const last = page.locator('#playerDevelopmentHeatmap').getByRole('button', { name: NAMES[NAMES.length - 1] });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport({ ratio: 0.95 });
    await last.click();
    await expect(page.locator('#playerDevelopmentHeatmap')).toContainText(`${NAMES[NAMES.length - 1]} `);
  });

  test('the volunteer table keeps each family to a line per match', async ({ page }) => {
    await open(page, 'light');
    await SCREENS['the volunteer duties'].open(page);
    const table = page.locator('#volunteerDutyTable');
    // The last column was squeezed to a word a line once
    const tallest = await table.locator('tbody tr').evaluateAll((rows) => Math.max(...rows.map((r) => r.getBoundingClientRect().height)));
    expect(tallest).toBeLessThan(90);
    const scrolls = await table.locator('[data-radix-scroll-area-viewport]')
      .evaluate((v) => v.scrollWidth > v.clientWidth && getComputedStyle(v).overflowX);
    expect(scrolls).toBe('scroll');
  });

  test('the player summary keeps each player to a short row', async ({ page }) => {
    await open(page, 'light');
    await generate(page);
    const rows = page.locator('#lineupDisplay [data-radix-scroll-area-viewport] tbody tr');
    await expect(rows.first()).toBeAttached();
    expect(await rows.evaluateAll((all) => Math.max(...all.map((r) => r.getBoundingClientRect().height)))).toBeLessThan(90);
  });
});
