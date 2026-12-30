// @ts-check
import { test, expect } from '@playwright/test';

/**
 * The team hub on a phone, as a family and as a coach.
 *
 * The server is stood in for by a small one of our own, since the e2e server
 * has no database. tests/integration/team-hub.test.js covers the real routes.
 */

const TEAM = 'team-1';
const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const event = (fields) => ({
    teamId: TEAM, eventType: 'game', gameTime: '09:00', endTime: '', opponent: 'Strikers', location: 'Field 2',
    homeAway: 'home', jerseyColor: 'Blue', snackParent: '', fruitParent: '', snackUserId: null, fruitUserId: null,
    refereeDuty: '', fieldSetup: '', status: 'upcoming', notes: '', ...fields
});

async function signIn(page, role, { path = '/', events = [], failSends = 0, replies = null } = {}) {
    const state = { events, replies, replied: [], messages: [], sent: [], puts: [], bulk: [], manyPuts: [], calendars: [], unread: 0, failSends };
    const user = { id: 'me', email: 'kim@example.com', displayName: 'Kim Lee' };
    const ok = (data, more = {}) => ({ json: { success: true, data, ...more } });

    await page.route('**/api/**', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const is = (method, pattern) => req.method() === method && pattern.test(url.pathname);
        const body = () => req.postDataJSON();

        if (is('GET', /csrf-token$/)) return route.fulfill({ json: { token: 't' } });
        if (is('GET', /auth\/me$/)) return route.fulfill(ok(user));
        if (is('GET', /\/api\/teams$/)) return route.fulfill(ok([{ id: TEAM, name: 'Tigers', ageDivision: '10U', role }]));
        if (is('GET', /\/api\/settings$/)) return route.fulfill(ok({ default_team_id: TEAM, theme: 'dark' }));
        if (is('GET', /\/stream$/)) return route.fulfill({ status: 204 });
        if (is('GET', /\/hub$/)) {
            return route.fulfill(ok({
                unread: state.unread, timezone: 'UTC', remindersEnabled: true,
                familyLabel: '', notifyChat: true, notifySchedule: true
            }));
        }
        if (is('GET', /\/fixtures$/)) return route.fulfill(ok(state.events));
        if (role === 'family' && is('GET', /\/(players|games|settings|members)$/)) {
            return route.fulfill({ status: 403, json: { success: false, error: 'Insufficient permissions' } });
        }
        if (is('GET', /\/(players|games)$/)) return route.fulfill(ok([], { version: 1 }));
        if (is('GET', /\/settings$/)) return route.fulfill(ok({}));
        if (is('GET', /\/messages$/)) return route.fulfill(ok(state.messages, { hasMore: false }));
        if (is('POST', /\/messages$/)) {
            state.sent.push(body());
            if (state.failSends-- > 0) return route.fulfill({ status: 500, json: { success: false, error: 'Internal server error' } });
            const message = {
                id: state.messages.length + 1, body: body().body, deleted: false, announcement: body().announcement,
                createdAt: new Date().toISOString(), mine: true,
                author: { id: 'me', name: 'Kim Lee', avatarUrl: null, familyLabel: null, isCoach: role !== 'family' }
            };
            state.messages.push(message);
            return route.fulfill(ok(message));
        }
        if (is('DELETE', /\/messages\/\d+(\/line)?$/)) {
            const id = Number(url.pathname.match(/messages\/(\d+)/)[1]);
            if (url.pathname.endsWith('/line')) state.messages = state.messages.filter((m) => m.id !== id);
            else Object.assign(state.messages.find((m) => m.id === id), { deleted: true, body: '' });
            return route.fulfill(ok(null));
        }
        if (is('POST', /\/signups\/snack$/)) {
            const target = state.events.find((e) => url.pathname.includes(e.id));
            if (target.snackParent) {
                return route.fulfill({ status: 409, json: { success: false, error: `${target.snackParent} already has this one`, data: target } });
            }
            Object.assign(target, { snackParent: "Mia's Family", snackUserId: 'me' });
            return route.fulfill(ok(target));
        }
        if (is('GET', /\/replies$/)) return route.fulfill(ok(state.replies));
        if (is('PUT', /\/reply$/)) {
            state.replied.push(body());
            state.replies.g1.mine = body().going;
            return route.fulfill(ok(null));
        }
        if (is('POST', /\/fixtures\/bulk$/)) {
            state.bulk.push(...body().fixtures);
            return route.fulfill(ok(body().fixtures.map((f, i) => event({ ...f, id: `saved-${i}` }))));
        }
        if (is('PUT', /\/api\/teams\/[^/]+\/fixtures$/)) {
            state.manyPuts.push(body());
            return route.fulfill(ok([]));
        }
        if (is('PUT', /\/api\/fixtures\//)) {
            state.puts.push(body());
            return route.fulfill(ok(state.events[0]));
        }
        if (is('POST', /\/calendar$/)) {
            state.calendars.push(body());
            return route.fulfill(ok({ url: `https://shinguard.app/api/calendar/tok${state.calendars.length}.ics` }));
        }
        if (is('POST', /\/family-link$/)) return route.fulfill(ok({ url: 'http://x/?invite=abc', expiresAt: new Date().toISOString() }));
        return route.fulfill(ok(null));
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    return state;
}

const nav = (page, name) => page.getByRole('navigation', { name: 'Team' }).getByRole('button', { name });

test.describe('as a family', () => {
    test('there is the team and nothing of the coach\'s', async ({ page }) => {
        await signIn(page, 'family', { events: [event({ id: 'g1', gameDate: day(2) }), event({ id: 'p1', gameDate: day(1), eventType: 'practice', opponent: 'Practice', endTime: '10:30' })] });
        await expect(page.locator('.hub-event')).toHaveCount(2);
        await expect(page.locator('.hub-event').first()).toContainText('9:00 AM – 10:30 AM');
        await expect(page.locator('#roster-tab')).toHaveCount(0);
        await expect(page.locator('.site-nav')).toBeHidden();
        await expect(page.locator('h1')).toHaveCount(1);
    });

    test('the account button stays at the right of a wide header', async ({ page }) => {
        await signIn(page, 'family');
        await expect(nav(page, 'Events')).toBeVisible();
        await page.setViewportSize({ width: 1280, height: 800 });
        const header = await page.locator('.site-header-inner').boundingBox();
        const controls = await page.locator('.header-controls').boundingBox();
        expect(Math.abs(header.x + header.width - controls.x - controls.width)).toBeLessThan(2);
    });

    test('signing up for snack asks for a name once and then says it is theirs', async ({ page }) => {
        await signIn(page, 'family', { events: [event({ id: 'g1', gameDate: day(2) })] });
        await page.getByRole('button', { name: 'Sign up for snack vs Strikers' }).click();
        await page.locator('#familyNameInput').fill("Mia's Family");
        await page.locator('#familyNameDialog').getByRole('button', { name: 'Sign up' }).click();
        await expect(page.getByRole('button', { name: "Can't bring snack vs Strikers" })).toBeVisible();
    });

    test('says whether they are going, and can take it back', async ({ page }) => {
        const state = await signIn(page, 'family', {
            events: [event({ id: 'g1', gameDate: day(2) })], replies: { g1: { mine: null } }
        });
        await page.setViewportSize({ width: 320, height: 640 });
        const going = page.getByRole('button', { name: 'Going', exact: true });
        const not = page.getByRole('button', { name: 'Not going', exact: true });
        await going.click();
        await expect(going).toHaveAttribute('aria-pressed', 'true');
        await not.click();
        await expect(not).toHaveAttribute('aria-pressed', 'true');
        await expect(going).toHaveAttribute('aria-pressed', 'false');
        await not.click();
        await expect(not).toHaveAttribute('aria-pressed', 'false');
        expect(state.replied.map((r) => r.going)).toEqual([true, false, null]);
        expect(state.replied[0]).toEqual({ going: true, gameDate: day(2), gameTime: '09:00' });
        await expect(page.locator('.event-replies')).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    });

    test('being beaten to it says by whom', async ({ page }) => {
        const state = await signIn(page, 'family', { events: [event({ id: 'g1', gameDate: day(2) })] });
        await expect(page.locator('.hub-event')).toBeVisible();
        state.events[0] = { ...state.events[0], snackParent: "Leo's Family", snackUserId: 'dad' };
        await page.getByRole('button', { name: 'Sign up for snack vs Strikers' }).click();
        await page.locator('#familyNameDialog').getByRole('button', { name: 'Sign up' }).click();
        await expect(page.getByText("Leo's Family already has this one")).toBeVisible();
        await expect(page.locator('.hub-event')).toContainText("Snack: Leo's Family");
    });

    test('a message that fails is kept, and the retry cannot post twice', async ({ page }) => {
        const state = await signIn(page, 'family', { path: '/?hub=chat', failSends: 1 });
        const box = page.locator('#chatInput');
        await box.fill('Running late');
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(page.getByRole('alert')).toContainText('Not sent');
        await expect(box).toHaveValue('Running late');
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(page.locator('.chat-message')).toHaveText(/Running late/);
        expect(state.sent[1].clientId).toBe(state.sent[0].clientId);
        await expect(page.getByRole('button', { name: 'Send as an announcement' })).toHaveCount(0);
    });

    test('the chat box and the bar stay on screen with a long chat, at 320px too', async ({ page }) => {
        const state = await signIn(page, 'family', { path: '/?hub=chat' });
        await expect(page.locator('#chatInput')).toBeVisible();
        for (let i = 1; i <= 40; i++) {
            state.messages.push({
                id: i, body: `Message ${i} ${'long '.repeat(i % 9)}`, deleted: false, announcement: i % 10 === 0,
                createdAt: new Date().toISOString(), mine: i % 2 === 0,
                author: { id: i % 2 ? 'dad' : 'me', name: 'Dad', avatarUrl: null, familyLabel: null, isCoach: false }
            });
        }
        await page.reload();
        await page.setViewportSize({ width: 320, height: 640 });
        await nav(page, 'Chat').click();
        await expect(page.getByText('Message 40')).toBeInViewport();
        await expect(page.locator('#chatInput')).toBeInViewport({ ratio: 1 });
        await expect(nav(page, 'Chat')).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    });
});

test.describe('adding the team to a calendar', () => {
    const openDialog = async (page) => {
        await page.getByRole('button', { name: 'Add to calendar' }).click();
        await expect(page.getByLabel('Calendar link')).toHaveValue(/tok1\.ics$/);
        return page.locator('#calendarDialog');
    };

    test('on a computer both kinds are a click, and the link can be replaced', async ({ page }) => {
        const state = await signIn(page, 'family');
        const dialog = await openDialog(page);
        await expect(dialog.getByRole('link', { name: /Apple Calendar/ }))
            .toHaveAttribute('href', 'webcal://shinguard.app/api/calendar/tok1.ics');
        await expect(dialog.getByRole('link', { name: 'Add to Google Calendar' })).toHaveAttribute(
            'href', 'https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Fshinguard.app%2Fapi%2Fcalendar%2Ftok1.ics');
        // Nothing to download from an empty schedule
        await expect(dialog.getByRole('button', { name: /Download a copy/ })).toHaveCount(0);

        await dialog.getByRole('button', { name: 'Replace this link' }).click();
        expect(state.calendars).toEqual([{ reset: false }]);
        await dialog.getByRole('button', { name: 'Make a new link' }).click();
        await expect(page.getByLabel('Calendar link')).toHaveValue(/tok2\.ics$/);
        expect(state.calendars[1]).toEqual({ reset: true });
    });

    for (const [phone, userAgent, apple] of [
        ['an iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1', 1],
        ['an Android phone', 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', 0],
    ]) {
        test.describe(`on ${phone}`, () => {
            test.use({ userAgent, hasTouch: true, isMobile: true });
            test('only what works there is offered', async ({ page }) => {
                await signIn(page, 'family', { events: [event({ id: 'g1', gameDate: day(2) })] });
                await page.setViewportSize({ width: 320, height: 640 });
                const dialog = await openDialog(page);
                await expect(dialog.getByRole('link', { name: 'Add to Apple Calendar' })).toHaveCount(apple);
                await expect(dialog.getByRole('link', { name: 'Add to Google Calendar' })).toHaveCount(0);
                await expect(dialog).toContainText('Google only adds calendars from a computer');
                const close = await dialog.getByRole('button', { name: 'Close' }).boundingBox();
                const intro = await dialog.getByText(/show up on their own/).boundingBox();
                expect(intro.x + intro.width).toBeLessThanOrEqual(close.x + 1);
                await dialog.getByRole('button', { name: /Download a copy/ }).scrollIntoViewIfNeeded();
                await expect(dialog.getByRole('button', { name: /Download a copy/ })).toBeInViewport();
                expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
            });
        });
    }
});

test.describe('as a coach', () => {
    test('a weekly practice goes up as one batch and stays out of the match list', async ({ page }) => {
        const state = await signIn(page, 'coach');
        await page.locator('#schedule-tab-btn').click();
        await page.getByRole('button', { name: 'Add Practice' }).click();
        await page.locator('#practice-gameDate').fill(day(1));
        await page.locator('#practice-until').fill(day(16));
        await expect(page.getByText(/^Adds 3 practices, /)).toBeVisible();
        await page.locator('#practiceModal').getByRole('button', { name: 'Add' }).click();
        await expect(page.locator('#practiceList li')).toHaveCount(3);
        await expect(page.getByText('No matches scheduled', { exact: true })).toBeVisible();
        await expect.poll(() => state.bulk.map((f) => f.gameDate)).toEqual([day(1), day(8), day(15)]);
        expect(new Set(state.bulk.map((f) => f.seriesId)).size).toBe(1);
    });

    test('practices go in on every day of the week picked', async ({ page }) => {
        const state = await signIn(page, 'coach');
        await page.setViewportSize({ width: 320, height: 640 });
        await page.locator('#schedule-tab-btn').click();
        await page.getByRole('button', { name: 'Add Practice' }).click();
        const modal = page.locator('#practiceModal');
        const add = modal.getByRole('button', { name: 'Add', exact: true });
        const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const dayButton = (offset) => modal.getByRole('button', { name: names[new Date(`${day(offset)}T12:00:00`).getDay()] });
        await page.locator('#practice-gameDate').fill(day(1));
        await expect(modal.locator('[aria-pressed="true"]')).toHaveCount(1);
        await expect(dayButton(1)).toHaveAttribute('aria-pressed', 'true');

        await dayButton(1).click();
        await expect(modal.getByText('Pick at least one day.')).toBeVisible();
        await expect(add).toBeDisabled();

        await dayButton(2).click();
        await dayButton(4).click();
        await page.locator('#practice-until').fill(day(11));
        await expect(modal.getByText(/^Adds 4 practices, /)).toBeVisible();
        expect(await modal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        await add.click();
        await expect.poll(() => state.bulk.map((f) => f.gameDate)).toEqual([day(2), day(4), day(9), day(11)]);
        expect(new Set(state.bulk.map((f) => f.seriesId)).size).toBe(1);
    });

    test('a change can be made to the rest of a set of practices', async ({ page }) => {
        const practice = (id, offset, more) => event({
            id, gameDate: day(offset), eventType: 'practice', opponent: 'Practice', seriesId: 's', gameTime: '17:00', endTime: '18:00', ...more
        });
        const state = await signIn(page, 'coach', { events: [
            practice('p1', 1), practice('p2', 8), practice('p3', 15), practice('p4', 22, { status: 'canceled' })
        ] });
        await page.locator('#schedule-tab-btn').click();
        const modal = page.locator('#practiceModal');
        const open = (n) => page.locator('#practiceList li').nth(n).getByRole('button', { name: /^Edit practice/ }).click();

        // Alone unless asked
        await open(1);
        await expect(modal.getByLabel('Only this practice')).toBeChecked();
        await modal.getByLabel('Field / Park').fill('Field 7');
        await modal.getByRole('button', { name: 'Save' }).click();
        await expect.poll(() => state.puts).toEqual([{ location: 'Field 7' }]);
        expect(state.manyPuts).toEqual([]);

        await open(1);
        await modal.getByLabel('This and 2 later').check();
        await modal.getByLabel('Starts').fill('16:30');
        await modal.getByRole('button', { name: 'Save' }).click();
        await expect.poll(() => state.manyPuts).toEqual([{ ids: ['p2', 'p3', 'p4'], updates: { gameTime: '16:30' } }]);
        await expect(page.locator('#practiceList li').nth(0)).toContainText('5:00 PM');
        await expect(page.locator('#practiceList li').nth(2)).toContainText('4:30 PM');

        // A date is this one's own
        await open(0);
        await modal.getByLabel('This and 3 later').check();
        await page.locator('#practice-gameDate').fill(day(2));
        await expect(modal.getByLabel('This and 3 later')).toBeDisabled();
        await expect(modal.getByLabel('Only this practice')).toBeChecked();
        await page.locator('#practice-gameDate').fill(day(1));

        // The one already off is left out
        await modal.getByRole('button', { name: 'Cancel this and 2 later' }).click();
        await expect.poll(() => state.manyPuts.at(-1)).toEqual({ ids: ['p1', 'p2', 'p3'], updates: { status: 'canceled' } });
        await expect(page.getByText('3 practices canceled')).toBeVisible();
    });

    test('editing a match sends what changed, not the snack somebody just took', async ({ page }) => {
        const state = await signIn(page, 'coach', { events: [event({ id: 'g1', gameDate: day(2) })] });
        await page.locator('#schedule-tab-btn').click();
        await page.getByRole('button', { name: /^Edit match details/ }).click();
        await page.locator('#location').fill('Field 9');
        await page.getByRole('button', { name: 'Update Match' }).click();
        await expect.poll(() => state.puts).toEqual([{ location: 'Field 9' }]);
    });

    test('sees who is going and who has not said', async ({ page }) => {
        await signIn(page, 'coach', {
            events: [event({ id: 'g1', gameDate: day(2) })],
            replies: { g1: { mine: null, people: [
                { name: "Mia's Family", going: true }, { name: 'Sam', going: true },
                { name: 'Lee', going: false }, { name: 'Ana', going: null }
            ] } }
        });
        await page.locator('#team-tab-btn').click();
        await page.getByText('2 going · 1 not going · 1 no answer').click();
        await expect(page.getByText("Mia's Family, Sam")).toBeVisible();
        await expect(page.locator('.event-replies')).toContainText('No answer: Ana');
    });

    test('unread chat shows on the tab', async ({ page }) => {
        const state = await signIn(page, 'coach');
        state.unread = 3;
        await page.reload();
        await expect(page.locator('#team-tab-btn .unread-badge')).toContainText('3');
    });
});

test('an invitation opened signed out survives the trip to Google and back', async ({ page }) => {
    let accepted = 0;
    let signedIn = false;
    await page.route('**/api/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith('/csrf-token')) return route.fulfill({ json: { token: 't' } });
        if (path.endsWith('/auth/me')) return route.fulfill({ json: { success: true, data: signedIn ? { id: 'me', displayName: 'Kim' } : null } });
        if (path.endsWith('/accept')) { accepted++; return route.fulfill({ json: { success: true, data: { teamId: TEAM } } }); }
        if (path.endsWith('/invites/abc')) return route.fulfill({ json: { success: true, data: { teamName: 'Tigers', role: 'family' } } });
        if (path.endsWith('/teams')) return route.fulfill({ json: { success: true, data: accepted ? [{ id: TEAM, name: 'Tigers', role: 'family' }] : [] } });
        return route.fulfill({ json: { success: true, data: null } });
    });
    await page.route('**/auth/google', (route) => {
        signedIn = true;
        return route.fulfill({ status: 302, headers: { location: '/' } });
    });

    await page.goto('/?invite=abc');
    await page.getByRole('button', { name: 'Join with Google' }).click();
    await expect(page.getByRole('navigation', { name: 'Team' })).toBeVisible();
    expect(accepted).toBe(1);
});

test.describe('without a Google account', () => {
    /** Signed out until a name or a code is accepted. */
    async function visit(page, path, { role = 'family', guest = false } = {}) {
        const state = { guest, posts: [], loggedOut: 0 };
        await page.route('**/api/**', (route) => {
            const req = route.request();
            const url = new URL(req.url()).pathname;
            const ok = (data) => route.fulfill({ json: { success: true, data } });
            const no = (status, error) => route.fulfill({ status, json: { success: false, error } });
            if (url.endsWith('/csrf-token')) return route.fulfill({ json: { token: 't' } });
            if (url.endsWith('/auth/me')) return ok(state.guest ? { id: 'me', displayName: 'Kim', isGuest: true } : null);
            if (url.endsWith('/auth/logout')) { state.loggedOut++; state.guest = false; return ok(null); }
            if (url.endsWith('/join') || url.endsWith('/redeem')) {
                state.posts.push(req.postDataJSON());
                if (state.posts.length === 1) return no(409, 'Try something else');
                state.guest = true;
                return ok({ teamId: TEAM });
            }
            if (url.endsWith('/guest/code')) return ok({ code: 'ABCD2345', minutes: 30 });
            if (url.endsWith('/invites/abc')) return ok({ teamName: 'Tigers', role });
            if (url.endsWith('/api/teams')) return ok(state.guest ? [{ id: TEAM, name: 'Tigers', role: 'family' }] : []);
            if (url.endsWith('/hub')) return ok({ unread: 0, timezone: 'UTC', remindersEnabled: true, familyLabel: 'Kim', notifyChat: true, notifySchedule: true });
            if (url.endsWith('/stream')) return route.fulfill({ status: 204 });
            if (/\/(players|games|settings)$/.test(url) && url.includes('/teams/')) return no(403, 'Insufficient permissions');
            if (/\/(fixtures|messages)$/.test(url)) return ok([]);
            return ok(null);
        });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.goto(path);
        return state;
    }

    test('a name is enough to join, and a refusal keeps what was typed', async ({ page }) => {
        const state = await visit(page, '/?invite=abc');
        await expect(page.getByRole('button', { name: 'Join with Google' })).toBeVisible();
        await page.getByLabel('Your name').fill('Kim');
        await page.getByRole('button', { name: 'Join', exact: true }).click();
        await expect(page.getByRole('alert')).toContainText('Try something else');
        await expect(page.getByLabel('Your name')).toHaveValue('Kim');
        await page.getByRole('button', { name: 'Join', exact: true }).click();
        await expect(nav(page, 'Chat')).toBeVisible();
        expect(state.posts).toEqual([{ name: 'Kim' }, { name: 'Kim' }]);
        expect(new URL(page.url()).search).toBe('');
    });

    test('a coach invitation offers Google alone, even to someone in by name', async ({ page }) => {
        await visit(page, '/?invite=abc', { role: 'coach', guest: true });
        await expect(page.getByRole('button', { name: 'Join with Google' })).toBeVisible();
        await expect(page.getByLabel('Your name')).toHaveCount(0);
    });

    test('a code is given in Settings, and signing out warns first', async ({ page }) => {
        await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' }));
        const state = await visit(page, '/', { guest: true });
        await nav(page, 'Settings').click();
        // One button even on an iPhone, since a second code cancels the first
        await expect(page.getByRole('button', { name: 'Get a code' })).toHaveCount(1);
        await page.locator('#guestCodeCard').getByRole('button', { name: 'Get a code' }).click();
        await expect(page.locator('.guest-code')).toHaveText('ABCD-2345');
        await page.locator('#accountTrigger').click();
        await expect(page.locator('#accountEmail')).toHaveText('Joined by name');
        await page.locator('#signOutBtn').click();
        await expect(page.locator('#confirmDialog')).toContainText('join again');
        expect(state.loggedOut).toBe(0);
        await page.locator('#confirmDialog').getByRole('button', { name: 'Sign out' }).click();
        await expect.poll(() => state.loggedOut).toBe(1);
    });

    test('an iPhone\'s installed app opens where the code goes', async ({ page }) => {
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'standalone', { value: true });
            Object.defineProperty(navigator, 'userAgent', { value: 'iPhone' });
        });
        const state = await visit(page, '/');
        await page.getByRole('button', { name: 'I have a code' }).click();
        await page.getByLabel('Your code').fill('abcd-2345');
        await page.getByRole('button', { name: 'Open', exact: true }).click();
        await expect(page.getByRole('alert')).toContainText('Try something else');
        await page.getByRole('button', { name: 'Open', exact: true }).click();
        await expect(nav(page, 'Chat')).toBeVisible();
        expect(state.posts).toEqual([{ code: 'abcd-2345' }, { code: 'abcd-2345' }]);
    });
});

test.describe('clearing a removed message', () => {
    for (const role of ['owner', 'coach']) {
        test(`as ${role}`, async ({ page }) => {
            await signIn(page, role, { path: `/?hub=chat&team=${TEAM}` });
            const chat = page.locator('#hubChat');
            await chat.getByRole('textbox').fill('testing');
            await chat.getByRole('button', { name: 'Send', exact: true }).click();
            await chat.getByRole('button', { name: 'Remove message from you' }).click();
            await chat.getByRole('button', { name: 'Remove', exact: true }).click();
            await expect(chat.getByText('Message removed')).toBeVisible();

            const clear = chat.getByRole('button', { name: 'Clear removed message from you' });
            if (role === 'coach') {
                await expect(clear).toHaveCount(0);
                return;
            }
            await clear.click();
            await chat.getByRole('button', { name: 'Clear for everyone' }).click();
            await expect(chat.getByText('Message removed')).toHaveCount(0);
        });
    }
});
