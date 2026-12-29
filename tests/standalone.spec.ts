import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { utils, write } from 'xlsx';

const attendance =
  'No\tTMNo\tEnNo\tName GMNo\tMode\tDateTime\n1\t1\t1\tTEST EMPLOYEE 1\t0\t2026/10/01 09:00:00\n2\t1\t1\tTEST EMPLOYEE 1\t0\t2026/10/01 13:00:00\n3\t1\t1\tTEST EMPLOYEE 1\t0\t2026/10/01 20:00:00\n4\t1\t1\tTEST EMPLOYEE 1\t0\t2026/10/03 09:00:00';

/** @brief Verify the deployed static calculator when every API request is unavailable. */
test('standalone upload calculates holidays and exports CSV without login or API calls', async ({
  page,
}) => {
  const apiRequests: string[] = [];
  await page.route('**/api/**', (route) => {
    apiRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto('/#/login');
  await expect(page.getByRole('button', { name: 'Report', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'midnight');
  await expect(page.getByRole('link', { name: 'Employees', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: 'Upload an attendance or salary file' }),
  ).toBeVisible();
  await page.getByLabel('Monthly attendance', { exact: true }).setInputFiles({
    name: 'Attendance.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(attendance),
  });
  await page.getByLabel('Salary list', { exact: true }).setInputFiles({
    name: 'Salary.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('TEST EMPLOYEE\t20800'),
  });
  await page.getByLabel(/^Office start time/).fill('09:00');
  await page.getByLabel(/^Office end time/).fill('18:00');
  await page.getByRole('spinbutton').fill('60');
  await page.getByLabel('Holiday date 1', { exact: true }).fill('2026-10-02');
  await page.getByRole('button', { name: 'Remove holiday row 2' }).click();
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect(page.getByRole('tab')).toHaveCount(1);
  await expect(page.getByRole('columnheader', { name: 'IN', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'OUT', exact: true })).toBeVisible();
  await expect(page.getByLabel('Total salary', { exact: true })).toHaveText('800.00');
  await expect(page.getByLabel('Grand total salary', { exact: true })).toHaveText('4,154.85');
  await expect(page.getByLabel('Leave pay 2026-10')).toContainText('670.97');
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  const download = await downloading;
  const csv = await readFile((await download.path())!, 'utf8');
  expect(csv).toContain('4154.85');
  expect(csv).toContain('Present — OUT missing');
  await page.getByRole('link', { name: 'Back to setup' }).click();
  await expect(page.getByLabel(/^Office end time/)).toHaveValue('18:00');
  await page.reload();
  await expect(page.getByLabel('Grand total salary', { exact: true })).toHaveText('4,154.85');
  await page.getByRole('link', { name: 'Back to setup' }).click();
  await page.getByRole('button', { name: 'Clear Monthly attendance' }).click();
  await page.getByRole('button', { name: 'Clear Salary list' }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Clear Monthly attendance' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Clear Salary list' })).toHaveCount(0);
  expect(apiRequests).toEqual([]);
});

test('attendance and leave reports work without a salary upload', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/');
  await page.getByLabel('Monthly attendance', { exact: true }).setInputFiles({
    name: 'Attendance.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(attendance),
  });
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect(page.getByRole('tab', { name: /TEST EMPLOYEE/ })).toBeVisible();
  await expect(page.getByText('Present — OUT missing', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Grand total salary', { exact: true })).toHaveText('Unavailable');
});

test('reopens a saved file handle and recalculates using its latest contents', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('Salary.txt', { create: true });
    const stream = await handle.createWritable();
    await stream.write('TEST EMPLOYEE\t20800');
    await stream.close();
    Object.defineProperty(window, 'showOpenFilePicker', {
      configurable: true,
      value: async () => [handle],
    });
  });
  await page.getByRole('button', { name: 'Browse files' }).nth(1).click();
  await expect(page.getByRole('button', { name: 'Clear Salary list' })).toBeVisible();
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect(page.getByRole('tab', { name: /Monthly 20,800/ })).toBeVisible();
  await page.getByRole('link', { name: 'Back to setup' }).click();
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle('Salary.txt');
    const stream = await handle.createWritable();
    await stream.write('TEST EMPLOYEE\t22100');
    await stream.close();
  });
  await page.reload();
  await expect(page.getByRole('tab', { name: /Monthly 22,100/ })).toBeVisible();
});

test('Excel salary alone opens a report and the latest office time survives reload', async ({
  page,
}) => {
  await page.goto('/');
  const start = page.getByLabel(/^Office start time/);
  const end = page.getByLabel(/^Office end time/);
  await start.fill('08:45');
  await end.fill('17:45');
  const workbook = utils.book_new();
  utils.book_append_sheet(
    workbook,
    utils.aoa_to_sheet([
      ['Employee Name', 'Monthly Salary'],
      ['TEST EMPLOYEE', 20800],
    ]),
    'Salary',
  );
  await page.getByLabel('Salary list', { exact: true }).setInputFiles({
    name: 'Salary.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: write(workbook, { type: 'buffer', bookType: 'xlsx' }),
  });
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect(page.getByRole('tab', { name: /TEST EMPLOYEE/ })).toBeVisible();
  await expect(page.getByText('Attendance: Not supplied', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Back to setup' }).click();
  await expect(start).toHaveValue('08:45');
  await expect(end).toHaveValue('17:45');
  await end.fill('18:15');
  await page.reload();
  await page.getByRole('link', { name: 'Back to setup' }).click();
  await expect(start).toHaveValue('08:45');
  await expect(end).toHaveValue('18:15');
});

test('Drive files are remembered and reports are saved for the exact dates', async ({ page }) => {
  const key = 'a'.repeat(48);
  let live = attendance;
  const saves: { entries: unknown[][]; salaries: unknown[][] }[] = [];
  await page.route('https://script.google.com/**', (route) => {
    const body = route.request().postDataJSON();
    const reply = (value: object) =>
      route.fulfill({ json: value, headers: { 'Access-Control-Allow-Origin': '*' } });
    if (body.key !== key) return reply({ ok: false, error: 'This Drive link is not valid.' });
    if (body.action === 'list')
      return reply({
        ok: true,
        data: [
          { id: 'fp', name: 'FP Attendance', sheet: true, live: true },
          { id: 'pay', name: 'Salary.csv', sheet: false, live: false },
        ],
      });
    if (body.action === 'save') {
      saves.push(body);
      return reply({ ok: true, data: { url: 'https://docs.google.com/spreadsheets/d/TEST' } });
    }
    return reply({
      ok: true,
      data:
        body.id === 'fp'
          ? { name: 'FP Attendance.txt', text: live }
          : {
              name: 'Salary.csv',
              base64: Buffer.from('Name,Salary\nTEST EMPLOYEE,20800').toString('base64'),
            },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Browse files' })).toHaveCount(2);
  const pay = page.getByRole('button', { name: 'Salary list: choose from Google Drive' });
  await expect(pay).toBeDisabled();
  const field = page.getByLabel('Google Drive link');
  await field.fill('https://example.com/');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Paste the complete private Drive link.')).toBeVisible();
  await field.fill(`https://script.google.com/macros/s/TEST/exec?key=${key}`);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('FP Attendance', { exact: true })).toBeVisible();
  await pay.click();
  await page.getByRole('menuitem', { name: 'Salary.csv' }).click();
  await page.getByLabel(/^Start date/).fill('2026-10-02');
  await page.getByLabel(/^End date/).fill('2026-10-20');
  await page.getByRole('button', { name: 'Report', exact: true }).click();
  await expect(page.getByRole('tab', { name: /Monthly 20,800/ })).toBeVisible();
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('2026-10-02');
  await expect(page.getByLabel('To', { exact: true })).toHaveValue('2026-10-20');
  await expect(page.getByText('All employees saved in')).toBeVisible();
  expect(saves[0].salaries[0].slice(0, 5)).toEqual([
    '2026-10-02',
    '2026-10-20',
    '1',
    'TEST EMPLOYEE',
    20800,
  ]);
  expect(saves[0].entries).toHaveLength(19);
  expect(saves[0].entries[0]).toHaveLength(9);
  expect(saves[0].salaries[0]).toHaveLength(12);
  live += '\n5\t1\t2\tSECOND PERSON 2\t0\t2025/01/03 09:00:00';
  await page.reload();
  await expect(page.getByRole('tab')).toHaveCount(2);
  await page.getByRole('tab', { name: /SECOND PERSON/ }).click();
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('2026-10-02');
  await page.getByLabel('To', { exact: true }).fill('2026-10-10');
  const before = saves.length;
  await page.getByRole('button', { name: 'Save to Drive' }).click();
  await expect(page.getByText('All employees saved in')).toBeVisible();
  expect(saves.length).toBe(before + 1);
  await page.getByRole('link', { name: 'Back to setup' }).click();
  await page.getByLabel('Monthly attendance', { exact: true }).setInputFiles({
    name: 'Attendance.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from(attendance),
  });
  await expect(page.getByText('FP Attendance', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(field).toBeVisible();
});
