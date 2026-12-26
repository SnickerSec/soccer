// @ts-check
import { test, expect } from '@playwright/test';

/**
 * Clearing the history and replacing the schedule reach the server.
 *
 * Both used to empty the screen and send nothing, so the next pull handed the
 * lot back. The server here keeps state, and each test reloads: only what the
 * server was actually told survives that.
 */
const TEAM = { id: 'team-1', name: 'Tigers', role: 'owner', ageDivision: '10U' };
const json = (body, status = 200) => ({
  status, contentType: 'application/json', body: JSON.stringify(body),
});

async function serve(page, { role = 'owner', refuseImport = false } = {}) {
  const server = {
    games: ['Lions', 'Bears'].map((n, i) => ({
      id: `g${i}`, name: `vs ${n}`, date: '2026-09-05', lineup: [], settings: {}, players: [], captains: [],
    })),
    fixtures: [{
      id: 'f1', opponent: 'Oldies', gameDate: '2027-03-06', gameTime: '09:00', homeAway: 'home', status: 'scheduled',
    }],
    gamePulls: 0,
    writes: [],
  };
  await page.route('**/api/**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const method = req.method();
    const ok = (data, extra = {}) => route.fulfill(json({ success: true, data, ...extra }));

    if (path === '/api/auth/me') return ok({ id: 'user-1', email: 'coach@example.com', displayName: 'Coach' });
    if (path === '/api/csrf-token') return route.fulfill(json({ token: 'test-token' }));
    if (path === '/api/teams') return ok([{ ...TEAM, role }]);
    if (path === '/api/settings') return ok({ default_team_id: TEAM.id });
    if (method !== 'GET') server.writes.push(`${method} ${path}`);
    if (path.endsWith('/players')) return ok([{ id: 'p1', name: 'Brady', number: 9, status: 'available' }], { version: 1 });
    if (method === 'DELETE') {
      const id = path.split('/').pop();
      server.games = server.games.filter((g) => g.id !== id);
      server.fixtures = server.fixtures.filter((f) => f.id !== id);
      return ok(null);
    }
    if (path.endsWith('/fixtures/bulk')) {
      if (refuseImport) return route.fulfill(json({ success: false, error: 'Bad schedule' }, 400));
      const added = req.postDataJSON().fixtures.map((f, i) => ({ ...f, id: `new-${i}` }));
      server.fixtures.push(...added);
      return ok(added);
    }
    if (path.endsWith('/fixtures')) return ok(server.fixtures);
    if (path.endsWith('/games')) {
      server.gamePulls++;
      return ok(server.games);
    }
    return ok({});
  });
  return server;
}

const stored = (page, key, field) => page.evaluate(
  ([k, f]) => JSON.parse(localStorage.getItem(k) || '[]').map((x) => x[f]), [key, field]
);
const history = (page) => stored(page, 'ayso_lineup_history', 'name');
const schedule = (page) => stored(page, 'ayso_schedule_fixtures', 'opponent');

/** Reload and wait for the pull that follows, which is what used to undo it. */
async function reloadAndPull(page, server) {
  const before = server.gamePulls;
  // Emptied first, so what is read afterwards can only have come from the pull
  await page.evaluate(() => {
    localStorage.removeItem('ayso_lineup_history');
    localStorage.removeItem('ayso_schedule_fixtures');
  });
  await page.reload();
  await expect.poll(() => server.gamePulls).toBeGreaterThan(before);
  await expect(page.locator('#playerList [aria-label="Brady"]').first()).toBeAttached();
}

test.use({ serviceWorkers: 'block' });

test.describe('Clearing the season history', () => {
  test('deletes the games from the team, so a reload does not bring them back', async ({ page }) => {
    const server = await serve(page);
    await page.goto('/');
    await expect.poll(() => history(page)).toEqual(['vs Lions', 'vs Bears']);

    await page.click('#season-tab-btn');
    await page.click('#clearSeasonHistory');
    await expect(page.getByRole('alertdialog')).toContainText('for every coach on the team');
    await page.getByRole('button', { name: 'Clear History' }).click();

    await expect.poll(() => server.games).toEqual([]);
    await reloadAndPull(page, server);
    await expect.poll(() => history(page)).toEqual([]);
  });

  test('a viewer is told they cannot, and nothing is sent', async ({ page }) => {
    const server = await serve(page, { role: 'viewer' });
    await page.goto('/');
    await expect.poll(() => history(page)).toHaveLength(2);

    await page.click('#season-tab-btn');
    await page.click('#clearSeasonHistory');
    await expect(page.getByText('Only a coach or owner can clear the season history')).toBeVisible();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    expect(server.writes.filter((w) => w.startsWith('DELETE'))).toEqual([]);
    expect(await history(page)).toHaveLength(2);
  });
});

test.describe('Replacing the schedule on import', () => {
  async function importReplacing(page) {
    await page.goto('/');
    await expect.poll(() => schedule(page)).toEqual(['Oldies']);
    await page.click('#schedule-tab-btn');
    await page.locator('#scheduleFileInput').setInputFiles({
      name: 'matches.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Date,Time,Opponent\n2027-04-03,10:00,Newbies\n'),
    });
    await page.click('input[name="scheduleImportMode"][value="replace"]');
    await page.click('#confirmScheduleImportBtn');
  }

  test('takes the old matches off the server', async ({ page }) => {
    const server = await serve(page);
    await importReplacing(page);

    await expect.poll(() => server.fixtures.map((f) => f.opponent)).toEqual(['Newbies']);
    // Uploaded first: a refusal must find the old schedule still there
    expect(server.writes.filter((w) => w.includes('fixtures'))).toEqual([
      'POST /api/teams/team-1/fixtures/bulk', 'DELETE /api/fixtures/f1',
    ]);
    await expect.poll(() => schedule(page)).toEqual(['Newbies']);
    await reloadAndPull(page, server);
    await expect.poll(() => schedule(page)).toEqual(['Newbies']);
  });

  test('keeps the old schedule when the server refuses the new one', async ({ page }) => {
    const server = await serve(page, { refuseImport: true });
    await importReplacing(page);

    await expect(page.getByText('Schedule not replaced: Bad schedule')).toBeVisible();
    await expect.poll(() => schedule(page)).toEqual(['Oldies']);
    expect(server.fixtures.map((f) => f.opponent)).toEqual(['Oldies']);
  });
});
