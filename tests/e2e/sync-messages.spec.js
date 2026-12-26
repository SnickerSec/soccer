// @ts-check
import { test, expect } from '@playwright/test';

/** What the coach reads when a change does not reach the team. */
const json = (body, status = 200) => ({
  status, contentType: 'application/json', body: JSON.stringify(body),
});

async function deleteMatchAnswering(page, status, error) {
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const ok = (data, extra = {}) => route.fulfill(json({ success: true, data, ...extra }));
    if (path === '/api/auth/me') return ok({ id: 'user-1', email: 'coach@example.com', displayName: 'Coach' });
    if (path === '/api/csrf-token') return route.fulfill(json({ token: 'test-token' }));
    if (path === '/api/teams') return ok([{ id: 'team-1', name: 'Tigers', role: 'coach', ageDivision: '10U' }]);
    if (path === '/api/settings') return ok({ default_team_id: 'team-1' });
    if (route.request().method() === 'DELETE') return route.fulfill(json({ success: false, error }, status));
    if (path.endsWith('/fixtures')) {
      return ok([{ id: 'f1', opponent: 'Lions', gameDate: '2027-03-06', gameTime: '09:00', homeAway: 'home', status: 'scheduled' }]);
    }
    if (path.endsWith('/players') || path.endsWith('/games')) return ok([], { version: 1 });
    return ok({});
  });
  await page.goto('/');
  await page.click('#schedule-tab-btn');
  await page.locator('#schedule-tab').getByRole('button', { name: /delete/i }).first().click();
  await page.getByRole('button', { name: 'Delete Match' }).click();
}

test.use({ serviceWorkers: 'block' });

test('a change the server failed on is described as on its way', async ({ page }) => {
  await deleteMatchAnswering(page, 500, 'Internal server error');
  await expect(page.getByText('It will be sent to the team automatically')).toBeVisible();
  await expect(page.getByText(/locally only|not saved for the team/)).toHaveCount(0);
});

test('a change the server refused gives the reason', async ({ page }) => {
  await deleteMatchAnswering(page, 403, 'Insufficient permissions');
  await expect(page.getByText(/not saved for the team: Insufficient permissions/)).toBeVisible();
});
