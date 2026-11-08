/**
 * Playwright-based publication form auto-filler.
 *
 * THE CORE FIX
 * ------------
 * The CVN editor is a GWT app. Its `TextBox` (extends ValueBoxBase) and
 * `ListBox` widgets only push their value into the bound Java bean when a
 * native `change` DOM event fires — GWT sinks ONCHANGE and, in
 * onBrowserEvent, fires a ValueChangeEvent/ChangeEvent whose handler writes
 * the value into the bean that `persistirBeans` later serializes.
 *
 * Just setting `.value` (or typing characters without ever blurring) updates
 * the *DOM* but never triggers GWT's change handler, so the bean stays empty
 * and the saved publication is blank. Typing also broke on Linux because
 * `Meta+a` (Cmd+A) is a no-op there.
 *
 * The fix below, for every field:
 *   1. locates the real <input>/<select> via its label (table-based layout),
 *   2. sets the value programmatically, and
 *   3. dispatches native `input` + `change` + `blur` events so GWT commits it.
 *
 * For dropdowns we select by <option value> which equals the CVN code
 * (e.g. "020" = Articulo cientifico), which is far more robust than text.
 */
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { CVN_EDITOR_URL } from "./config.js";
import { launchCvnSession } from "./scraper.js";

export async function addPublicacion({ cvnNode, jsessionid }, meta, opts = {}) {
  const { headless = true, slowMo = 0, capturePayload = false } = opts;
  const { browser, page } = await launchCvnSession(
    { cvnNode, jsessionid },
    { headless, slowMo },
  );

  if (capturePayload) attachPersistirBeansLogger(page);

  try {
    await page.goto(CVN_EDITOR_URL);
    await page.waitForTimeout(10000);
    try {
      await page
        .locator("#onetrust-accept-btn-handler")
        .click({ timeout: 3000 });
      await page.waitForTimeout(2000);
    } catch {}

    console.log("  Navigating to Actividad científica...");
    await page
      .locator("text=Actividad científica y tecnológica")
      .first()
      .click({ force: true, timeout: 15000 });
    await page.waitForTimeout(8000);

    console.log("  Navigating to Publicaciones...");
    await page
      .locator("text=Publicaciones científicas y técnicas")
      .first()
      .click({ force: true, timeout: 5000 });
    await page.waitForTimeout(8000);

    console.log("  Clicking 'Añadir'...");
    if (!(await clickPublicacionesAnadir(page))) {
      console.error("  Añadir not found");
      return false;
    }
    await page.waitForTimeout(5000);

    try {
      await page.locator("text=Más campos").first().click({ timeout: 3000 });
      console.log("  Más campos");
      await page.waitForTimeout(2000);
    } catch {}

    console.log("  Filling form fields...");
    await fillForm(page, meta);

    await commitActiveElement(page);
    await page.waitForTimeout(500);

    console.log("   Saving...");
    // CRITICAL: The page has multiple "Guardar" buttons (one per section toolbar).
    // Button #0 (first in DOM) is at y≈-63 (off-screen) and belongs to a different
    // section (FIELDSET.requiredCaptionPanel). The publication form's Guardar is
    // inside FIELDSET.captionPanelEditControl at y≈480.
    // We must click the Guardar that's BELOW the "Añadir" header position.
    const guardarBtns = await page.locator("text=Guardar").all();
    let targetBtn = null;
    for (const btn of guardarBtns) {
      try {
        const box = await btn.boundingBox();
        if (box && box.y > hb.y && box.y > 0) {
          targetBtn = btn;
          break;
        }
      } catch {}
    }
    if (!targetBtn && guardarBtns.length > 1) {
      targetBtn = guardarBtns[1]; // second Guardar = form's Guardar
    }
    if (targetBtn) {
      await targetBtn.click({ force: true, timeout: 5000 });
    } else {
      await page
        .locator("text=Guardar")
        .first()
        .click({ force: true, timeout: 5000 });
    }
    await page.waitForTimeout(5000);
    console.log("  Publication save submitted.");
    return true;
  } catch (err) {
    console.error(`  ${err.message}`);
    return false;
  } finally {
    await browser.close();
  }
}

async function clickPublicacionesAnadir(page) {
  try {
    const header = page
      .locator("text=Publicaciones, documentos científicos y técnicos")
      .first();
    await header.scrollIntoViewIfNeeded({ timeout: 10000 });
    await page.waitForTimeout(2000);
    const hb = await header.boundingBox();
    if (!hb) return false;
    const allBtns = await page.locator("text=Añadir").all();
    let bestBtn = null,
      bestY = Infinity;
    for (const btn of allBtns) {
      try {
        const box = await btn.boundingBox();
        if (box && box.x > 800 && box.y > hb.y && box.y < bestY) {
          bestY = box.y;
          bestBtn = btn;
        }
      } catch {}
    }
    if (!bestBtn) {
      for (const btn of allBtns) {
        try {
          const box = await btn.boundingBox();
          if (box && box.x > 800) {
            bestBtn = btn;
            break;
          }
        } catch {}
      }
    }
    if (!bestBtn) return false;
    await bestBtn.click({ force: true, timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Locate a form widget by its label and commit a value to it.
 * Returns { ok, ... }. Location + value-set + event dispatch all happen
 * inside one page.evaluate so we operate on the live element directly.
 */
async function fillOneField(
  page,
  { label, value, code, kind, occurrence = 0 },
) {
  return await page.evaluate(
    ({ labelText, val, code, kind, occurrence }) => {
      const norm = (s) => (s || "").trim().replace(/\s+/g, " ");

      // Strategy: GWT lays this form out as a table where each field's label
      // (a .gwt-Label) appears in document order immediately BEFORE its widget.
      // So we walk labels and widgets in a single ordered pass and pair every
      // widget with the nearest preceding label. This is far more reliable than
      // walking up the DOM (which would grab the first widget in a big subtree).
      const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
      const WIDGET_SEL =
        "select.editableElement, select.gwt-ListBox, " +
        "input.gwt-TextBox, input.longTextBox, " +
        "input.shortNumberTextBox, input.suggestTextBox, " +
        "input[type='text']";

      const nodes = Array.from(
        document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`),
      );
      const pairs = [];
      let lastLabel = null;
      for (const n of nodes) {
        if (n.matches(LABEL_SEL)) {
          const t = norm(n.textContent);
          if (t) lastLabel = t;
        } else if (n.offsetParent && !n.disabled) {
          pairs.push({ label: lastLabel, el: n });
        }
      }

      const wantSelect = kind === "select";
      const matches = pairs.filter(
        (p) =>
          p.label === labelText &&
          (wantSelect ? p.el.tagName === "SELECT" : p.el.tagName === "INPUT"),
      );
      const picked = matches[occurrence] || matches[0];
      if (!picked) return { ok: false, reason: "no-widget" };
      const el = picked.el;

      const fire = (type) =>
        el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));

      el.focus();
      fire("focus");

      if (kind === "select") {
        const opts = Array.from(el.options);
        const lc = (val || "").toLowerCase();
        let idx = -1;
        if (code) idx = opts.findIndex((o) => o.value === code);
        if (idx < 0 && val)
          idx = opts.findIndex((o) => norm(o.textContent).toLowerCase() === lc);
        if (idx < 0 && val)
          idx = opts.findIndex((o) =>
            norm(o.textContent).toLowerCase().includes(lc),
          );
        if (idx < 0) return { ok: false, reason: "no-option" };
        el.selectedIndex = idx;
        el.value = opts[idx].value;
        fire("input");
        fire("change");
        el.blur();
        fire("blur");
        return {
          ok: true,
          chosen: norm(opts[idx].textContent),
          chosenValue: opts[idx].value,
        };
      } else {
        const proto = Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, String(val));
        else el.value = String(val);
        fire("input");
        fire("change");
        el.blur();
        fire("blur");
        return { ok: true, set: el.value };
      }
    },
    { labelText: label, val: value, code, kind, occurrence },
  );
}

async function commitActiveElement(page) {
  await page.evaluate(() => {
    const el = document.activeElement;
    if (el && el !== document.body) {
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.blur();
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    }
  });
}

async function fillForm(page, meta) {
  const fields = [
    {
      label: "Tipo de producción",
      value: meta.tipo,
      code: meta.tipoCodigo,
      kind: "select",
      cond: !!(meta.tipoCodigo || meta.tipo),
    },
    {
      label: "Fecha de publicación",
      value: meta.fecha,
      kind: "text",
      cond: !!meta.fecha,
    },
    {
      label: "Tipo de soporte",
      value: meta.soporte,
      code: meta.soporteCodigo,
      kind: "select",
      cond: !!(meta.soporteCodigo || meta.soporte),
    },
    {
      label: "Título de la publicación",
      value: meta.titulo,
      kind: "text",
      cond: !!meta.titulo,
    },
    {
      label: "Nombre de la publicación",
      value: meta.nombrePublicacion,
      kind: "text",
      cond: !!meta.nombrePublicacion,
    },
    {
      label: "Editorial",
      value: meta.editorial,
      kind: "text",
      cond: !!meta.editorial,
    },
    {
      label: "Volumen",
      value: meta.volumen,
      kind: "text",
      cond: !!meta.volumen,
      occurrence: 0,
    },
  ];

  if (meta.paginas) {
    const [ini, fin] = String(meta.paginas).split("-");
    if (ini)
      fields.push({
        label: "Inicial",
        value: ini,
        kind: "text",
        cond: true,
        occurrence: 0,
      });
    if (fin)
      fields.push({
        label: "Final",
        value: fin,
        kind: "text",
        cond: true,
        occurrence: 0,
      });
  }

  if (meta.doi)
    fields.push({
      label: "Identificador publicación",
      value: meta.doi,
      kind: "text",
      cond: true,
    });

  for (const f of fields) {
    if (!f.cond) continue;
    const r = await fillOneField(page, f);
    if (r.ok) {
      const shown = r.chosen || r.set || f.value;
      console.log(`    OK ${f.label}: ${String(shown).slice(0, 60)}`);
    } else {
      console.log(`    -- ${f.label}: failed (${r.reason || "unknown"})`);
    }
    await page.waitForTimeout(150);
  }

  if (Array.isArray(meta.autores) && meta.autores.length) {
    await fillFirstAuthor(page, meta.autores[0]);
  }
}

async function fillFirstAuthor(page, author) {
  if (!author) return;
  const map = [
    { label: "Nombre", value: author.nombre },
    { label: "Primer Apellido", value: author.apellido1 },
    { label: "Segundo Apellido", value: author.apellido2 },
  ];
  for (const m of map) {
    if (!m.value) continue;
    const r = await fillOneField(page, {
      label: m.label,
      value: m.value,
      kind: "text",
      occurrence: 0,
    });
    if (r.ok) console.log(`    OK Autor/${m.label}: ${m.value}`);
    else console.log(`    -- Autor/${m.label}: failed (${r.reason || "?"})`);
    await page.waitForTimeout(120);
  }
}

let _captureIndex = 0;

function attachPersistirBeansLogger(page) {
  const capturesDir = "./captures";
  if (!existsSync(capturesDir)) mkdirSync(capturesDir, { recursive: true });

  page.on("request", (req) => {
    const body = req.postData() || "";
    if (body.includes("persistirBeans")) {
      console.log("\n  persistirBeans payload:\n" + body + "\n");
      _captureIndex++;
      const file = `${capturesDir}/persistirBeans_capture_${_captureIndex}.txt`;
      writeFileSync(file, body);
      console.log(
        `  💾 Payload saved → ${file} (${body.length} chars, ${body.split("|").length} tokens)`,
      );
    }
  });
  page.on("response", async (res) => {
    try {
      const body = res.request().postData() || "";
      if (body.includes("persistirBeans")) {
        const respText = await res.text();
        console.log("  persistirBeans response: " + respText);
        const file = `${capturesDir}/persistirBeans_response_${_captureIndex}.txt`;
        writeFileSync(file, respText);
        console.log(`  📥 Response saved → ${file}`);
      }
    } catch {}
  });
}
