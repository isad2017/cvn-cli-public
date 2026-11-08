/**
 * Playwright-based scraper for CVN Publicaciones section.
 *
 * Navigates to the CVN editor's Actividad Científica section,
 * expands the "Publicaciones, documentos científicos y técnicos" subsection,
 * and extracts DataGrid rows with pagination support.
 */

import {
  CVN_EDITOR_URL,
} from "./config.js";

/**
 * Extract all publicaciones from the CVN editor.
 *
 * @param {import('playwright').Page} page - Authenticated Playwright page
 * @returns {Promise<object[]>} Array of publication records
 */
export async function extractPublicacionesData(page) {
  // Navigate to the CVN editor, let the GWT app initialize
  await page.goto(CVN_EDITOR_URL);
  await page.waitForTimeout(5000);

  // Dismiss cookie consent dialog if present
  try {
    const acceptBtn = page.locator("button:has-text('Aceptar todas las cookies')").first();
    await acceptBtn.click({ timeout: 3000 });
    await page.waitForTimeout(2000);
  } catch {
    // Also try "Accept All Cookies"
    try {
      const acceptBtn = page.locator("button:has-text('Accept All Cookies')").first();
      await acceptBtn.click({ timeout: 3000 });
      await page.waitForTimeout(2000);
    } catch {
      // No cookie dialog
    }
  }

  // Step 1: Click "Actividad científica y tecnológica" in the main sidebar
  // Use regular click (not force) so GWT handlers work
  await page.locator("text=Actividad científica y tecnológica").first().click();
  await page.waitForTimeout(5000);

  // Step 2: Click "Publicaciones científicas y técnicas" sub-section link
  await page.locator("text=Publicaciones científicas y técnicas").first().click();
  await page.waitForTimeout(5000);

  // Wait for the DataGrid to render (look for publication type keywords)
  try {
    await page.waitForFunction(
      () => {
        const tables = document.querySelectorAll("table table table");
        for (const t of tables) {
          if (/Artículo|Revista|Capítulo/.test(t.textContent || "")) return true;
        }
        return false;
      },
      { timeout: 15000 },
    );
  } catch {
    console.warn("DataGrid may not have loaded fully.");
  }
  await page.waitForTimeout(2000);

  // Click "Todos" in the page-size selector to load all 33 publications
  // We need to find the right select — it's inside the publicaciones DataGrid section
  const selects = page.locator("select.tamanioPaginadoListBox");
  const selectCount = await selects.count();

  for (let i = 0; i < selectCount; i++) {
    const sel = selects.nth(i);
    const currentValue = await sel.inputValue().catch(() => "");
    if (currentValue === "5") {
      // This might be the publicaciones select — try changing to Todos
      try {
        await sel.selectOption("Todos");
        await page.waitForTimeout(4000);

        // Check if DataGrid updated with more rows
        const rowCount = await page.evaluate(() => {
          const tables = document.querySelectorAll("table table table");
          for (const t of tables) {
            if (t.textContent.includes("Artículo") || t.textContent.includes("Revista")) {
              return t.querySelectorAll("tr").length - 1; // minus header
            }
          }
          return 0;
        });

        if (rowCount > 5) {
          console.log(`Loaded all publications (${rowCount} rows)`);
          break;
        }
      } catch {
        // Try next select
      }
    }
  }
  await page.waitForTimeout(2000);

  // Extract data
  const allData = await extractPublicationRows(page);
  return allData;
}

/**
 * Extract publication rows from the currently visible DataGrid page.
 *
 * GWT DataGrids use deeply nested tables. The actual data table is
 * at the 3rd+ nesting level and contains recognizable text like
 * "Artículo" or "Revista" in the type column.
 *
 * @param {import('playwright').Page} page
 * @returns {Promise<object[]>}
 */
async function extractPublicationRows(page) {
  return page.evaluate(() => {
    // Find the innermost data table by looking for specific text patterns
    const allTables = document.querySelectorAll("table table table");
    for (const table of allTables) {
      const text = table.textContent || "";
      if (
        text.includes("Artículo") ||
        text.includes("Revista") ||
        text.includes("Capítulo")
      ) {
        // This is the data table — extract rows
        const rows = table.querySelectorAll("tr");
        const results = [];

        for (const row of rows) {
          const tds = row.querySelectorAll("td");
          const vals = Array.from(tds)
            .map((td) => td.textContent?.trim() || "")
            .filter(Boolean);

          // Skip header row and rows with too few columns
          if (vals.length < 3) continue;
          if (vals[0] === "Título de la publicación") continue;

          results.push({
            titulo: vals[0] || "",
            nombrePublicacion: vals[1] || "",
            tipo: vals[2] || "",
            fecha: vals[3] || "",
            fuente: vals[4] || "",
          });
        }

        return results;
      }
    }

    return [];
  });
}
