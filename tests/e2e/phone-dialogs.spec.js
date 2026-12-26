// @ts-check
import { test, expect } from '@playwright/test';

/**
 * Dialogs on a phone keep every control inside the screen.
 *
 * Radix lays a scroll area's content out as a table, which grows to its widest
 * unbreakable line — so one long name pushed the roster dialog's Add and
 * Remove buttons past the edge of a box that only scrolls vertically. In the
 * live match, thirteen players on a 7v7 field leave six on the bench, and the
 * row of buttons to sub them on did not wrap. Neither showed with short names
 * and a small squad, so this uses a long one and a full one.
 */
const NAMES = [
  'Maximiliano Fernandez-Garcia', 'Brady Kim', 'Henry Lee', 'Olivia Nakamura', 'Kai',
  'Noah Smith', 'Ava Johnson', 'Liam Brown', 'Emma Davis', 'Lucas Wong', 'Mia Chen',
  'Ethan Park', 'Sofia Reyes',
];

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript((names) => {
    localStorage.setItem('ayso_players', JSON.stringify(
      names.map((name, i) => ({ name, number: i + 1, status: 'available' }))
    ));
  }, NAMES);
  await page.goto('/');
});

/** Controls whose box is cut off by the dialog, sideways, with no way to scroll to it. */
const cutOff = (dialog) => dialog.evaluate((el) => {
  const area = el.querySelector('[data-radix-scroll-area-viewport]').getBoundingClientRect();
  return [...el.querySelectorAll('[data-radix-scroll-area-viewport] :is(button, input, select)')]
    .filter((c) => {
      const box = c.getBoundingClientRect();
      return box.width > 1 && (box.right > area.right + 1 || box.left < area.left - 1);
    })
    .map((c) => c.getAttribute('aria-label') || c.id || c.textContent);
});

test('the season roster dialog keeps Add and Remove on screen', async ({ page }) => {
  await page.click('#season-tab-btn');
  await page.getByRole('button', { name: /roster/i }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: /^Remove Brady Kim/ })).toBeAttached();
  expect(await cutOff(dialog)).toEqual([]);

  // The narrowest phones still in common use
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await cutOff(dialog)).toEqual([]);
});

test('every player on the bench can be subbed on in a live match', async ({ page }) => {
  await page.click('#generateLineup');
  await page.getByRole('button', { name: /live match/i }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('[role="button"]', { hasText: 'Striker:' }).click();
  await expect(dialog.getByText('Sub for:')).toBeVisible();
  await dialog.getByText('Sub for:').scrollIntoViewIfNeeded();
  expect(await cutOff(dialog)).toEqual([]);

  // The position is what the coach reads the row by: "Left Ba…" is not one.
  const clipped = await dialog.locator('[role="button"] > span:first-child').evaluateAll(
    (spans) => spans.filter((s) => s.scrollWidth > s.clientWidth + 1).map((s) => s.textContent)
  );
  expect(clipped).toEqual([]);
});

test('the save dialog leaves a gap between Save and Cancel', async ({ page }) => {
  await page.click('#generateLineup');
  await page.locator('.action-buttons-inline [data-action="saveGame"]').click();
  // Polled, because the dialog scales up as it opens and shrinks the gap with it
  await expect.poll(async () => {
    const save = await page.locator('#confirmSaveGame').boundingBox();
    const cancel = await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).boundingBox();
    return cancel.y - (save.y + save.height);
  }).toBeGreaterThanOrEqual(7.9);
});
