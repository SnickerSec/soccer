// @ts-check
import { test, expect } from '@playwright/test';

/** Installing as an app: offered where the browser can, explained where not. */

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

async function open(page, role = 'family') {
    await page.route('**/api/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        const ok = (data) => route.fulfill({ json: { success: true, data } });
        if (path.endsWith('/csrf-token')) return route.fulfill({ json: { token: 't' } });
        if (path.endsWith('/auth/me')) return ok(role ? { id: 'me', displayName: 'Kim' } : null);
        if (path.endsWith('/api/teams')) return ok([{ id: 't1', name: 'Tigers', role }]);
        if (path.endsWith('/hub')) return ok({ unread: 0, timezone: 'UTC', remindersEnabled: true, familyLabel: '', notifyChat: true, notifySchedule: true });
        if (path.endsWith('/stream')) return route.fulfill({ status: 204 });
        if (role === 'family' && /\/(players|games|settings)$/.test(path) && path.includes('/teams/')) return route.fulfill({ status: 403, json: { success: false } });
        if (/\/(fixtures|players|games|messages)$/.test(path)) return ok([]);
        return ok({});
    });
    await page.goto('/');
    await expect(page.locator('.site-header')).toBeVisible();
}

/** What Chrome does when the app can be installed. */
const offer = (page, outcome) => page.evaluate((result) => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.assign(event, {
        prompt: async () => { window['asked'] = (window['asked'] || 0) + 1; },
        userChoice: Promise.resolve({ outcome: result })
    });
    window.dispatchEvent(event);
}, outcome);

const card = (page) => page.locator('.install-card:visible');

test.describe('on Android', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('one tap asks the browser, and installing ends the offer', async ({ page }) => {
        await open(page);
        await expect(page.locator('#hubEvents')).toBeVisible();
        await expect(card(page)).toHaveCount(0);
        await offer(page, 'accepted');
        await expect(page.locator('#notificationsNudge')).toHaveCount(0);
        await card(page).getByRole('button', { name: 'Install', exact: true }).click();
        expect(await page.evaluate(() => window['asked'])).toBe(1);
        await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
        await expect(card(page)).toHaveCount(0);
    });

    test('a no is remembered, and Settings still has it', async ({ page }) => {
        await open(page);
        await offer(page, 'accepted');
        await card(page).getByRole('button', { name: "Don't install" }).click();
        await expect(card(page)).toHaveCount(0);
        await page.reload();
        await expect(page.locator('#hubEvents')).toBeVisible();
        await offer(page, 'accepted');
        await expect(card(page)).toHaveCount(0);
        await page.getByRole('navigation', { name: 'Team' }).getByRole('button', { name: 'Settings' }).click();
        await expect(card(page)).toBeVisible();
    });

    test('a coach sees it on the Lineup tab', async ({ page }) => {
        await open(page, 'coach');
        await offer(page, 'dismissed');
        await card(page).getByRole('button', { name: 'Install', exact: true }).click();
        await expect(card(page)).toHaveCount(0);
    });
});

test.describe('on an iPhone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: IPHONE });

    test('it says how, since Safari cannot be asked', async ({ page }) => {
        await open(page);
        await expect(card(page)).toContainText('Add to Home Screen');
        await expect(card(page).getByRole('button', { name: 'Install', exact: true })).toHaveCount(0);
        await card(page).getByRole('button', { name: "Don't install" }).click();
        await page.locator('#accountTrigger').click();
        await page.locator('#installApp').click();
        await expect(page.locator('[data-sonner-toast]')).toContainText('Add to Home Screen');
    });

    test('not in the installed app', async ({ page }) => {
        await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
        await open(page);
        await expect(page.locator('#hubEvents')).toBeVisible();
        await expect(card(page)).toHaveCount(0);
    });

    test('not signed out, where the roster would stay behind in Safari', async ({ page }) => {
        await open(page, '');
        await expect(page.locator('#playerName')).toBeVisible();
        await expect(card(page)).toHaveCount(0);
    });
});

test('on a computer it waits in the account menu', async ({ page }) => {
    await open(page, 'coach');
    await offer(page, 'accepted');
    await page.locator('#accountTrigger').click();
    await expect(card(page)).toHaveCount(0);
    await page.locator('#installApp').click();
    expect(await page.evaluate(() => window['asked'])).toBe(1);
});
