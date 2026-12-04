const { test, expect } = require('@playwright/test');
const { startHost, origin, token, exportUrl } = require('./host.cjs');

const tutorial = Boolean(process.env.CSV_TRACKING_TUTORIAL);

async function pauseForTutorial(page, text) {
  if (!tutorial) return;
  const readingTime = Math.max(4500, text.split(/\s+/).length * 400);
  await page.waitForTimeout(readingTime);
}

test('payment formulas and pivot totals follow a live CSV refresh', async ({ page }) => {
  const host = await startHost();
  try {
    await page.goto(origin);
    const editor = page.frameLocator('iframe[name="frameEditor"]');
    const panel = editor.frameLocator('iframe[src*="/plugin/index.html"]');
    const input = panel.getByLabel('Export URL');
    await expect(input).toBeVisible({ timeout: 60_000 });
    const status = panel.getByRole('status');
    const trackingSheet = editor.locator('[tabtitle="CSV_Tracking"]');

    const select = async (range) => {
      const nameBox = editor.locator('#ce-cell-name');
      await nameBox.click();
      await nameBox.press('Control+a');
      await nameBox.pressSequentially(range);
      await nameBox.press('Enter');
    };
    const enter = async (range, value) => {
      await select(range);
      await page.keyboard.press('F2');
      // Insert formulas as a unit so the editor's autocomplete cannot intercept Enter.
      await page.keyboard.insertText(value);
      await page.keyboard.press('Enter');
    };

    await pauseForTutorial(page, 'Track payments in ONLYOFFICE. Import a CSV, convert cents to euros, and summarize the results in a pivot table.');
    await input.fill(exportUrl);
    await panel.getByLabel('Bearer token').fill(token);
    await pauseForTutorial(page, 'Enter the export URL and bearer token, then select Analyze CSV to preview the payments.');
    await panel.getByRole('button', { name: 'Analyze CSV' }).click();
    await expect(panel.locator('#csv-preview')).toContainText('Dues');
    await panel.getByLabel('Column identifying each row').selectOption('ID');
    await panel.getByLabel('Cents', { exact: true }).selectOption('number');
    await pauseForTutorial(page, 'Choose ID as the row key and keep it as text to preserve leading zeros. Set Cents to Number, then click Save and import.');
    await panel.getByRole('button', { name: 'Save and import' }).click();
    await expect(status).toContainText('Rows refreshed: 2. New rows: 2.');

    // Use the real plugin bridge to read values from the editor's canvas-based workbook.
    const state = () => panel.locator('body').evaluate(() => new Promise(resolve => {
      Asc.plugin.callCommand(function () {
        const tracking = Api.GetSheet('CSV_Tracking');
        return {
          key: tracking.GetRange('A2').GetValue(),
          header: tracking.GetRange('D1').GetValue(),
          formula: tracking.GetRange('D3').GetFormula(),
          values: tracking.GetRange('D2:D4').GetValue(),
          format: tracking.GetRange('D4').GetNumberFormat(),
          templateFormat: tracking.GetRange('D3').GetNumberFormat(),
          newFormula: tracking.GetRange('D4').GetFormula(),
          newKey: tracking.GetRange('A4').GetValue(),
          note: tracking.GetRange('E2').GetValue(),
          pivots: Api.GetAllPivotTables().map(pivot => ({
            source: pivot.GetSource().GetAddress(true, true, 'xlA1', false).replace(/\$/g, ''),
            values: pivot.GetTableRange1().GetValue(),
            charts: pivot.GetParent().GetAllCharts().length,
          })),
        };
      }, false, false, resolve);
    }));

    await trackingSheet.click();
    await pauseForTutorial(page, 'Open CSV_Tracking. In D1, add a new column named Paid (EUR). The CSV still supplies the first three columns.');
    await enter('D1', 'Paid (EUR)');
    await pauseForTutorial(page, 'In D2, type =C2/100. Divide the number of cents by 100 to get the amount in euros.');
    await enter('D2', '=C2/100');
    await select('D2');
    await pauseForTutorial(page, 'Enter =C3/100 in D3 to convert the second payment. The new CSV row will inherit the formula from this row.');
    await enter('D3', '=C3/100');
    await expect.poll(async () => (await state()).formula.replace(/\s/g, '')).toBe('=C3/100');
    await select('D2:D3');
    await pauseForTutorial(page, 'Select D2:D3 and press Ctrl+1 to open Number format.');
    await page.keyboard.press('Control+1');
    const format = editor.locator('.modal').filter({ hasText: 'Number format' });
    await format.locator('#format-settings-combo-format input').click();
    await pauseForTutorial(page, 'Choose Currency as the category.');
    await format.getByRole('menuitemcheckbox', { name: 'Currency', exact: true }).click();
    await format.locator('#format-settings-combo-symbols input').click();
    const euro = format.getByRole('menuitemcheckbox', { name: /^€ Français \(France\)$/ });
    await euro.scrollIntoViewIfNeeded();
    await pauseForTutorial(page, 'In Symbols, choose the euro (€).');
    await euro.click();
    await pauseForTutorial(page, 'Check the preview and keep two decimal places. Click OK to apply the euro format.');
    await format.getByRole('button', { name: 'OK' }).click();
    await pauseForTutorial(page, 'In E1, enter Note. In E2, type Reviewed next to payment 0001. The note follows the payment ID on refresh.');
    await enter('E1', 'Note');
    await enter('E2', 'Reviewed');

    await select('A1:D3');
    await editor.getByRole('tab', { name: 'Insert', exact: true }).click();
    await pauseForTutorial(page, 'Select A1:D3, including the headers and the euro formulas. On the Insert tab, select Pivot Table.');
    await editor.getByRole('button', { name: 'Pivot Table', exact: true }).click();
    const pivotDialog = editor.getByRole('dialog').filter({ hasText: 'Create pivot table' });
    await expect(pivotDialog.getByRole('textbox').first()).toHaveValue('CSV_Tracking!$A$1:$D$3');
    await pauseForTutorial(page, 'Check the source range, leave New sheet selected, and click OK.');
    await pivotDialog.getByRole('button', { name: 'OK' }).click();
    const checkField = name => editor.locator('.has-checkbox')
      .filter({ hasText: name }).locator('label.checkbox__shape').click();
    await pauseForTutorial(page, 'Check Label in the field list. The editor adds it to Rows so the pivot groups payments by label.');
    await checkField(/^Label$/);
    await pauseForTutorial(page, 'Check Paid (EUR) to add it to Values. For this numeric field, the editor uses Sum.');
    await checkField(/^Paid \(EUR\)$/);
    const pivotValues = (dues, workshop, total) => [
      ['Row Labels', 'Sum of Paid (EUR)'],
      ['Dues', dues],
      ['Workshop', workshop],
      ['Grand Total', total],
    ];
    await expect.poll(async () => (await state()).pivots).toEqual([
      { source: 'A1:D3', values: pivotValues('12.5', '20', '32.5'), charts: 0 },
    ]);
    await pauseForTutorial(page, 'The pivot now shows €12.50 for Dues and €20.00 for Workshop, with a total of €32.50.');

    await select('A3:B5');
    await editor.getByRole('tab', { name: 'Insert', exact: true }).click();
    await pauseForTutorial(page, 'Select A3:B5 with the two labels and their totals. Leave out Grand Total, then choose Insert → Chart.');
    await editor.getByRole('button', { name: 'Chart', exact: true }).click();
    await pauseForTutorial(page, 'Choose Pie to see each label’s share of the total.');
    await editor.locator('[aria-label="Pie"]').click();
    await expect.poll(async () => (await state()).pivots[0].charts).toBe(1);

    host.advance();
    await panel.getByLabel('Bearer token').fill(token);
    await panel.getByLabel('Paste the URL from the export application').fill(exportUrl);
    await pauseForTutorial(page, 'The export now has payment 0003 and an updated Workshop payment. Enter your token, paste the export URL again, and click Refresh CSV.');
    await panel.getByRole('button', { name: 'Refresh CSV' }).click();
    await expect(status).toContainText('Rows refreshed: 3. New rows: 1. Pivot tables refreshed: 1.');
    await expect.poll(async () => (await state()).pivots).toEqual([
      { source: 'A1:D4', values: pivotValues('20', '25', '45'), charts: 1 },
    ]);
    await pauseForTutorial(page, 'The pivot updates to €20.00 for Dues and €25.00 for Workshop. The pie reflects the new proportions.');

    const updated = await state();
    expect(updated).toMatchObject({
      key: '0001', newKey: '0003', note: 'Reviewed', header: 'Paid (EUR)',
      values: [['12.5'], ['25'], ['7.5']],
    });
    expect(updated.newFormula.replace(/\s/g, '')).toBe('=C4/100');
    expect(updated.templateFormat).toContain('€');
    expect(updated.format).toBe(updated.templateFormat);
    await trackingSheet.click();
    await select('D4');
    await pauseForTutorial(page, 'Back on CSV_Tracking, D4 inherited =C4/100 and the euro format. Reviewed stayed with payment 0001.');
  } finally {
    await host.close();
  }
});
