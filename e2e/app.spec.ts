import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const sample = (n: string) => fileURLToPath(new URL(`../samples/${n}`, import.meta.url));
const shot = (name: string) => `screenshots/${name}.png`;

test.describe.configure({ mode: 'serial' });

test('полный сценарий: выписка Swedbank → остаток → исправление → перезагрузка → повтор → отмена', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-light');
  await page.goto('/');
  await expect(page.getByText('Пока неизвестно')).toBeVisible();
  await expect(page.getByText('Загрузите выписку из банка')).toBeVisible();
  await page.screenshot({ path: shot('01_empty'), fullPage: true });

  await page.setInputFiles('input[type=file]', sample('synthetic_swedbank_oct.csv'));
  await expect(page.getByText('Итог проверки')).toBeVisible();
  await expect(page.getByText('Swedbank — выписка CSV', { exact: false })).toBeVisible();
  await page.screenshot({ path: shot('02_preview'), fullPage: true });
  await page.getByRole('button', { name: 'Загрузить 10 операций' }).click();

  await expect(page.getByText('Октябрь 2026')).toBeVisible();
  await expect(page.getByText('Не потрачено в октябре')).toBeVisible();
  // доход 2100 + 300 = 2400; траты 182,72; откладываю 0
  await expect(page.locator('.big')).toHaveText('€2 217,28');

  await page.getByRole('button', { name: /Откладываю/ }).click();
  await page.getByLabel('Сумма, €').fill('1500');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.locator('.big')).toHaveText('€717,28');

  // Перевод себе на Revolut ошибочно посчитан тратой — исправляем
  await page.getByRole('button', { name: /Pervedimas į Revolut/ }).click();
  await page.getByLabel('Перевод себе — не трата').check();
  await page.getByRole('button', { name: 'Готово' }).click();
  await expect(page.locator('.big')).toHaveText('€817,28');
  await page.screenshot({ path: shot('03_october'), fullPage: true });

  // Данные сохраняются после перезапуска
  await page.reload();
  await expect(page.getByText('Ноябрь 2026')).toBeVisible();
  await expect(page.getByText('ожидается, как в октябре', { exact: false })).toBeVisible();
  await expect(page.getByText('Операции загружены по 14.10.2026', { exact: false })).toBeVisible();
  await page.screenshot({ path: shot('04_november_expected'), fullPage: true });
  await page.getByRole('button', { name: 'Предыдущий месяц' }).click();
  await expect(page.locator('.big')).toHaveText('€817,28');

  // Повторная загрузка того же файла ничего не добавляет
  await page.setInputFiles('input[type=file]', sample('synthetic_swedbank_oct.csv'));
  await expect(page.getByText('Новых операций нет', { exact: false }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /Загрузить 0 операций/ })).toBeDisabled();
  await page.screenshot({ path: shot('05_reimport'), fullPage: true });
  await page.getByRole('button', { name: 'Назад' }).click();

  // Отмена загрузки
  await page.getByRole('button', { name: 'Настройки' }).click();
  await page.screenshot({ path: shot('06_settings'), fullPage: true });
  await page.getByRole('button', { name: /История загрузок/ }).click();
  await page.getByRole('button', { name: /Отменить загрузку \(/ }).click();
  await page.getByRole('button', { name: 'Отменить загрузку', exact: true }).click();
  await expect(page.getByText(/^Отменена \d/)).toBeVisible();
  await page.getByRole('button', { name: 'Назад' }).click();
  await page.getByRole('button', { name: 'Назад' }).click();
  await expect(page.getByText('Пока неизвестно')).toBeVisible();
});

test('XML ISO 20022 и литовская CSV в Windows-1257', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-light');
  await page.goto('/');
  await page.setInputFiles('input[type=file]', sample('synthetic_swedbank_camt053.xml'));
  await expect(page.getByText('ISO 20022', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Загрузить 3 операции' }).click();
  await expect(page.getByText('Октябрь 2026')).toBeVisible();
  await page.setInputFiles('input[type=file]', sample('synthetic_swedbank_lt_cp1257.csv'));
  await expect(page.getByText('по содержимому', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Ona Pavyzdytė').first()).toBeVisible();
  await page.screenshot({ path: shot('07_lt_preview'), fullPage: true });
});

test('тёмная тема', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-dark');
  await page.goto('/');
  await page.setInputFiles('input[type=file]', sample('synthetic_swedbank_oct.csv'));
  await page.getByRole('button', { name: 'Загрузить 10 операций' }).click();
  await expect(page.getByText('Не потрачено в октябре')).toBeVisible();
  await page.screenshot({ path: shot('08_dark'), fullPage: true });
});

test('service worker регистрируется и управляет страницей (WebKit)', async ({ page }, info) => {
  test.skip(info.project.name !== 'iphone-light');
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});

// Playwright не умеет перезагружать страницу офлайн в WebKit, поэтому работу из кэша проверяем в Chromium.
test('работает без интернета после первого открытия', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Пока неизвестно')).toBeVisible();
  await context.setOffline(false);
});
