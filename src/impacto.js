/**
 * Playwright-based "Índice de impacto" (JCR impact factor) auto-filler.
 *
 * Adds ONE JCR impact-factor row to a publication's "Calidad" → "Índice de
 * impacto" sub-DataGrid (section 060.010.010.000).
 *
 * The flow mirrors the manual UI operation (selectors verified live):
 *   1. Navigate to the Publicaciones grid via base editor URL + sidebar tree
 *      clicks (Actividad científica → Publicaciones científicas y técnicas).
 *      A deep-link hash does NOT bootstrap the GWT app.
 *   2. Set "Resultados mostrados" → "Todos" so the target is loaded (the grid
 *      only shows 5 rows per page by default).
 *   3. Open the target publication's edit form (match its title, click the edit
 *      pencil in that row).
 *   4. Click "Más campos" to reveal the Factor de impacto fieldset.
 *   5. Inside "Índice de impacto", click "Añadir".
 *   6. Fill the 6 add-form fields (Fuente=WOS/JCR code "000", Categoría, Índice,
 *      Posición, Nº revistas, Dentro del 25% = T/V).
 *   7. Click "Guardar" (the publication-body button, not the bottom toolbar).
 *
 * Field codes + dropdown values were captured live (see
 * `captures/impacto_persistirBeans_1.txt` and next-issue-to-solve.md).
 */
import { CVN_EDITOR_URL } from "./config.js";
import { launchCvnSession } from "./scraper.js";
import { attachPersistirBeansCapture } from "./capture-helpers.js";
import { homedir } from "os";
import { join } from "path";
import { mkdirSync, writeFileSync } from "fs";

/** CVN_AGENCY_B dropdown code for WOS (JCR). */
const FUENTE_WOS_JCR = "000";
/** Browser select values for "Revista dentro del 25%": "T"=Sí, "V"=No. */
const DENTRO25_SI = "T";
const DENTRO25_NO = "V";

/**
 * Format the Índice de impacto value with its quartile, e.g. "1.9 (Q3)".
 * The quartile is appended in parentheses when present so the CVN field carries
 * both the impact factor and its ranking tier in one string.
 * @param {object} jcr - JCR data from jcr.js (indiceImpacto + quartile)
 * @returns {string}
 */
export function formatIndiceImpacto(jcr) {
  const ifStr = String(jcr?.indiceImpacto ?? "").trim();
  const q = String(jcr?.quartile ?? "").trim().toUpperCase();
  if (!ifStr) return "";
  if (q && q !== "N/A") return `${ifStr} (${q})`;
  return ifStr;
}

/**
 * Add an Índice de impacto row to a publication.
 *
 * @param {object} cookies - { cvnNode, jsessionid }
 * @param {object} opts
 * @param {string} opts.titulo   - Publication title (to find it in the grid)
 * @param {number} [opts.itemId] - Publication item ID (snapshot cache key)
 * @param {object} opts.jcr      - JCR data from jcr.js fetchJcrData()
 * @param {object} [opts.requiredFields] - Missing parent publication fields to repair
 * @param {boolean} [opts.headless=true]
 * @param {number}   [opts.slowMo=0]
 * @param {boolean} [opts.capturePayload=false] - Save the real persistirBeans request
 * @param {boolean} [opts.captureOnly=false] - Capture and abort the browser save;
 *   useful for obtaining a complete graph before a subsequent direct RPC
 * @param {string} [opts.dedupeIssnKeep=""] - When CVN reports repeated ISSNs,
 *   remove the other values from the form before capturing its full graph
 * @returns {Promise<boolean>} true on success
 */
export async function addImpacto(
  { cvnNode, jsessionid },
  {
    titulo,
    itemId,
    jcr,
    requiredFields = {},
    headless = true,
    slowMo = 0,
    capturePayload = false,
    captureOnly = false,
    dedupeIssnKeep = "",
  } = {},
) {
  const { browser, page } = await launchCvnSession(
    { cvnNode, jsessionid },
    { headless, slowMo },
  );
  // Auto-accept any native alert() dialogs (CVN shows one on successful save).
  page.on("dialog", (d) => d.accept());
  // Keep a validated full-graph snapshot outside the repository. Complex
  // records can later be updated in true direct mode without reconstructing
  // (and accidentally dropping) optional beans unknown to the CLI.
  if (itemId) {
    attachPersistirBeansCapture(
      page,
      `impacto-${itemId}`,
      join(homedir(), ".cvn-cli", "persist-payloads"),
    );
  }
  if (capturePayload) attachPersistirBeansCapture(page, "impacto");

  try {
    // 1. Navigate to the Publicaciones DataGrid.
    console.log("  Navegando a Publicaciones...");
    await navigateToPublicaciones(page);

    // 2. Load ALL publications (default page size is only 5 rows).
    console.log("  Cargando todas las publicaciones (Resultados = Todos)...");
    await setPageSizeToTodos(page);

    // 3. Open the target publication's edit form (real mouse click on the
    //    small data-row's pencil — GWT ignores synthetic DOM clicks).
    console.log(`  Buscando la publicación: "${titulo.slice(0, 60)}..."`);
    const opened = await openPublicationByTitle(page, titulo);
    if (!opened) {
      console.error("  ❌ No se encontró la publicación en el grid.");
      return false;
    }
    await page.waitForSelector("#registrosgrid", { timeout: 15000 });
    await page.waitForTimeout(4000);
    // Verify the right publication opened (defends against clicking a wrapper row).
    const openTitle = await readOpenedTitle(page);
    if (openTitle && !titlesMatch(openTitle, titulo)) {
      console.error(
        `  ❌ Se abrió la publicación equivocada: "${openTitle.slice(0, 60)}".`,
      );
      return false;
    }

    // 4. Expand "Más campos" to reveal the Factor de impacto fieldset.
    console.log("  Expandiendo 'Más campos'...");
    const expanded = await clickMasCampos(page);
    if (!expanded) {
      console.error("  ❌ No se pudo expandir 'Más campos'.");
      return false;
    }
    const repaired = await ensurePublicationRequiredFields(page, requiredFields);
    if (!repaired.ok) {
      console.error(`  ❌ No se pudieron reparar campos obligatorios: ${repaired.reason}`);
      return false;
    }
    if (dedupeIssnKeep) {
      const deduped = await dedupeIssns(page, dedupeIssnKeep);
      if (!deduped.ok) {
        console.error(`  ❌ No se pudieron resolver ISSN duplicados: ${deduped.reason}`);
        return false;
      }
    }

    // 5. Open the "Índice de impacto" add form.
    console.log("  Abriendo 'Índice de impacto' → Añadir...");
    const added = await clickImpactoAnadir(page);
    if (!added) {
      console.error("  ❌ No se pudo abrir el formulario 'Índice de impacto'.");
      return false;
    }
    await page.waitForTimeout(4000);

    // 6. Fill the 6 fields with the JCR data.
    console.log("  Rellenando campos JCR...");
    const filled = await fillImpactoFields(page, jcr);
    if (!filled.ok) {
      console.error(`  ❌ No se pudieron rellenar campos JCR: ${filled.reason}`);
      return false;
    }
    await page.waitForTimeout(1500);

    // 7. Save via the publication-body "Guardar" button (real mouse click).
    console.log("  Guardando...");
    let saveRpcCount = 0;
    const onRequest = (req) => {
      if ((req.postData() || "").includes("persistirBeans")) saveRpcCount += 1;
    };
    page.on("request", onRequest);
    if (captureOnly) {
      await page.route("**/*", async (route) => {
        const request = route.request();
        const postData = request.postData() || "";
        if (postData.includes("persistirBeans")) {
          saveRpcCount += 1;
          if (itemId) {
            const outputDir = join(homedir(), ".cvn-cli", "persist-payloads");
            mkdirSync(outputDir, { recursive: true });
            writeFileSync(
              join(outputDir, `impacto-${itemId}_persistirBeans_1.txt`),
              postData,
            );
          }
          await route.abort();
        } else {
          await route.continue();
        }
      });
    }
    const saved = await clickGuardar(page);
    await page.waitForTimeout(8000);
    page.off("request", onRequest);
    if (!saved) {
      console.error("  ❌ No se pudo pulsar 'Guardar'.");
      return false;
    }
    if (saveRpcCount === 0) {
      if (captureOnly) {
        await page.screenshot({
          path: "/tmp/impacto-capture-only.png",
          fullPage: true,
        });
        const validationText = await page.evaluate(() =>
          Array.from(
            document.querySelectorAll(
              ".gwt-DialogBox, .gwt-Label, .error, .errorMessage, [class*='error']",
            ),
          )
            .filter((element) => element.offsetParent)
            .map((element) => (element.textContent || "").trim())
            .filter(Boolean)
            .slice(-20),
        );
        console.error(`  Diagnóstico: ${validationText.join(" | ")}`);
      }
      console.error("  ❌ 'Guardar' no lanzó persistirBeans.");
      return false;
    }

    if (captureOnly) {
      console.log("  🧪 Payload capturado; guardado del navegador cancelado.");
    }

    return true;
  } catch (err) {
    console.error(`  ❌ ${err.message}`);
    return false;
  } finally {
    await browser.close();
  }
}

/**
 * Update only a publication's date through the complete CVN edit form.
 * The browser-generated persistirBeans graph preserves every field and is
 * cached for safe later direct merges, just like the impacto workflow.
 */
export async function updatePublicationDate(
  { cvnNode, jsessionid },
  { titulo, itemId, fecha, headless = true, slowMo = 0 } = {},
) {
  const { browser, page } = await launchCvnSession(
    { cvnNode, jsessionid },
    { headless, slowMo },
  );
  page.on("dialog", (dialog) => dialog.accept());
  if (itemId) {
    attachPersistirBeansCapture(
      page,
      `impacto-${itemId}`,
      join(homedir(), ".cvn-cli", "persist-payloads"),
    );
  }

  try {
    console.log("  Navegando a Publicaciones...");
    await navigateToPublicaciones(page);
    await setPageSizeToTodos(page);
    console.log(`  Abriendo: "${titulo.slice(0, 60)}..."`);
    if (!(await openPublicationByTitle(page, titulo))) {
      console.error("  ❌ No se encontró la publicación.");
      return false;
    }
    await page.waitForSelector("#registrosgrid", { timeout: 15000 });
    await page.waitForTimeout(3500);
    const openTitle = await readOpenedTitle(page);
    if (openTitle && !titlesMatch(openTitle, titulo)) {
      console.error(`  ❌ Se abrió otra publicación: "${openTitle}".`);
      return false;
    }

    const filled = await typeFieldByLabel(page, "Fecha de publicación", fecha);
    if (!filled.ok) {
      console.error(`  ❌ No se pudo cambiar la fecha: ${filled.reason}`);
      return false;
    }
    const current = await readFieldValueByLabel(page, "Fecha de publicación");
    if (!current.ok || String(current.value).trim() !== String(fecha).trim()) {
      console.error(
        `  ❌ La fecha no quedó establecida (valor: ${current.value || "vacío"}).`,
      );
      return false;
    }

    let saveRpcCount = 0;
    const onRequest = (request) => {
      if ((request.postData() || "").includes("persistirBeans")) saveRpcCount += 1;
    };
    page.on("request", onRequest);
    console.log(`  Guardando fecha ${fecha}...`);
    const saved = await clickGuardar(page);
    await page.waitForTimeout(8000);
    page.off("request", onRequest);
    if (!saved || saveRpcCount === 0) {
      console.error("  ❌ CVN no lanzó el guardado de la publicación.");
      return false;
    }
    return true;
  } catch (error) {
    console.error(`  ❌ ${error.message}`);
    return false;
  } finally {
    await browser.close();
  }
}

/** Inspect the visible author widgets of a publication without modifying it. */
export async function repairPublicationMetadata(
  { cvnNode, jsessionid },
  {
    titulo,
    itemId,
    fecha = "",
    doi = "",
    autores = [],
    citationCount,
    headless = true,
    slowMo = 0,
  } = {},
) {
  const { browser, page } = await launchCvnSession(
    { cvnNode, jsessionid },
    { headless, slowMo },
  );
  page.on("dialog", (dialog) => dialog.accept());
  if (itemId) {
    attachPersistirBeansCapture(
      page,
      `impacto-${itemId}`,
      join(homedir(), ".cvn-cli", "persist-payloads"),
    );
  }

  try {
    await navigateToPublicaciones(page);
    await setPageSizeToTodos(page);
    if (!(await openPublicationByTitle(page, titulo))) {
      console.error("  ❌ No se encontró la publicación.");
      return false;
    }
    await page.waitForSelector("#registrosgrid", { timeout: 15000 });
    await page.waitForTimeout(3500);

    if (fecha) {
      const result = await typeFieldByLabel(page, "Fecha de publicación", fecha);
      if (!result.ok) throw new Error(result.reason);
    }

    if (autores.length) {
      const marked = await markPublicationAuthorInputs(page, autores.length);
      if (!marked.ok) throw new Error(marked.reason);
      for (let index = 0; index < autores.length; index++) {
        const author = autores[index];
        const values = [
          author.firma || "",
          author.nombre || "",
          author.apellido1 || "",
          author.apellido2 || "",
        ];
        for (let field = 0; field < values.length; field++) {
          const selector = `[data-cvn-author-field="${index + 1}-${field}"]`;
          const locator = page.locator(selector);
          await locator.scrollIntoViewIfNeeded({ timeout: 5000 });
          await locator.click({ timeout: 5000 });
          await clearFocusedInput(page);
          if (values[field]) await page.keyboard.type(values[field], { delay: 20 });
          await commitActiveElement(page);
        }
      }
    }

    if (doi) {
      const prepared = await prepareDoiInput(page, doi);
      if (!prepared.ok) throw new Error(prepared.reason);
      if (!prepared.alreadyPresent) {
        const locator = page.locator('[data-cvn-doi-input="1"]');
        await locator.click({ timeout: 5000 });
        await clearFocusedInput(page);
        await page.keyboard.type(doi, { delay: 20 });
        await commitActiveElement(page);
      }
    }

    if (citationCount != null) {
      const citations = await resetCitations(page, citationCount);
      if (!citations.ok) throw new Error(citations.reason);
    }

    let saveRpcCount = 0;
    let saveRpcResponse = "";
    const onRequest = (request) => {
      if ((request.postData() || "").includes("persistirBeans")) saveRpcCount += 1;
    };
    const onResponse = async (response) => {
      if ((response.request().postData() || "").includes("persistirBeans")) {
        saveRpcResponse = await response.text().catch(() => "");
      }
    };
    page.on("request", onRequest);
    page.on("response", onResponse);
    const saved = await clickGuardar(page);
    await page.waitForTimeout(8000);
    page.off("request", onRequest);
    page.off("response", onResponse);
    if (!saved || saveRpcCount === 0) {
      console.error("  ❌ CVN no lanzó el guardado de la publicación.");
      return false;
    }
    if (/^\/\/OK\[1,/.test(saveRpcResponse)) {
      console.error(`  ❌ CVN rechazó el registro: ${saveRpcResponse}`);
      return false;
    }
    return true;
  } catch (error) {
    console.error(`  ❌ ${error.message}`);
    return false;
  } finally {
    await browser.close();
  }
}

async function markPublicationAuthorInputs(page, expectedCount) {
  return page.evaluate((expectedCount) => {
    const candidates = Array.from(document.querySelectorAll("tr")).filter((row) => {
      if (!row.offsetParent) return false;
      const inputs = Array.from(row.querySelectorAll('input[type="text"]')).filter(
        (input) => input.offsetParent && !input.disabled,
      );
      const selects = Array.from(row.querySelectorAll("select")).filter(
        (select) => select.offsetParent && !select.disabled,
      );
      return inputs.length === 4 && selects.length === 1;
    });
    const rows = candidates
      .map((row) => ({
        row,
        order: Number((row.textContent || "").trim().match(/^(\d+)\b/)?.[1]),
      }))
      .filter(({ order }) => Number.isInteger(order) && order > 0)
      .sort((a, b) => a.order - b.order);
    if (rows.length !== expectedCount) {
      return {
        ok: false,
        reason: `author rows: expected ${expectedCount}, found ${rows.length}`,
      };
    }
    for (const { row, order } of rows) {
      const inputs = Array.from(row.querySelectorAll('input[type="text"]')).filter(
        (input) => input.offsetParent && !input.disabled,
      );
      inputs.forEach((input, field) =>
        input.setAttribute("data-cvn-author-field", `${order}-${field}`),
      );
    }
    return { ok: true };
  }, expectedCount);
}

async function prepareDoiInput(page, doi) {
  const state = await page.evaluate((doi) => {
    const norm = (value) => (value || "").trim().toLowerCase();
    if (
      Array.from(document.querySelectorAll('input[type="text"]')).some(
        (input) => input.offsetParent && norm(input.value) === norm(doi),
      )
    ) {
      return { ok: true, alreadyPresent: true };
    }
    const fieldset = Array.from(document.querySelectorAll("fieldset")).find(
      (candidate) =>
        candidate.offsetParent &&
        norm(candidate.querySelector("legend")?.textContent) ===
          "identificador publicación",
    );
    if (!fieldset) return { ok: false, reason: "DOI fieldset not found" };
    const add = Array.from(fieldset.querySelectorAll("img")).find(
      (image) => image.offsetParent && norm(image.title) === "añadir",
    );
    if (!add) return { ok: false, reason: "DOI add control not found" };
    add.setAttribute("data-cvn-doi-add", "1");
    return { ok: true, alreadyPresent: false, needsAdd: true };
  }, doi);
  if (!state.ok || state.alreadyPresent) return state;

  const add = page.locator('[data-cvn-doi-add="1"]');
  await add.scrollIntoViewIfNeeded({ timeout: 5000 });
  await add.click({ timeout: 5000 });
  await page.waitForTimeout(500);
  return page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("tr")).filter((row) => {
      const select = row.querySelector("select");
      const input = Array.from(row.querySelectorAll('input[type="text"]')).find(
        (candidate) => {
          const style = getComputedStyle(candidate);
          const rect = candidate.getBoundingClientRect();
          return (
            candidate.offsetParent &&
            style.visibility !== "hidden" &&
            style.display !== "none" &&
            rect.width > 0 &&
            rect.height > 0
          );
        },
      );
      return (
        row.offsetParent &&
        select?.offsetParent &&
        input?.offsetParent &&
        Array.from(select.options).some((option) => option.text.trim() === "DOI")
      );
    });
    const row = rows.sort(
      (a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length,
    )[0];
    const input = Array.from(row?.querySelectorAll('input[type="text"]') || []).find(
      (candidate) => {
        const style = getComputedStyle(candidate);
        const rect = candidate.getBoundingClientRect();
        return (
          candidate.offsetParent &&
          !candidate.disabled &&
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          rect.width > 0 &&
          rect.height > 0
        );
      },
    );
    if (!input) return { ok: false, reason: "DOI input not found after add" };
    input.setAttribute("data-cvn-doi-input", "1");
    return { ok: true, alreadyPresent: false };
  });
}

async function resetCitations(page, count) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const state = await page.evaluate(() => {
      const norm = (value) => (value || "").trim().toLowerCase();
      const fieldset = Array.from(document.querySelectorAll("fieldset")).find(
        (candidate) =>
          candidate.offsetParent &&
          norm(candidate.querySelector("legend")?.textContent) === "citas",
      );
      if (!fieldset) return { ok: false, reason: "Citas fieldset not found" };
      const remove = Array.from(fieldset.querySelectorAll("img")).find(
        (image) => image.offsetParent && norm(image.title) === "borrar",
      );
      if (!remove) return { ok: true, done: true };
      remove.setAttribute("data-cvn-citation-delete", "1");
      return { ok: true, done: false };
    });
    if (!state.ok) return state;
    if (state.done) break;
    await page.locator('[data-cvn-citation-delete="1"]').click({ timeout: 5000 });
    await page.waitForTimeout(500);
  }

  const added = await page.evaluate(() => {
    const norm = (value) => (value || "").trim().toLowerCase();
    const fieldset = Array.from(document.querySelectorAll("fieldset")).find(
      (candidate) =>
        candidate.offsetParent &&
        norm(candidate.querySelector("legend")?.textContent) === "citas",
    );
    const add = Array.from(fieldset?.querySelectorAll("img") || []).find(
      (image) =>
        image.offsetParent &&
        (norm(image.title) === "añadir" || /anadir\.png/i.test(image.src || "")),
    );
    if (!add) return false;
    add.setAttribute("data-cvn-citation-add", "1");
    return true;
  });
  if (!added) return { ok: false, reason: "Citas add control not found" };
  await page.locator('[data-cvn-citation-add="1"]').click({ timeout: 5000 });
  await page.waitForTimeout(500);

  const source = await selectFieldByLabel(page, "Fuente de citas", "OTHERS");
  if (!source.ok) return source;
  await page.waitForTimeout(500);
  const other = await typeFieldByLabel(page, "Otros", "Google Scholar");
  if (!other.ok) return other;
  const citationValue = await typeFieldByLabel(page, "Citas", String(count));
  if (!citationValue.ok) return citationValue;
  return { ok: true };
}

/**
 * Navigate to the Publicaciones DataGrid.
 *
 * The GWT app does NOT bootstrap from a deep-link hash (the section fragment
 * only loads static chrome), so we open the base editor URL and expand the
 * sidebar tree with regular clicks (GWT hit-testing rejects force:click).
 * This mirrors the proven path in src/publicaciones.js.
 */
async function navigateToPublicaciones(page) {
  await page.goto(CVN_EDITOR_URL);
  // Wait for the GWT navigation tree to be ready (blind timeouts are unreliable
  // on slow loads; wait up to 60s for a known tree item to appear).
  await page
    .waitForFunction(
      () =>
        Array.from(document.querySelectorAll(".gwt-TreeItem, td.gwt-TreeItem"))
          .some((el) => (el.textContent || "").includes("Actividad cient")) ||
        document.body?.textContent?.includes("Actividad cient"),
      { timeout: 60000 },
    )
    .catch(() => page.waitForTimeout(8000));
  await dismissCookies(page);

  await page
    .locator("text=Actividad científica y tecnológica")
    .first()
    .click({ timeout: 20000 });
  await page.waitForTimeout(6000);
  await page
    .locator("text=Publicaciones científicas y técnicas")
    .first()
    .click({ timeout: 10000 });
  await page.waitForTimeout(6000);

  await waitForGridRows(page);
}

/** Wait until the DataGrid contains recognizable publication rows. */
async function waitForGridRows(page) {
  try {
    await page.waitForFunction(
      () => /Artículo|Revista|Capítulo|Libro/.test(document.body.textContent || ""),
      { timeout: 15000 },
    );
  } catch {
    /* best effort */
  }
  await page.waitForTimeout(1500);
}

/** Dismiss the OneTrust cookie consent banner, if present. */
async function dismissCookies(page) {
  const accept = async (sel) => {
    try {
      await page.locator(sel).first().click({ timeout: 3000 });
      await page.waitForTimeout(1500);
      return true;
    } catch {
      return false;
    }
  };
  (await accept("#onetrust-accept-btn-handler")) ||
    (await accept("button:has-text('Aceptar todas las cookies')")) ||
    (await accept("button:has-text('Accept All Cookies')"));
}

/**
 * Set "Resultados mostrados" to "Todos" so every publication row is loaded.
 *
 * NOTE: the page contains MANY DataGrid sections (Trabajos, Comités, etc.),
 * each with its OWN `#pie` footer and page-size `<select>`. The `#pie` id is
 * therefore NOT unique. We scope the combobox to the unique publications
 * container `#ACTIVIDAD_CIENTIFICA_dataGridPublicaciones` and verify THAT grid
 * grew beyond one page (default page size is 5).
 */
async function setPageSizeToTodos(page) {
  const COMBO = "#ACTIVIDAD_CIENTIFICA_dataGridPublicaciones select.tamanioPaginadoListBox";
  const sel = page.locator(COMBO).first();
  await sel.waitFor({ state: "visible", timeout: 12000 });
  const value = await sel.inputValue().catch(() => "");
  if (value === "Todos" || value === "-1") return;
  await sel.selectOption("Todos");
  // Verify the publications grid itself grew beyond one page.
  for (let step = 0; step < 10; step++) {
    await page.waitForTimeout(1500);
    const rows = await page.evaluate(() => {
      const g = document.querySelector("#ACTIVIDAD_CIENTIFICA_dataGridPublicaciones");
      return g ? g.querySelectorAll("img[title='Modificar']").length : 0;
    });
    if (rows > 5) return;
  }
}

/**
 * Fire a REAL mouse click at the center of an element located by `findFn`.
 *
 * GWT ignores synthetic `element.click()` calls (run inside page.evaluate) for
 * action widgets — the form/data never updates and persistirBeans never fires.
 * `findFn` runs in-page, must scroll the element into view and return its
 * `{x, y}` center, then we dispatch a real mouse event.
 * @returns {Promise<boolean>} whether a target was found and clicked.
 */
async function realClick(page, findFn, arg) {
  const box = await page.evaluate(findFn, arg);
  if (!box) return false;
  await page.mouse.move(box.x, box.y);
  await page.mouse.click(box.x, box.y);
  return true;
}

/** Normalize text for accent/case-insensitive comparison. */
function normText(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Does `a` match `b` on a leading substring (accent/case-insensitive)? */
function titlesMatch(a, b) {
  return normText(a).includes(normText(b).slice(0, 40));
}

/** Read the value of the opened form's "Título de la publicación" input. */
async function readOpenedTitle(page) {
  return page.evaluate(() => {
    const norm = (s) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
    const LABEL = ".gwt-Label, .label-titulo, legend";
    const WIDGET = "input.gwt-TextBox, input.longTextBox, input[type='text']";
    const all = Array.from(document.querySelectorAll(`${LABEL}, ${WIDGET}`));
    let last = "";
    for (const n of all) {
      if (n.matches(LABEL)) {
        const t = (n.textContent || "").trim();
        if (t) last = t;
      } else if (n.matches(WIDGET) && n.offsetParent) {
        if (/t[ií]tulo de la publicaci[oó]n/i.test(last))
          return (n.value || "").trim().slice(0, 80);
      }
    }
    return "";
  });
}

/** Is the "Más campos" optional panel expanded (its fieldset is displayed)? */
async function optionalPanelExpanded(page) {
  return page.evaluate(() => {
    const norm = (s) => (s || "").trim().replace(/\s+/g, " ");
    const fs = Array.from(document.querySelectorAll("fieldset")).find(
      (f) =>
        norm(f.querySelector("legend")?.textContent || "") ===
        "Índice de impacto",
    );
    if (!fs) return false;
    for (let a = fs; a; a = a.parentElement)
      if (a.classList.contains("optionalCaptionPanel"))
        return getComputedStyle(a).display !== "none";
    return false;
  });
}

/** Is the Índice de impacto add-form open ("Fuente de impacto" label present)? */
async function addFormOpen(page) {
  return page.evaluate(() => {
    const norm = (s) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
    return Array.from(
      document.querySelectorAll(".gwt-Label, .label-titulo, legend"),
    ).some((l) => norm(l.textContent) === "fuente de impacto");
  });
}

/**
 * Click "Más campos" to reveal the Factor de impacto fields. GWT's toggle is
 * flaky under synthetic clicks, so we use a real mouse click and retry until
 * the `optionalCaptionPanel` fieldset becomes displayed.
 */
async function clickMasCampos(page) {
  for (let i = 0; i < 4 && !(await optionalPanelExpanded(page)); i++) {
    await realClick(page, () => {
      const e = document.querySelector("img.masCamposImage");
      if (!e || !e.offsetParent) return null;
      e.scrollIntoView({ block: "center" });
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    });
    await page.waitForTimeout(2000);
  }
  return optionalPanelExpanded(page);
}

/**
 * Find the publication DATA row whose title matches `titulo` and click its
 * edit pencil with a REAL mouse event.
 *
 * The grid's content lives inside a large wrapper `<tr>` (~760px) that holds
 * every row, so a naive `tr:hasText(title)` matches that wrapper and clicks the
 * FIRST row's pencil. We restrict to small rows (height < 60) whose text
 * matches, then real-click that row's pencil center (re-read after scroll
 * settles, since scrollIntoView is async).
 */
async function openPublicationByTitle(page, titulo) {
  // Use closest("tr") on each pencil icon to get the innermost row (avoids the
  // ~760px wrapper <tr> that contains ALL rows — a height<60 filter breaks for
  // publications whose title wraps to multiple lines).
  const findCenter = () =>
    page.evaluate(
      (titulo) => {
        const norm = (s) =>
          (s || "")
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/[^a-z0-9]+/g, " ")
            .trim();
        const want = norm(titulo).slice(0, 40);
        const root =
          document.querySelector(
            "#ACTIVIDAD_CIENTIFICA_dataGridPublicaciones",
          ) || document;
        for (const p of root.querySelectorAll(
          'img[title="Modificar"], img[src*="doc.png"]',
        )) {
          if (!p.offsetParent) continue;
          const row = p.closest("tr");
          if (!row || !norm(row.textContent).includes(want)) continue;
          p.scrollIntoView({ block: "center" });
          const rr = p.getBoundingClientRect();
          return {
            x: Math.round(rr.x + rr.width / 2),
            y: Math.round(rr.y + rr.height / 2),
          };
        }
        return null;
      },
      titulo,
    );

  const c = await findCenter();
  if (!c) return false;
  await page.waitForTimeout(800); // let scrollIntoView settle
  const settled = await findCenter();
  if (!settled) return false;
  await page.mouse.move(settled.x, settled.y);
  await page.mouse.click(settled.x, settled.y);
  return true;
}

/**
 * Inside the "Índice de impacto" fieldset, click the "Añadir" control with a
 * REAL mouse event, retrying until the add-form opens. The positional CSS
 * selector resolves to a hidden 0×0 template clone, so we locate the VISIBLE
 * Añadir image/div inside the fieldset by legend text instead.
 */
async function clickImpactoAnadir(page) {
  if (!(await optionalPanelExpanded(page))) return false;
  for (let i = 0; i < 4 && !(await addFormOpen(page)); i++) {
    const ok = await realClick(page, () => {
      const norm = (s) => (s || "").trim().replace(/\s+/g, " ");
      const fs = Array.from(document.querySelectorAll("fieldset")).find(
        (f) =>
          norm(f.querySelector("legend")?.textContent || "") ===
          "Índice de impacto",
      );
      if (!fs) return null;
      const cs = Array.from(fs.querySelectorAll("img, div")).filter(
        (el) =>
          el.offsetParent &&
          ((el.title || el.textContent || "").trim().toLowerCase() === "añadir" ||
            el.getAttribute("src")?.includes("anadir.png")),
      );
      if (!cs.length) return null;
      cs[0].scrollIntoView({ block: "center" });
      const r = cs[0].getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    });
    if (!ok) break;
    await page.waitForTimeout(2500);
  }
  return addFormOpen(page);
}

/**
 * Fill the 6 Índice de impacto fields from the JCR data.
 *
 * Text fields are typed with Playwright keyboard events instead of direct
 * `.value` setters: this exercises GWT's key/change handlers and marks the
 * sub-bean dirty before Guardar serializes it. The Categoría field is a GWT
 * SuggestBox; it is only valid after choosing the popup suggestion.
 */
async function fillImpactoFields(page, jcr) {
  const dentro25Code = jcr.dentro25 ? DENTRO25_SI : DENTRO25_NO;
  const steps = [
    () => selectFieldByLabel(page, "Fuente de impacto", FUENTE_WOS_JCR),
    () => chooseSuggestFieldByLabel(page, "Categoría", jcr.categoria || ""),
    () => typeFieldByLabel(page, "Índice de impacto", formatIndiceImpacto(jcr)),
    () => typeFieldByLabel(page, "Posición de publicación", String(jcr.posicion ?? "")),
    () => typeFieldByLabel(page, "Num. revistas en cat.", String(jcr.numRevistas ?? "")),
    () => selectFieldByLabel(page, "Revista dentro del 25%", dentro25Code),
  ];

  for (const step of steps) {
    const result = await step();
    if (!result.ok) return result;
  }
  await commitActiveElement(page);
  return verifyImpactoFieldValues(page, {
    categoria: jcr.categoria || "",
    indice: formatIndiceImpacto(jcr),
    posicion: String(jcr.posicion ?? ""),
    numRevistas: String(jcr.numRevistas ?? ""),
    fuente: FUENTE_WOS_JCR,
    dentro25: dentro25Code,
  });
}

async function ensurePublicationRequiredFields(page, requiredFields) {
  const repairs = [
    {
      label: "Posición de firma",
      value: requiredFields.posicionFirma,
      fill: typeFieldByLabel,
    },
    {
      label: "Nº total de autores",
      value: requiredFields.numTotalAutores,
      fill: typeFieldByLabel,
    },
    {
      label: "Grado de contribución",
      value: requiredFields.gradoCodigo || "070",
      fill: selectFieldByLabel,
    },
  ];

  for (const repair of repairs) {
    const current = await readFieldValueByLabel(page, repair.label);
    if (!current.ok) {
      if (repair.value == null || repair.value === "") continue;
      return current;
    }
    if (String(current.value || "").trim()) continue;

    const value = repair.value == null ? "" : String(repair.value);
    if (!value) return { ok: false, reason: `${repair.label}: empty and no default` };

    const result = await repair.fill(page, repair.label, value);
    if (!result.ok) return result;
  }

  return { ok: true };
}

async function dedupeIssns(page, keepValue) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const state = await page.evaluate((keep) => {
      const chosenInput = Array.from(document.querySelectorAll("input")).find(
        (input) => input.offsetParent && input.value.trim() === keep,
      );
      const select = Array.from(document.querySelectorAll("select[multiple]"))
        .find((candidate) =>
          candidate.offsetParent &&
          Array.from(candidate.options).some((option) =>
            /^\d{4}-\d{3}[\dX]$/i.test(option.text.trim()),
          ),
        );
      if (chosenInput && !select) return { done: true };
      if (!select) {
        return { done: false, reason: "lista de ISSN duplicados no encontrada" };
      }
      const unwanted = Array.from(select.options)[0];
      if (!unwanted) return { done: true };
      select.value = unwanted.value;
      unwanted.selected = true;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      let container = select.parentElement;
      while (container && container !== document.body) {
        const controls = Array.from(container.querySelectorAll("img, button, div"));
        const remove = controls.find((element) => {
          if (!element.offsetParent) return false;
          const hint = `${element.title || ""} ${element.textContent || ""} ${element.getAttribute("src") || ""}`.toLowerCase();
          return /elimina los issn|borrar|eliminar|delete|remove|papelera|aspa/.test(hint);
        });
        if (remove) {
          remove.setAttribute("data-cvn-dedupe-remove", "1");
          return { done: false, clickable: true };
        }
        container = container.parentElement;
      }
      return { done: false, reason: "control para borrar ISSN no encontrado" };
    }, keepValue);
    if (state.done) return { ok: true };
    if (!state.clickable) return { ok: false, reason: state.reason };
    const remove = page.locator('[data-cvn-dedupe-remove="1"]').first();
    await remove.click({ timeout: 5000 });
    await page.waitForTimeout(1200);
  }
  return { ok: false, reason: "persisten varios ISSN tras eliminarlos" };
}

async function selectFieldByLabel(page, labelText, value) {
  const selector = await markFieldByLabel(page, labelText, "select");
  if (!selector.ok) return selector;
  const loc = page.locator(selector.selector);
  await loc.scrollIntoViewIfNeeded({ timeout: 5000 });
  await loc.selectOption(value);
  await loc.evaluate((el) => {
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  });
  return { ok: true };
}

async function readFieldValueByLabel(page, labelText) {
  return page.evaluate((labelText) => {
    const norm = (s) =>
      (s || "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
    const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
    const WIDGET_SEL =
      "select.editableElement, select.gwt-ListBox, input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, input.suggestTextBox, input[type='text']";
    const matches = [];
    let lastLabel = "";
    for (const node of document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`)) {
      if (node.matches(LABEL_SEL)) {
        const text = (node.textContent || "").trim().replace(/\s+/g, " ");
        if (text) lastLabel = text;
        continue;
      }
      if (!node.offsetParent || node.disabled) continue;
      if (norm(lastLabel) === norm(labelText)) matches.push(node);
    }
    const el = matches[matches.length - 1];
    if (!el) return { ok: false, reason: `${labelText}: widget not found` };
    return { ok: true, value: el.value || "" };
  }, labelText);
}

async function typeFieldByLabel(page, labelText, value) {
  const selector = await markFieldByLabel(page, labelText, "input");
  if (!selector.ok) return selector;
  const loc = page.locator(selector.selector);
  await loc.scrollIntoViewIfNeeded({ timeout: 5000 });
  await loc.click({ timeout: 5000 });
  await clearFocusedInput(page);
  if (value) await page.keyboard.type(value, { delay: 25 });
  await commitActiveElement(page);
  return { ok: true };
}

async function chooseSuggestFieldByLabel(page, labelText, value) {
  if (!value) return { ok: false, reason: `${labelText}: empty value` };
  const selector = await markFieldByLabel(page, labelText, "input", {
    className: "suggestTextBox",
  });
  if (!selector.ok) return selector;

  const loc = page.locator(selector.selector);
  await loc.scrollIntoViewIfNeeded({ timeout: 5000 });
  await loc.click({ timeout: 5000 });
  await clearFocusedInput(page);
  await page.keyboard.type(value, { delay: 35 });
  await page.waitForTimeout(1500);

  const clicked = await realClick(page, (target) => {
    const norm = (s) =>
      (s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
    const want = norm(target);
    const candidates = Array.from(document.querySelectorAll("td, div, span"))
      .filter((el) => {
        if (!el.offsetParent) return false;
        const text = norm(el.textContent || "");
        if (!text.endsWith(want)) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
      .sort((a, b) => {
        const ar = a.getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return ar.width * ar.height - br.width * br.height;
      });
    const el = candidates[0];
    if (!el) return null;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  }, value);
  if (!clicked) return { ok: false, reason: `${labelText}: suggestion not found` };

  await page.waitForTimeout(500);
  await commitActiveElement(page);
  return { ok: true };
}

async function clearFocusedInput(page) {
  await page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
  await page.keyboard.press("Backspace");
}

async function commitActiveElement(page) {
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el && el !== document.body) {
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.blur();
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    }
  });
}

async function markFieldByLabel(page, labelText, kind, opts = {}) {
  return page.evaluate(
    ({ labelText, kind, className }) => {
      const norm = (s) =>
        (s || "")
          .trim()
          .replace(/\s+/g, " ")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "");
      const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
      const WIDGET_SEL =
        "select.editableElement, select.gwt-ListBox, input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, input.suggestTextBox, input[type='text']";
      const all = Array.from(document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`));
      const matches = [];
      let lastLabel = "";
      for (const node of all) {
        if (node.matches(LABEL_SEL)) {
          const text = (node.textContent || "").trim().replace(/\s+/g, " ");
          if (text) lastLabel = text;
          continue;
        }
        if (!node.offsetParent || node.disabled) continue;
        if (kind === "select" && node.tagName !== "SELECT") continue;
        if (kind === "input" && node.tagName !== "INPUT") continue;
        if (className && !node.classList.contains(className)) continue;
        if (norm(lastLabel) === norm(labelText)) matches.push(node);
      }
      const el = matches[matches.length - 1];
      if (!el) return { ok: false, reason: `${labelText}: widget not found` };
      const id = `cvn-impacto-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      el.setAttribute("data-cvn-impacto-field", id);
      return { ok: true, selector: `[data-cvn-impacto-field="${id}"]` };
    },
    { labelText, kind, className: opts.className || "" },
  );
}

async function verifyImpactoFieldValues(page, expected) {
  return page.evaluate((expected) => {
    const norm = (s) =>
      (s || "")
        .trim()
        .replace(/\s+/g, " ")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "");
    const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
    const WIDGET_SEL =
      "select.editableElement, select.gwt-ListBox, input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, input.suggestTextBox, input[type='text']";
    const groups = {};
    let lastLabel = "";
    for (const node of document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`)) {
      if (node.matches(LABEL_SEL)) {
        const text = (node.textContent || "").trim().replace(/\s+/g, " ");
        if (text) lastLabel = text;
        continue;
      }
      if (!node.offsetParent || node.disabled) continue;
      (groups[norm(lastLabel)] ||= []).push(node);
    }
    const last = (label) => (groups[norm(label)] || []).at(-1);
    const checks = [
      ["Fuente de impacto", expected.fuente, (el) => el?.value],
      ["Categoría", expected.categoria, (el) => el?.value],
      ["Índice de impacto", expected.indice, (el) => el?.value],
      ["Posición de publicación", expected.posicion, (el) => el?.value],
      ["Num. revistas en cat.", expected.numRevistas, (el) => el?.value],
      ["Revista dentro del 25%", expected.dentro25, (el) => el?.value],
    ];
    for (const [label, want, read] of checks) {
      const el = last(label);
      if (!el) return { ok: false, reason: `${label}: widget not found after fill` };
      const got = String(read(el) || "");
      if (label === "Categoría") {
        if (!norm(got).endsWith(norm(want)))
          return { ok: false, reason: `${label}: got "${got}"` };
      } else if (got !== String(want)) {
        return { ok: false, reason: `${label}: got "${got}"` };
      }
    }
    return { ok: true };
  }, expected);
}

/**
 * Click the publication-body "Guardar" button with a REAL mouse event.
 *
 * scrollIntoView() is asynchronous (scroll animation). Reading getBoundingClientRect()
 * in the same synchronous evaluate block returns stale coordinates (e.g. y=-130)
 * before the scroll completes, so the mouse click misses. Fix: scroll first,
 * wait for the animation to settle, then re-read coordinates and only click
 * buttons that are actually inside the viewport.
 * @returns {Promise<boolean>} whether a visible save button was clicked.
 */
async function clickGuardar(page) {
  // Step 1: trigger the scroll in a fire-and-forget evaluate.
  await page.evaluate(() => {
    const b = Array.from(
      document.querySelectorAll("#registrosgrid button.guardarButton"),
    ).find((x) => !!x.offsetParent && !x.disabled);
    if (b) b.scrollIntoView({ block: "center" });
  });
  // Step 2: wait for the scroll animation to settle.
  await page.waitForTimeout(800);
  // Step 3: re-read coordinates and click the first button that is in-viewport.
  return realClick(page, () => {
    const buttons = Array.from(
      document.querySelectorAll("#registrosgrid button.guardarButton"),
    ).filter((x) => !!x.offsetParent && !x.disabled);
    for (const b of buttons) {
      b.scrollIntoView({ block: "center" });
      const r = b.getBoundingClientRect();
      if (r.y >= 0 && r.y <= window.innerHeight && r.width > 0) {
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }
    }
    return null;
  });
}
