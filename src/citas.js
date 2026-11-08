/**
 * Playwright-based "Citas" (Google Scholar citation count) auto-filler.
 *
 * Adds ONE Citas row to a publication's "Citas" sub-DataGrid
 * (section 060.010.010.000). Sources the count from Google Scholar.
 *
 * The flow (verified live 2026-06-28 via the CVN editor):
 *   1. Open the CVN editor → Actividad científica → Publicaciones.
 *   2. Open the target publication's edit form (by matching its title in the grid).
 *   3. Click "Más campos" to reveal hidden sub-sections.
 *   4. Inside the "Citas" fieldset, click `img[src*="anadir.png"]`.
 *   5. Select "Otros" in the "Fuente de citas" dropdown (code "OTHERS"),
 *      which dynamically reveals an "Otros" free-text field.
 *   6. Type "Google Scholar" in the revealed Otros field.
 *   7. Type the citation count in the "Citas" field.
 *   8. Click the publication's `button.gwt-Button` "Guardar".
 *
 * Field codes + dropdown values were captured live (see
 * `captures/citas_persistirBeans_1.txt`).
 */
import { CVN_EDITOR_URL } from "./config.js";
import { launchCvnSession } from "./scraper.js";

/** Fuente de citas dropdown code for "Otros". */
const FUENTE_OTROS = "OTHERS";
/** The free-text value for the Otros field. */
const OTROS_TEXT = "Google Scholar";

/**
 * Add a Citas row to a publication.
 *
 * @param {object} cookies - { cvnNode, jsessionid }
 * @param {object} opts
 * @param {string} opts.titulo   - Publication title (to find it in the grid)
 * @param {number} opts.count    - Citation count from Google Scholar
 * @param {boolean} [opts.headless=true]
 * @param {number}   [opts.slowMo=0]
 * @returns {Promise<boolean>} true on success
 */
export async function addCitas(
  { cvnNode, jsessionid },
  { titulo, count, headless = true, slowMo = 0 } = {},
) {
  const { browser, page } = await launchCvnSession(
    { cvnNode, jsessionid },
    { headless, slowMo },
  );

  try {
    await page.goto(CVN_EDITOR_URL);
    await page.waitForTimeout(10000);
    try {
      await page
        .locator("#onetrust-accept-btn-handler")
        .click({ timeout: 3000 });
      await page.waitForTimeout(2000);
    } catch {}

    // Expand the tree to the Publicaciones grid.
    console.log("  Navegando a Actividad científica → Publicaciones...");
    await page
      .locator("text=Actividad científica y tecnológica")
      .first()
      .click({ force: true, timeout: 15000 });
    await page.waitForTimeout(8000);
    await page
      .locator("text=Publicaciones científicas y técnicas")
      .first()
      .click({ force: true, timeout: 5000 });
    await page.waitForTimeout(8000);

    // Open the target publication's edit form.
    console.log(`  Buscando la publicación: "${titulo.slice(0, 60)}..."`);
    const opened = await openPublicationByTitle(page, titulo);
    if (!opened) {
      console.error("  ❌ No se encontró la publicación en el grid.");
      return false;
    }
    await page.waitForTimeout(8000);

    // Click "Más campos" to reveal the Citas sub-section.
    console.log("  Mostrando más campos...");
    await page.evaluate(() => {
      const norm = (s) => (s || "").trim().replace(/\s+/g, " ");
      const el = Array.from(
        document.querySelectorAll("a, button, .gwt-Label, td, span, div"),
      ).find(
        (b) =>
          /^Más campos$|^Mas campos$/i.test(norm(b.textContent)) &&
          b.offsetParent,
      );
      if (el) el.click();
    });
    await page.waitForTimeout(3000);

    // Open the "Citas" add form.
    console.log("  Abriendo 'Citas' → Añadir...");
    const added = await clickCitasAnadir(page);
    if (!added) {
      console.error("  ❌ No se pudo abrir el formulario 'Citas'.");
      return false;
    }
    // Wait for the form fields to load (retry up to 20s).
    let formReady = false;
    for (let i = 0; i < 10; i++) {
      await page.waitForTimeout(2000);
      formReady = await page.evaluate(() =>
        /Fuente de citas/.test(document.body.innerText),
      );
      if (formReady) break;
    }
    if (!formReady) {
      console.error("  ❌ El formulario 'Citas' no cargó.");
      return false;
    }

    // Select "Otros" → fill the revealed Otros + Citas fields.
    console.log("  Seleccionando Otros + rellenando campos...");
    await fillCitasFields(page, count);
    await page.waitForTimeout(1500);

    // Save via the publication's body Guardar button.
    console.log("  Guardando...");
    const saved = await clickPublicationGuardar(page);
    await page.waitForTimeout(8000);

    // Handle the success alert if present.
    try {
      page.removeAllListeners("dialog");
      page.on("dialog", (d) => d.accept());
    } catch {}

    return saved;
  } catch (err) {
    console.error(`  ❌ ${err.message}`);
    return false;
  } finally {
    await browser.close();
  }
}

/**
 * Find the publication row whose title matches and click its edit pencil.
 */
async function openPublicationByTitle(page, titulo) {
  return page.evaluate(
    ({ titulo }) => {
      const norm = (s) =>
        (s || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
      const want = norm(titulo).slice(0, 40);
      const pens = Array.from(
        document.querySelectorAll('img[title="Editar"], img[title="Modificar"]'),
      );
      for (const pen of pens) {
        const row = pen.closest("tr");
        if (row && norm(row.textContent).includes(want)) {
          pen.click();
          return true;
        }
      }
      return false;
    },
    { titulo },
  );
}

/**
 * Click the anadir.png button inside the "Citas" fieldset.
 * Scrolls the page progressively to find the fieldset if needed.
 */
async function clickCitasAnadir(page) {
  for (let i = 0; i < 8; i++) {
    await page.evaluate(() => window.scrollBy(0, 600));
    await page.waitForTimeout(1000);
    const clicked = await page.evaluate(() => {
      const norm = (s) => (s || "").trim().replace(/\s+/g, " ");
      const fss = Array.from(document.querySelectorAll("fieldset"));
      const citas = fss.find(
        (fs) => norm(fs.querySelector("legend")?.textContent || "") === "Citas",
      );
      if (!citas) return false;
      citas.scrollIntoView({ block: "center" });
      const btn = citas.querySelector('img[src*="anadir.png"]');
      if (!btn) return false;
      btn.click();
      return true;
    });
    if (clicked) return true;
  }
  return false;
}

/**
 * Fill the Citas form: select "Otros" in the dropdown (reveals the Otros
 * free-text field), type "Google Scholar" + the citation count.
 */
async function fillCitasFields(page, count) {
  return page.evaluate(
    ({ FUENTE_OTROS, OTROS_TEXT, count }) => {
      const norm = (s) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
      const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
      const WIDGET_SEL =
        "select.editableElement, select.gwt-ListBox, input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, input.suggestTextBox, input[type='text']";

      // Build label → [widgets] map.
      const all = Array.from(
        document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`),
      );
      const groups = {};
      let last = "";
      for (const n of all) {
        if (n.matches(LABEL_SEL)) {
          const t = (n.textContent || "").trim().replace(/\s+/g, " ");
          if (t) last = t;
        } else if (n.offsetParent && !n.disabled) {
          (groups[norm(last)] ||= []).push(n);
        }
      }

      const fillSelect = (lbl, val) => {
        const cands = groups[norm(lbl)] || [];
        const el = cands[cands.length - 1];
        if (!el || el.tagName !== "SELECT") return false;
        const opts = Array.from(el.options);
        const idx = opts.findIndex((o) => o.value === val);
        if (idx < 0) return false;
        el.selectedIndex = idx;
        el.value = opts[idx].value;
        const fire = (t) => el.dispatchEvent(new Event(t, { bubbles: true }));
        fire("input");
        fire("change");
        el.blur();
        fire("blur");
        return true;
      };

      const fillText = (lbl, val) => {
        const cands = groups[norm(lbl)] || [];
        const el = cands[cands.length - 1];
        if (!el) return false;
        const fire = (t) => el.dispatchEvent(new Event(t, { bubbles: true }));
        el.focus();
        fire("focus");
        const set = Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(el),
          "value",
        )?.set;
        if (set) set.call(el, String(val));
        else el.value = String(val);
        fire("input");
        fire("change");
        el.blur();
        fire("blur");
        return true;
      };

      // 1. Select "Otros" in Fuente de citas dropdown.
      fillSelect("Fuente de citas", FUENTE_OTROS);

      // Wait is handled outside (page.waitForTimeout). But we need the Otros
      // field to appear — since this is synchronous evaluate, we can't wait.
      // Instead, re-scan the DOM immediately (GWT reveals it synchronously
      // on the change event in practice, but to be safe, re-query after a tick).
      // We'll handle the Otros + Citas fill in a SECOND evaluate call from the
      // caller, after a waitForTimeout.
      return true;
    },
    { FUENTE_OTROS, OTROS_TEXT, count },
  ).then(async () => {
    // After selecting Otros, wait for the Otros field to appear, then fill.
    await page.waitForTimeout(2000);
    return page.evaluate(
      ({ OTROS_TEXT, count }) => {
        const norm = (s) => (s || "").trim().replace(/\s+/g, " ").toLowerCase();
        const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
        const WIDGET_SEL =
          "input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, input.suggestTextBox, input[type='text']";
        const all = Array.from(
          document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`),
        );
        const groups = {};
        let last = "";
        for (const n of all) {
          if (n.matches(LABEL_SEL)) {
            const t = (n.textContent || "").trim().replace(/\s+/g, " ");
            if (t) last = t;
          } else if (n.offsetParent && !n.disabled) {
            (groups[norm(last)] ||= []).push(n);
          }
        }
        const fillText = (lbl, val) => {
          const cands = groups[norm(lbl)] || [];
          const el = cands[cands.length - 1];
          if (!el) return false;
          const fire = (t) =>
            el.dispatchEvent(new Event(t, { bubbles: true }));
          el.focus();
          fire("focus");
          const set = Object.getOwnPropertyDescriptor(
            Object.getPrototypeOf(el),
            "value",
          )?.set;
          if (set) set.call(el, String(val));
          else el.value = String(val);
          fire("input");
          fire("change");
          el.blur();
          fire("blur");
          return true;
        };
        return {
          otros: fillText("Otros", OTROS_TEXT),
          citas: fillText("Citas", String(count)),
        };
      },
      { OTROS_TEXT, count },
    );
  });
}

/**
 * Click the publication's `button.gwt-Button` "Guardar" — the one WITHIN the
 * publication EditControl body (same logic as impacto.js).
 */
async function clickPublicationGuardar(page) {
  return page.evaluate(() => {
    const norm = (s) => (s || "").trim().replace(/\s+/g, " ");
    const btns = Array.from(
      document.querySelectorAll("button.gwt-Button, button"),
    )
      .filter((b) => /^Guardar$/.test(norm(b.textContent)) && b.offsetParent)
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { el: b, y: Math.round(r.top + window.scrollY) };
      });
    if (!btns.length) return false;
    const labels = Array.from(
      document.querySelectorAll(".gwt-Label, .label-titulo"),
    );
    const tipo = labels.find((l) =>
      /^Tipo de producción/.test(norm(l.textContent)),
    );
    const tipoY = tipo
      ? Math.round(tipo.getBoundingClientRect().top + window.scrollY)
      : 0;
    let best = null;
    for (const b of btns) {
      if (b.y > tipoY) {
        best = b;
        break;
      }
    }
    if (!best) best = btns[0];
    best.el.scrollIntoView({ block: "center" });
    best.el.click();
    return true;
  });
}
