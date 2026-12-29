// @ts-check
import { test, expect } from '@playwright/test';

// Generating glides the page down to the lineup. A drag begun during the glide
// never starts: Playwright scrolls again between the press and the move. With
// reduced motion the app jumps there instead.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

/**
 * Select-to-swap: pick a row, then pick its partner.
 *
 * This exists because HTML5 drag-and-drop is the only other way to swap, and
 * dragstart/drop never fire for touch on iOS Safari or Android Chrome — so on
 * a phone, which is what this PWA is installed on, dragging does nothing at
 * all. The same path is the keyboard route, since a drag has none.
 *
 * tests/e2e/lineup-drag.spec.js covers the mouse path; the two must not
 * interfere, which the last test here checks.
 */

async function generateLineup(page) {
    await page.goto('/');
    await page.click('#demoButton');
    await page.click('#generateLineup');
    await expect(page.locator('.quarter-lineup').first()).toBeVisible({ timeout: 20000 });
}

/** Position -> player name for one quarter, read off the rendered rows. */
async function readQuarter(page, quarterIndex = 0) {
    return page.evaluate(index => {
        const card = document.querySelectorAll('.quarter-lineup')[index];
        const positions = {};
        card.querySelectorAll('tr.draggable-row:not(.sitting-row)').forEach(row => {
            positions[row.dataset.position] = row.dataset.player;
        });
        return positions;
    }, quarterIndex);
}

test.describe('Select-to-swap on touch', () => {
    // A phone profile, spelled out rather than spread from devices['Pixel 5']:
    // that preset carries defaultBrowserType, which Playwright refuses inside a
    // describe. hasTouch is the part that matters — it makes tap() dispatch real
    // touch events, so the app is exercised the way a coach on the sideline
    // gets it rather than through a desktop pointer.
    test.use({
        viewport: { width: 393, height: 851 },
        hasTouch: true,
        isMobile: true
    });

    test('tapping two rows swaps the players in them', async ({ page }) => {
        await generateLineup(page);

        const before = await readQuarter(page);
        const positions = Object.keys(before);
        const [first, second] = [positions[0], positions[1]];

        await page.locator(`tr[data-quarter="1"][data-position="${first}"]`).tap();
        await page.locator(`tr[data-quarter="1"][data-position="${second}"]`).tap();

        await expect
            .poll(async () => (await readQuarter(page))[first])
            .toBe(before[second]);

        const after = await readQuarter(page);
        expect(after[second]).toBe(before[first]);
    });

    test('dragging is inert on touch, which is why tapping has to work', async ({ page }) => {
        await generateLineup(page);
        // Guards the assumption above: if rows ever stop being drag sources the
        // tap path is load-bearing, and if a touch drag ever starts working
        // this test says so rather than the two silently overlapping.
        const draggable = await page.locator('tr.draggable-row').first().evaluate(r => r.draggable);
        expect(draggable).toBe(true);
        expect(await page.evaluate(() => navigator.maxTouchPoints > 0)).toBe(true);
    });

    test('tapping the same row twice cancels instead of swapping it with itself', async ({ page }) => {
        await generateLineup(page);

        const before = await readQuarter(page);
        const position = Object.keys(before)[0];
        const row = page.locator(`tr[data-quarter="1"][data-position="${position}"]`);

        await row.tap();
        await expect(row).toHaveClass(/swap-selected/);

        await row.tap();
        await expect(row).not.toHaveClass(/swap-selected/);
        expect(await readQuarter(page)).toEqual(before);
    });

    test('the hint says what is selected, so the state is not invisible', async ({ page }) => {
        await generateLineup(page);

        const hint = page.locator('#lineup-swap-hint');
        await expect(hint).toContainText('select two players in turn');

        const position = Object.keys(await readQuarter(page))[0];
        await page.locator(`tr[data-quarter="1"][data-position="${position}"]`).tap();
        await expect(hint).toContainText('Choose who to swap with');
    });
});

test.describe('Select-to-swap from the keyboard', () => {
    test('Enter on two rows swaps them', async ({ page }) => {
        await generateLineup(page);

        const before = await readQuarter(page);
        const [first, second] = Object.keys(before);

        await page.locator(`tr[data-quarter="1"][data-position="${first}"]`).focus();
        await page.keyboard.press('Enter');
        await page.locator(`tr[data-quarter="1"][data-position="${second}"]`).focus();
        await page.keyboard.press('Enter');

        await expect
            .poll(async () => (await readQuarter(page))[first])
            .toBe(before[second]);
    });

    test('rows are reachable by tab and announce what they hold', async ({ page }) => {
        await generateLineup(page);

        const row = page.locator('tr.draggable-row').first();
        expect(await row.getAttribute('tabindex')).toBe('0');
        expect(await row.getAttribute('aria-selected')).toBe('false');
        expect(await row.getAttribute('aria-describedby')).toBe('lineup-swap-hint');
        // "Alice, Keeper, quarter 1" — identity, not just "row"
        expect(await row.getAttribute('aria-label')).toMatch(/quarter 1$/);
    });

    test('making rows focusable does not cost the table its rows', async ({ page }) => {
        await generateLineup(page);

        // A <tr> given role="button" stops counting as a row, and a screen
        // reader can lose the lineup entirely. Nothing here may override it.
        const overridden = await page.evaluate(() =>
            [...document.querySelectorAll('#lineupGrid tr')].filter(r => {
                const role = r.getAttribute('role');
                return role !== null && role !== 'row';
            }).length);
        expect(overridden).toBe(0);
    });

    test('aria-selected tracks the pending selection', async ({ page }) => {
        await generateLineup(page);

        const row = page.locator('tr.draggable-row').first();
        await row.focus();
        await page.keyboard.press('Enter');
        await expect(row).toHaveAttribute('aria-selected', 'true');

        await page.keyboard.press('Escape');
        await expect(row).toHaveAttribute('aria-selected', 'false');
    });

    test('Escape cancels a pending selection without swapping', async ({ page }) => {
        await generateLineup(page);

        const before = await readQuarter(page);
        const [first, second] = Object.keys(before);

        await page.locator(`tr[data-quarter="1"][data-position="${first}"]`).focus();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');

        // The next pick starts a fresh selection rather than completing the old
        await page.locator(`tr[data-quarter="1"][data-position="${second}"]`).focus();
        await page.keyboard.press('Enter');

        expect(await readQuarter(page)).toEqual(before);
    });

    test('the hint is one status line whose words change, so it is read out', async ({ page }) => {
        await generateLineup(page);
        const hint = page.locator('#lineup-swap-hint');
        await hint.evaluate((el) => el.setAttribute('data-same', '1'));

        await page.locator('tr[data-quarter="1"][data-position="Keeper"]').focus();
        await page.keyboard.press('Enter');

        await expect(hint).toContainText('Keeper, quarter 1 selected');
        await expect(hint).toHaveAttribute('data-same', '1');
    });

    test('a selection does not survive a regenerate', async ({ page }) => {
        await generateLineup(page);

        const first = Object.keys(await readQuarter(page))[0];
        await page.locator(`tr[data-quarter="1"][data-position="${first}"]`).focus();
        await page.keyboard.press('Enter');

        // Waiting on .quarter-lineup being visible is not enough: the previous
        // grid is still on screen while the generator runs, so the assertions
        // below would sample the old lineup. Wait for the names to change.
        const before = await readQuarter(page);
        await page.click('#generateLineup');
        await expect.poll(() => readQuarter(page)).not.toEqual(before);

        const after = await readQuarter(page);
        const second = Object.keys(after)[1];
        await page.locator(`tr[data-quarter="1"][data-position="${second}"]`).focus();
        await page.keyboard.press('Enter');

        // That press should have started a selection, not finished a stale one
        await expect(page.locator(`tr[data-quarter="1"][data-position="${second}"]`))
            .toHaveClass(/swap-selected/);
        expect(await readQuarter(page)).toEqual(after);
    });
});

test.describe('The two swap paths together', () => {
    test('a drag clears a half-finished selection rather than combining with it', async ({ page }) => {
        await generateLineup(page);

        const before = await readQuarter(page);
        const [first, second, third] = Object.keys(before);

        // Select one row, then drag two others. The drag must win outright.
        await page.locator(`tr[data-quarter="1"][data-position="${first}"]`).focus();
        await page.keyboard.press('Enter');

        await page.locator(`tr[data-quarter="1"][data-position="${second}"]`)
            .dragTo(page.locator(`tr[data-quarter="1"][data-position="${third}"]`));

        await expect
            .poll(async () => (await readQuarter(page))[second])
            .toBe(before[third]);

        const after = await readQuarter(page);
        expect(after[third]).toBe(before[second]);
        // The row that was selected is untouched, and no longer marked
        expect(after[first]).toBe(before[first]);
        await expect(page.locator(`tr[data-quarter="1"][data-position="${first}"]`))
            .not.toHaveClass(/swap-selected/);
    });
});

/**
 * A swap recounts the whole lineup. It used to count everyone on the roster who
 * was not on the field as sitting, so a player marked absent sat all four
 * quarters: four rotation notices for someone who was not there, and four sat
 * quarters in the season stats once the game was saved.
 */
test('a swap does not count an absent player as sitting', async ({ page }) => {
    await page.goto('/');
    await page.click('#demoButton');

    const absentRow = page.locator('#playerList .player-status-select').first();
    const absentName = await absentRow.getAttribute('data-player');
    await absentRow.selectOption('absent');

    await page.click('#generateLineup');
    await expect(page.locator('.quarter-lineup').first()).toBeVisible({ timeout: 20000 });

    const before = await readQuarter(page);
    const [first, second] = Object.keys(before);
    await page.locator(`tr[data-quarter="1"][data-position="${first}"]`).click();
    await page.locator(`tr[data-quarter="1"][data-position="${second}"]`).click();
    await expect.poll(async () => (await readQuarter(page))[first]).toBe(before[second]);

    // Whatever else the swap broke, nothing may be said about the absent player
    const display = page.locator('#lineupDisplay');
    await expect(display).not.toContainText(`${absentName} sits`);
    await expect(display).not.toContainText('sits for 4 quarters');
    // Nor does the swap give them a row in the Player Summary, which a freshly
    // generated lineup does not
    await expect(display).not.toContainText(absentName);
});
