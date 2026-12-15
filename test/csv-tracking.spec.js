const { test, expect } = require('@playwright/test');
const path = require('node:path');
const french = require('../plugin/translations/fr-FR.json');

const pluginDir = path.resolve(__dirname, '../plugin');
const source = 'https://csv.example.test/transactions.csv';

async function openPlugin(page, workbook, csv, requests, url = source) {
  await page.route('https://onlyoffice.github.io/**', route => route.fulfill({ body: '' }));
  await page.route(url, async route => {
    requests.push(route.request().headers().authorization);
    await route.fulfill({
      contentType: 'text/csv',
      headers: { 'access-control-allow-origin': '*' },
      body: csv,
    });
  });
  await page.route('https://plugin.example.test/**', route => {
    const file = new URL(route.request().url()).pathname.slice(1);
    return route.fulfill({ path: path.join(pluginDir, file) });
  });
  // The host bridge models the ONLYOFFICE workbook APIs used by the panel.
  await page.addInitScript(saved => {
    window.workbook = saved;
    function cell(address) {
      const [, letters, row] = /^([A-Z]+)([0-9]+)$/.exec(address);
      const column = [...letters].reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0);
      return { column, row: Number(row) };
    }
    function letters(column) {
      const letter = String.fromCharCode(65 + (column - 1) % 26);
      return column <= 26 ? letter : letters(Math.floor((column - 1) / 26)) + letter;
    }
    function sheet(name) {
      const cells = window.workbook[name];
      return {
        GetUsedRange() {
          return {
            GetRowsCount: () => Math.max(1, ...Object.keys(cells).map(key => cell(key).row)),
            GetColumnsCount: () => Math.max(1, ...Object.keys(cells).map(key => cell(key).column)),
          };
        },
        GetRange(address) {
          const [start, end = start] = address.split(':');
          const keys = [];
          const first = cell(start);
          const last = cell(end);
          for (let row = first.row; row <= last.row; row++) {
            const columns = [];
            for (let col = first.column; col <= last.column; col++) {
              columns.push(letters(col) + row);
            }
            keys.push(columns);
          }
          return {
            SetNumberFormat() {},
            GetValue: () => start === end ? cells[start] ?? '' : keys.map(row => row.map(key => cells[key] ?? '')),
            SetValue(values) {
              keys.forEach((row, i) => row.forEach((key, j) => {
                cells[key] = Array.isArray(values) ? values[i][j] : values;
              }));
            },
            GetFormula: () => '',
          };
        },
      };
    }
    window.Api = {
      GetSheet: name => window.workbook[name] && sheet(name),
      AddSheet(name) {
        window.workbook[name] = {};
        return sheet(name);
      },
      GetAllPivotTables: () => [],
    };
    window.Asc = { plugin: { callCommand(command, close, recalculate, callback) { callback(command()); } } };
  }, workbook);
  await page.goto('https://plugin.example.test/index.html');
  await page.evaluate(() => Asc.plugin.init());
}

test('CSV settings follow the shared workbook and each reader supplies their token', async ({ browser, page }) => {
  const requests = [];
  await openPlugin(page, {}, 'label,key,total\n\n"Paris, FR",0001,12.5\nLyon,0002,10\n\n', requests);
  await page.getByLabel('Export URL').fill(source);
  await page.getByLabel('Bearer token').fill('first-user-token');
  await page.getByLabel('Remember the token', { exact: false }).check();
  await page.getByRole('button', { name: 'Analyze CSV' }).click();
  await expect(page.locator('#csv-preview')).toContainText('Paris, FR');
  await page.getByLabel('Column identifying each row').selectOption('key');
  await page.getByLabel('total', { exact: true }).selectOption('number');
  await page.getByRole('button', { name: 'Save and import' }).click();
  await expect(page.getByRole('status')).toContainText('Rows refreshed: 2');
  const workbook = await page.evaluate(() => {
    window.workbook['CSV_Tracking'].D2 = 'Annotation';
    return window.workbook;
  });
  expect(workbook['CSV_Tracking']).toMatchObject({ A2: 'Paris, FR', B2: '0001', C2: 12.5 });
  expect(JSON.stringify(workbook)).not.toContain('first-user-token');

  const reader = await browser.newPage();
  try {
    await openPlugin(reader, workbook, 'total,key,label,extra\n20,0003,Nantes,x\n\n13,0001,Paris,y\n\n', requests);
    await expect(reader.getByLabel('Export URL')).toHaveValue(source);
    await expect(reader.getByLabel('Bearer token')).toHaveValue('');
    expect(requests).toEqual(['Bearer first-user-token', 'Bearer first-user-token']);
    await reader.getByLabel('Bearer token').fill('second-user-token');
    const confirmation = reader.getByLabel('Paste the URL from the export application');
    await expect(confirmation).toBeEmpty();
    await reader.getByRole('button', { name: 'Refresh CSV' }).click();
    await expect(reader.getByRole('status')).toContainText('Paste the URL from the export application');
    expect(requests).toHaveLength(2);
    await confirmation.fill('https://csv.example.test/other.csv');
    await reader.getByRole('button', { name: 'Refresh CSV' }).click();
    await expect(reader.getByRole('status')).toContainText('does not match');
    expect(requests).toHaveLength(2);
    await confirmation.fill(source);
    await reader.getByLabel('Remember the token', { exact: false }).check();
    await reader.getByRole('button', { name: 'Refresh CSV' }).click();
    await expect(reader.getByRole('status')).toContainText('New CSV columns');
    await expect(confirmation).toBeHidden();
    expect(await reader.evaluate(() => window.workbook['CSV_Tracking'])).toMatchObject({
      A2: 'Paris', B2: '0001', C2: 13, D2: 'Annotation', B3: '0002', B4: '0003',
    });
    expect(requests.at(-1)).toBe('Bearer second-user-token');
    await reader.reload();
    await reader.evaluate(() => Asc.plugin.init());
    await expect(reader.getByRole('status')).toContainText('Rows refreshed: 2');
    await expect(confirmation).toBeHidden();
    expect(requests.slice(2)).toEqual(['Bearer second-user-token', 'Bearer second-user-token']);
  } finally {
    await reader.close();
  }
});

test('a single-column tab-separated source keeps its text key and rejects a missing key', async ({ browser, page }) => {
  const requests = [];
  await openPlugin(page, {}, 'code\n0007', requests);
  await page.getByLabel('Delimiter').selectOption('tab');
  await page.getByLabel('Export URL').fill(source);
  await page.getByLabel('Bearer token').fill('reader-token');
  await page.getByRole('button', { name: 'Analyze CSV' }).click();
  await page.getByRole('button', { name: 'Save and import' }).click();
  await expect(page.getByRole('status')).toContainText('Rows refreshed: 1');
  const workbook = await page.evaluate(() => window.workbook);
  expect(workbook['CSV_Tracking']).toMatchObject({ A1: 'code', A2: '0007' });

  const reader = await browser.newPage();
  try {
    await openPlugin(reader, workbook, 'other\tdescription\n0007\tParis', requests);
    await reader.getByLabel('Bearer token').fill('reader-token');
    await reader.getByLabel('Paste the URL from the export application').fill(source);
    await reader.getByRole('button', { name: 'Refresh CSV' }).click();
    await expect(reader.getByRole('status')).toContainText('A configured column is missing');
    expect(await reader.evaluate(() => window.workbook)).toEqual(workbook);
  } finally {
    await reader.close();
  }
});

test('the panel defaults to English and supports a French editor locale', async ({ page }) => {
  await openPlugin(page, {}, 'label,key\nParis,0001', []);
  await expect(page).toHaveTitle('CSV Tracking');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('button', { name: 'Analyze CSV' })).toBeVisible();

  await page.getByLabel('Export URL').fill(source);
  await page.getByLabel('Bearer token').fill('reader-token');
  await page.getByRole('button', { name: 'Analyze CSV' }).click();
  await expect(page.getByLabel('Column identifying each row')).toBeVisible();

  await page.evaluate(dictionary => {
    Asc.plugin.tr = text => dictionary[text] || text;
    Asc.plugin.onTranslate();
  }, french);
  await expect(page).toHaveTitle('Suivi CSV');
  const help = page.locator('#help');
  await expect(help.locator('ol')).toBeHidden();
  await help.getByText('Aide et documentation').click();
  await expect(help.locator('ol')).toContainText('clé unique et stable');
  await expect(help.getByRole('link')).toHaveCount(4);
  await help.locator('summary').press('Enter');
  await expect(help.locator('ol')).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.getByLabel('Colonne identifiant chaque ligne')).toBeVisible();
  await expect(page.getByLabel('key').locator('option[value="number"]')).toHaveText('Nombre');
  await page.getByRole('button', { name: 'Enregistrer et importer' }).click();
  await expect(page.getByRole('status')).toContainText('1 ligne(s) actualisée(s)');
});

test('theme changes call the SDK handler and the close button closes the panel', async ({ page }) => {
  await openPlugin(page, {}, 'id\n1', []);
  const calls = await page.evaluate(() => {
    const calls = [];
    Asc.plugin.onThemeChangedBase = theme => calls.push(theme.type);
    Asc.plugin.executeCommand = (command, value) => calls.push([command, value]);
    Asc.plugin.onThemeChanged({ type: 'dark' });
    Asc.plugin.button();
    return calls;
  });
  expect(calls).toEqual(['dark', ['close', '']]);
  await expect(page.locator('html')).toHaveClass('dark-theme');
  await page.evaluate(() => Asc.plugin.onThemeChanged({ type: 'light' }));
  await expect(page.locator('html')).not.toHaveClass('dark-theme');
});

test('CSV import falls back when Web Locks access is denied', async ({ page }) => {
  const requests = [];
  await openPlugin(page, {}, 'label,key\nParis,0001', requests);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'locks', {
      value: {
        request: () => Promise.reject(new DOMException('The request was denied.', 'SecurityError')),
      },
    });
  });
  await page.getByLabel('Export URL').fill(source);
  await page.getByLabel('Bearer token').fill('reader-token');
  await page.getByRole('button', { name: 'Analyze CSV' }).click();
  await page.getByRole('button', { name: 'Save and import' }).click();
  await expect(page.getByRole('status')).toContainText('Rows refreshed: 1');
  expect(await page.evaluate(() => window.workbook['CSV_Tracking'])).toMatchObject({
    A2: 'Paris', B2: '0001',
  });
  expect(requests).toEqual(['Bearer reader-token', 'Bearer reader-token']);
});

test('existing generic workbooks retain their original tracking worksheet', async ({ page }) => {
  const config = {
    version: 1, source, id: '12345678-1234-1234-1234-123456789abc', separator: ',',
    key: 'id', columns: [{ name: 'id', type: 'text' }], keepMissing: true,
  };
  await openPlugin(page, {
    'Suivi CSV': { A1: 'id', A2: '0001', B1: 'Annotation', B2: 'Checked' },
    'Configuration suivi CSV': { A1: 'Configuration suivi CSV v1', A2: JSON.stringify(config) },
  }, 'id\n0002\n0001', []);
  await expect(page.getByLabel('Export URL')).toHaveValue(source);
  await page.getByLabel('Bearer token').fill('reader-token');
  await page.getByLabel('Paste the URL from the export application').fill(source);
  await page.getByRole('button', { name: 'Refresh CSV' }).click();
  await expect(page.getByRole('status')).toContainText('Rows refreshed: 2');
  const workbook = await page.evaluate(() => window.workbook);
  expect(workbook['Suivi CSV']).toMatchObject({ A2: '0001', B2: 'Checked', A3: '0002' });
  expect(workbook.CSV_Tracking).toBeUndefined();
});
