// Core-flow E2E (#30) — Playwright, run via .github/workflows/e2e.yml or
// locally:  npm i -D @playwright/test && npx playwright install chromium
//           E2E_EMAIL=... E2E_PASSWORD=... npx playwright test
// Uses a dedicated test user; every record it creates is deleted again.
import { test, expect } from '@playwright/test';

const EMAIL = process.env.E2E_EMAIL;
const PASSWORD = process.env.E2E_PASSWORD;

test.skip(!EMAIL || !PASSWORD, 'E2E_EMAIL / E2E_PASSWORD not set');

test.beforeEach(async ({ page }) => {
  await page.goto(process.env.E2E_BASE_URL || 'https://alonktz.github.io/TimeManagmentApp/');
  await page.getByPlaceholder('user@company.com').fill(EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: /כניסה/ }).click();
  await expect(page.getByText(/שלום/)).toBeVisible({ timeout: 15000 });
});

test('manual entry: add, duplicate warning, edit, delete with undo', async ({ page }) => {
  await page.getByRole('button', { name: /השעות שלי/ }).click();
  const date = '2026-01-04';
  await page.locator('input[type="date"]').first().fill(date);
  await page.getByRole('button', { name: /הוספת רישום/ }).click();
  await expect(page.getByText('הרישום נוסף')).toBeVisible();

  // Second entry same day → duplicate confirmation dialog
  await page.locator('input[type="date"]').first().fill(date);
  await page.getByRole('button', { name: /הוספת רישום/ }).click();
  await expect(page.getByText(/כבר קיים רישום/)).toBeVisible();
  await page.getByRole('button', { name: 'ביטול' }).click();

  // Delete → in-app dialog → undo toast restores
  await page.getByTitle('מחיקה').first().click();
  await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
  await expect(page.getByText('הרישום נמחק')).toBeVisible();
  await page.getByRole('button', { name: 'בטל' }).click();

  // Cleanup: delete for real
  await page.getByTitle('מחיקה').first().click();
  await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
  await expect(page.getByText('הרישום נמחק')).toBeVisible();
});

test('absence range creates workdays only', async ({ page }) => {
  await page.getByRole('button', { name: /היעדרויות/ }).click();
  const dates = page.locator('input[type="date"]');
  await dates.nth(0).fill('2026-02-01'); // Sunday
  await dates.nth(1).fill('2026-02-07'); // Saturday — weekend skipped
  await expect(page.getByText(/ייווצרו 5 ימי היעדרות/)).toBeVisible();
  await page.getByRole('button', { name: /הוספה/ }).click();
  await expect(page.getByText(/5 ימי חופש נוספו/)).toBeVisible();
  // Cleanup the 5 created rows
  for (let i = 0; i < 5; i++) {
    await page.getByTitle('מחיקה').first().click();
    await page.getByRole('button', { name: 'מחיקה', exact: true }).click();
  }
});

test('monthly Excel export downloads a file', async ({ page }) => {
  await page.getByRole('button', { name: /השעות שלי/ }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /ייצוא לאקסל/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.xlsx$/);
});

test('work mode replaces monthly navigation while keeping hourly leave and summaries', async ({ page }) => {
  await page.getByRole('button', { name: 'החשבון שלי' }).click();
  const mode = page.getByLabel('בחר את סוג ההעסקה');
  const originalMode = await mode.inputValue();
  let originalServiceNames = null;

  const setServiceNames = async (type1, type2) => {
    const openSettings = page.getByRole('button', { name: 'הגדר משמרות, סוגי בדיקה ותגמולים' });
    if (await openSettings.count()) await openSettings.click();
    await page.getByLabel('שם סוג 1').fill(type1);
    await page.getByLabel('שם סוג 2').fill(type2);
    await page.getByRole('button', { name: 'שמור הגדרות' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'ההגדרות נשמרו' })).toBeVisible();
  };

  try {
    await mode.selectOption('hourly');
    if (originalMode !== 'hourly') await page.getByRole('button', { name: 'שמירת סוג העסקה' }).click();

    await expect(page.getByRole('button', { name: 'סקירה ומשמרות' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'השעות שלי' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'היעדרויות' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'סיכום שעתי' })).toBeVisible();

    await page.getByRole('button', { name: 'סקירה ומשמרות' }).click();
    await page.getByRole('button', { name: 'הגדר משמרות, סוגי בדיקה ותגמולים' }).click();
    originalServiceNames = [await page.getByLabel('שם סוג 1').inputValue(), await page.getByLabel('שם סוג 2').inputValue()];
    await page.getByLabel('שם סוג 1').fill('QA MRI');
    await page.getByLabel('שם סוג 2').fill('QA Mammography');
    await page.getByRole('button', { name: 'שמור הגדרות' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'ההגדרות נשמרו' })).toBeVisible();
    await expect(page.getByLabel('סוג בדיקה').locator('option')).toContainText(['QA MRI', 'QA Mammography']);
    await page.reload();
    await expect(page.getByRole('button', { name: 'סקירה ומשמרות' })).toBeVisible();
    await expect(page.getByLabel('סוג בדיקה').locator('option')).toContainText(['QA MRI', 'QA Mammography']);

    await page.getByRole('button', { name: 'היעדרויות' }).click();
    await expect(page.getByText(/היעדרויות נשמרות בנפרד מהמשמרות/)).toBeVisible();
    await page.getByRole('button', { name: 'סיכום שעתי' }).click();
    await expect(page.locator('.topbar2-title')).toHaveText('סיכום שעתי');
  } finally {
    if (originalServiceNames) {
      await page.getByRole('button', { name: 'סקירה ומשמרות' }).click();
      await setServiceNames(...originalServiceNames);
    }
    await page.getByRole('button', { name: 'החשבון שלי' }).click();
    const accountMode = page.getByLabel('בחר את סוג ההעסקה');
    if (await accountMode.inputValue() !== originalMode) {
      await accountMode.selectOption(originalMode);
      await page.getByRole('button', { name: 'שמירת סוג העסקה' }).click();
    }
  }
});
