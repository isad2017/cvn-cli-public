/**
 * Playwright-based scraper for CVN Divulgación section.
 *
 * Navigates to the CVN editor's Actividad Científica section,
 * expands the "Actividades de divulgación" subsection,
 * and extracts DataGrid rows.
 */

import { CVN_EDITOR_URL } from "./config.js";

/**
 * Extract all divulgacion activities from the CVN editor.
 *
 * @param {import('playwright').Page} page - Authenticated Playwright page
 * @returns {Promise<object[]>} Array of divulgacion records
 */
export async function extractDivulgacionData(page) {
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

  // Click "Actividad científica y tecnológica" - use force to bypass overlays
  await page
    .locator("text=Actividad científica y tecnológica")
    .first()
    .click({ force: true });
  await page.waitForTimeout(5000);

  // Click "Actividades de divulgación"
  await page
    .locator("text=Actividades de divulgación")
    .first()
    .click({ force: true });
  await page.waitForTimeout(5000);

  // Wait for DataGrid to load
  try {
    await page.waitForFunction(
      () => {
        const tables = document.querySelectorAll("table table table");
        for (const t of tables) {
          if (
            /Nombre del evento|Entidad organizadora|Título del trabajo/.test(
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
  return await extractDivulgacionRows(page);
}

/**
 * Extract divulgacion rows from the DataGrid.
 */
async function extractDivulgacionRows(page) {
  return page.evaluate(() => {
    const allTables = document.querySelectorAll("table table table");
    for (const table of allTables) {
      const text = table.textContent || "";
      if (
        text.includes("Nombre del evento") ||
        text.includes("Entidad organizadora") ||
        text.includes("Título del trabajo")
      ) {
        const rows = table.querySelectorAll("tr");
        const results = [];

        for (const row of rows) {
          const tds = row.querySelectorAll("td");
          if (tds.length < 5) continue;

          // Skip header row
          if (tds[1]?.textContent?.trim() === "Título del trabajo") continue;

          results.push({
            titulo: tds[1]?.textContent?.trim() || "",
            nombreEvento: tds[2]?.textContent?.trim() || "",
            entidadOrganizadora: tds[3]?.textContent?.trim() || "",
            fecha: tds[4]?.textContent?.trim() || "",
          });
        }

        return results;
      }
    }
    return [];
  });
}
