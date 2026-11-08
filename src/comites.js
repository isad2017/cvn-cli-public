/**
 * Playwright-based scraper for CVN Comités section.
 *
 * Navigates to the CVN editor's Actividad Científica section,
 * expands the "Comités científicos, técnicos y/o asesores" subsection,
 * and extracts DataGrid rows.
 */

import { CVN_EDITOR_URL } from "./config.js";

/**
 * Extract all comites from the CVN editor.
 *
 * @param {import('playwright').Page} page - Authenticated Playwright page
 * @returns {Promise<object[]>} Array of comite records
 */
export async function extractComitesData(page) {
  // Navigate to the CVN editor
  await page.goto(CVN_EDITOR_URL);
  await page.waitForTimeout(5000);

  // Dismiss cookie consent if present
  try {
    const acceptBtn = page
      .locator("button:has-text('Aceptar todas las cookies')")
      .first();
    await acceptBtn.click({ timeout: 3000 });
    await page.waitForTimeout(2000);
  } catch {
    try {
      const acceptBtn = page
        .locator("button:has-text('Accept All Cookies')")
        .first();
      await acceptBtn.click({ timeout: 3000 });
      await page.waitForTimeout(2000);
    } catch {}
  }

  // Click "Actividad científica y tecnológica"
  await page
    .locator("text=Actividad científica y tecnológica")
    .first()
    .click({ force: true });
  await page.waitForTimeout(5000);

  // Click "Comités científicos, técnicos y/o asesores"
  await page.locator("text=Comités científicos").first().click({ force: true });
  await page.waitForTimeout(5000);

  // Wait for DataGrid to load
  try {
    await page.waitForFunction(
      () => {
        const tables = document.querySelectorAll("table table table");
        for (const t of tables) {
          if (
            /Título del comité|Entidad de afiliación|Fecha de finalización/.test(
              t.textContent || "",
            )
          )
            return true;
        }
        return false;
      },
      { timeout: 15000 },
    );
  } catch {
    console.warn("DataGrid may not have loaded fully.");
  }
  await page.waitForTimeout(2000);

  // Change page size to show all records
  const selects = page.locator("select.tamanioPaginadoListBox");
  const selectCount = await selects.count();

  for (let i = 0; i < selectCount; i++) {
    const sel = selects.nth(i);
    const currentValue = await sel.inputValue().catch(() => "");
    if (currentValue === "5") {
      try {
        await sel.selectOption("Todos");
        await page.waitForTimeout(4000);
        break;
      } catch {}
    }
  }
  await page.waitForTimeout(2000);

  // Extract data
  return await extractComiteRows(page);
}

/**
 * Extract comite rows from the DataGrid.
 */
async function extractComiteRows(page) {
  return page.evaluate(() => {
    const allTables = document.querySelectorAll("table table table");
    for (const table of allTables) {
      const text = table.textContent || "";
      if (
        text.includes("Título del comité") ||
        text.includes("Entidad de afiliación")
      ) {
        const rows = table.querySelectorAll("tr");
        const results = [];

        for (const row of rows) {
          const tds = row.querySelectorAll("td");
          if (tds.length < 5) continue;

          // Skip header row
          if (tds[1]?.textContent?.trim() === "Título del comité") continue;

          results.push({
            titulo: tds[1]?.textContent?.trim() || "",
            entidadAfiliacion: tds[2]?.textContent?.trim() || "",
            tipoEntidad: tds[3]?.textContent?.trim() || "",
            fechaFin: tds[4]?.textContent?.trim() || "",
          });
        }

        return results;
      }
    }
    return [];
  });
}
