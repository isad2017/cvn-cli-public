import { CVN_EDITOR_URL } from "./config.js";

export async function extractPeriodosData(page) {
  await page.goto(CVN_EDITOR_URL);
  await page.waitForTimeout(5000);
  try {
    await page
      .locator("button:has-text('Aceptar todas las cookies')")
      .first()
      .click({ timeout: 3000 });
    await page.waitForTimeout(2000);
  } catch {
    try {
      await page
        .locator("button:has-text('Accept All Cookies')")
        .first()
        .click({ timeout: 3000 });
      await page.waitForTimeout(2000);
    } catch {}
  }
  await page
    .locator("text=Actividad científica y tecnológica")
    .first()
    .click({ force: true });
  await page.waitForTimeout(5000);
  await page
    .locator("text=Períodos de actividad")
    .first()
    .click({ force: true });
  await page.waitForTimeout(5000);
  try {
    await page.waitForFunction(
      () => {
        for (const t of document.querySelectorAll("table table table"))
          if (/Entidad que concede|Título/.test(t.textContent || ""))
            return true;
        return false;
      },
      { timeout: 15000 },
    );
  } catch {}
  await page.waitForTimeout(2000);
  const sels = page.locator("select.tamanioPaginadoListBox");
  for (let i = 0; i < (await sels.count()); i++) {
    if (
      (await sels
        .nth(i)
        .inputValue()
        .catch(() => "")) === "5"
    ) {
      try {
        await sels.nth(i).selectOption("Todos");
        await page.waitForTimeout(4000);
        break;
      } catch {}
    }
  }
  await page.waitForTimeout(2000);
  return page.evaluate(() => {
    for (const t of document.querySelectorAll("table table table")) {
      if (/Entidad que concede|Título/.test(t.textContent || "")) {
        const r = [];
        for (const row of t.querySelectorAll("tr")) {
          const tds = row.querySelectorAll("td");
          if (tds.length < 5 || tds[1]?.textContent?.trim() === "Título")
            continue;
          r.push({
            titulo: tds[1]?.textContent?.trim() || "",
            entidad: tds[2]?.textContent?.trim() || "",
            tipoEntidad: tds[3]?.textContent?.trim() || "",
            fecha: tds[4]?.textContent?.trim() || "",
          });
        }
        return r;
      }
    }
    return [];
  });
}
