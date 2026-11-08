import { readFileSync } from "fs";
import { resolve } from "path";
import { CVN_EDITOR_URL } from "./config.js";
import { launchCvnSession } from "./scraper.js";
import { attachPersistirBeansCapture } from "./capture-helpers.js";

const SUPPORTED_ACTUACIONES = new Set(["Quinquenio", "Sexenio CNEAI"]);

export function loadPeriodosFile(filePath) {
  if (!filePath) {
    throw new Error("--periodos --add requires --periodos-file <path>");
  }

  const absolutePath = resolve(filePath);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(absolutePath, "utf8"));
  } catch (err) {
    throw new Error(`Could not read periodos JSON: ${err.message}`);
  }

  const rows = Array.isArray(parsed) ? parsed : parsed?.periodos;
  if (!Array.isArray(rows)) {
    throw new Error(
      "Periodos JSON must be an array or an object with a periodos array.",
    );
  }

  return rows.map((row, index) => normalizePeriodo(row, index));
}

function normalizePeriodo(row, index) {
  if (!row || typeof row !== "object" || Array.isArray(row)) {
    throw new Error(`periodos[${index}] must be an object.`);
  }

  const periodo = {};
  for (const [key, value] of Object.entries(row)) {
    if (value == null || value === "") continue;
    periodo[key] = String(value);
  }

  if (!SUPPORTED_ACTUACIONES.has(periodo.nombreActuacion)) {
    throw new Error(
      `periodos[${index}].nombreActuacion must be "Quinquenio" or "Sexenio CNEAI".`,
    );
  }
  if (!periodo.fechaObtencion) {
    throw new Error(`periodos[${index}].fechaObtencion is required.`);
  }

  return periodo;
}

export function isSamePeriodo(existing, wanted) {
  const norm = (s) =>
    (s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  return (
    norm(existing?.titulo).includes(norm(wanted.nombreActuacion)) &&
    norm(existing?.fecha) === norm(wanted.fechaObtencion)
  );
}

export function filterExistingPeriodos(wanted, existing = []) {
  return wanted.filter((p) => !existing.some((e) => isSamePeriodo(e, p)));
}

export async function addPeriodos(
  { cvnNode, jsessionid },
  periodos,
  opts = {},
) {
  const { headless = true, slowMo = 0, capturePayload = false } = opts;
  const { browser, page } = await launchCvnSession(
    { cvnNode, jsessionid },
    { headless, slowMo },
  );

  if (capturePayload) attachPersistirBeansCapture(page, "periodos");

  try {
    await page.goto(CVN_EDITOR_URL);
    await page.waitForTimeout(10000);
    await acceptCookies(page);
    await navigateToPeriodos(page);

    const results = [];
    for (const [idx, periodo] of periodos.entries()) {
      console.log(
        `  Adding ${idx + 1}/${periodos.length}: ${periodo.nombreActuacion} (${periodo.fechaObtencion})`,
      );

      if (!(await clickPeriodosAnadir(page))) {
        results.push({ ok: false, periodo, error: "Añadir not found" });
        break;
      }
      await page.waitForTimeout(3500);

      const filled = await fillPeriodoForm(page, periodo);
      await commitActiveElement(page);
      await page.waitForTimeout(500);

      const saved = await clickPeriodosGuardar(page);
      await page.waitForTimeout(4500);

      results.push({
        ok: saved,
        periodo,
        filled,
        error: saved ? null : "Guardar not found",
      });

      if (!saved) break;
    }

    return results;
  } finally {
    await browser.close();
  }
}

async function acceptCookies(page) {
  for (const selector of [
    "#onetrust-accept-btn-handler",
    "button:has-text('Aceptar todas las cookies')",
    "button:has-text('Accept All Cookies')",
  ]) {
    try {
      await page.locator(selector).first().click({ timeout: 2500 });
      await page.waitForTimeout(1000);
      return;
    } catch {}
  }
}

async function navigateToPeriodos(page) {
  console.log("  Navigating to Actividad científica...");
  await page
    .locator("text=Actividad científica y tecnológica")
    .first()
    .click({ force: true, timeout: 15000 });
  await page.waitForTimeout(7000);

  console.log("  Navigating to Periodos...");
  await page
    .locator("text=Períodos de actividad")
    .first()
    .click({ force: true, timeout: 8000 });
  await page.waitForTimeout(7000);

  await page
    .waitForFunction(
      () =>
        Array.from(document.querySelectorAll("*")).some((el) =>
          /Periodos de actividad investigadora|Períodos de actividad investigadora/i.test(
            el.textContent || "",
          ),
        ),
      { timeout: 15000 },
    )
    .catch(() => {});
}

async function clickPeriodosAnadir(page) {
  return page.evaluate(() => {
    const norm = (s) =>
      (s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const header = Array.from(document.querySelectorAll("*"))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      })
      .filter((el) =>
        norm(el.textContent).includes(
          "periodos de actividad investigadora, docente y de transferencia",
        ),
      )
      .sort(
        (a, b) =>
          (a.textContent || "").length - (b.textContent || "").length ||
          a.getBoundingClientRect().top - b.getBoundingClientRect().top,
      )[0];
    const headerY = header?.getBoundingClientRect().top ?? 0;

    const candidates = Array.from(
      document.querySelectorAll("button, a, span, div, img"),
    )
      .filter((el) => {
        if (!visible(el)) return false;
        const text = norm(el.textContent || el.getAttribute("title"));
        if (text !== "anadir") return false;
        const r = el.getBoundingClientRect();
        return r.top >= headerY - 20;
      })
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .sort((a, b) => {
        const rightBias = Number(b.r.left > 650) - Number(a.r.left > 650);
        if (rightBias) return rightBias;
        return a.r.top - b.r.top;
      });

    const picked = candidates[0]?.el;
    if (!picked) return false;
    picked.scrollIntoView({ block: "center" });
    picked.click();
    return true;
  });
}

async function clickPeriodosGuardar(page) {
  return page.evaluate(() => {
    const norm = (s) =>
      (s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const fieldLabel = Array.from(
      document.querySelectorAll(".gwt-Label, .label-titulo, legend"),
    ).find((el) => norm(el.textContent).startsWith("nombre de la actuacion"));
    const labelY = fieldLabel?.getBoundingClientRect().top ?? 0;

    const candidates = Array.from(document.querySelectorAll("button, a, span"))
      .filter((el) => visible(el) && norm(el.textContent) === "guardar")
      .map((el) => ({ el, r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.top > labelY && r.top < labelY + 1200)
      .sort((a, b) => a.r.top - b.r.top);

    const picked = candidates[0]?.el;
    if (!picked) return false;
    picked.scrollIntoView({ block: "center" });
    picked.click();
    return true;
  });
}

async function fillPeriodoForm(page, periodo) {
  const fields = [
    {
      label: "Nombre de la actuacion",
      kind: "select",
      value: periodo.nombreActuacion,
      cond: !!periodo.nombreActuacion,
    },
    {
      label: "Tipo de actividad",
      kind: "select",
      value: periodo.tipoActividad,
      aliases:
        periodo.nombreActuacion === "Quinquenio"
          ? ["Docente", "Docencia", "Irakaskuntza"]
          : ["Ikerketa", "Investigación", "Investigacion"],
      cond: !!periodo.tipoActividad,
    },
    {
      label: "Fecha de obtencion",
      kind: "text",
      value: periodo.fechaObtencion,
      cond: !!periodo.fechaObtencion,
    },
    {
      label: "Año de inicio",
      kind: "text",
      value: periodo.anioInicio,
      cond: !!periodo.anioInicio,
    },
    {
      label: "Año de finalizacion",
      kind: "text",
      value: periodo.anioFinalizacion,
      cond: !!periodo.anioFinalizacion,
    },
    {
      label: "Periodo cubierto",
      kind: "select",
      value: periodo.periodoCubierto,
      cond: !!periodo.periodoCubierto,
    },
    {
      label: "Calificacion Obtenida",
      kind: "text",
      value: periodo.calificacion,
      cond: !!periodo.calificacion,
    },
    {
      label: "Año de Convocatoria",
      kind: "text",
      value: periodo.anioConvocatoria,
      cond: !!periodo.anioConvocatoria,
    },
    {
      label: "Entidad acreditante",
      kind: "suggest",
      value: periodo.entidadAcreditante,
      cond: !!periodo.entidadAcreditante,
    },
    {
      label: "Tramo vivo",
      kind: "select",
      value: periodo.tramoVivo,
      cond: !!periodo.tramoVivo,
    },
  ];

  const filled = [];
  for (const f of fields) {
    if (!f.cond) continue;
    const result =
      f.kind === "suggest"
        ? await fillSuggestField(page, { label: f.label, value: f.value })
        : await fillOneField(page, {
            label: f.label,
            value: f.value,
            aliases: f.aliases,
            kind: f.kind,
          });
    filled.push({ field: f.label, result });
    if (result.ok) {
      console.log(`    OK ${f.label}: ${result.chosen || result.set}`);
    } else {
      console.log(`    -- ${f.label}: failed (${result.reason || "unknown"})`);
      if (result.options?.length) {
        console.log(`       options: ${result.options.slice(0, 8).join("; ")}`);
      }
    }
    await page.waitForTimeout(200);
  }
  return filled;
}

async function fillSuggestField(page, { label, value }) {
  const located = await page.evaluate(({ labelText }) => {
    const norm = (s) =>
      (s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const display = (s) => (s || "").trim().replace(/\s+/g, " ");
    const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
    const WIDGET_SEL =
      "input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, " +
      "input.suggestTextBox, input[type='text']";
    const nodes = Array.from(
      document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`),
    );
    let lastLabel = null;
    let picked = null;
    for (const n of nodes) {
      if (n.matches(LABEL_SEL)) {
        const t = display(n.textContent);
        if (t) lastLabel = t;
        continue;
      }
      if (!n.offsetParent || n.disabled) continue;
      const label = norm(lastLabel);
      const wanted = norm(labelText);
      if (label === wanted || label.startsWith(`${wanted} `)) {
        picked = n;
        break;
      }
    }
    if (!picked) return { ok: false, reason: "no-widget" };

    for (const old of document.querySelectorAll("[data-cvn-cli-suggest-target]")) {
      old.removeAttribute("data-cvn-cli-suggest-target");
    }
    picked.setAttribute("data-cvn-cli-suggest-target", "1");
    picked.scrollIntoView({ block: "center" });

    const proto = Object.getPrototypeOf(picked);
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(picked, "");
    else picked.value = "";
    picked.dispatchEvent(new Event("input", { bubbles: true }));
    picked.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }, { labelText: label });

  if (!located.ok) return located;

  const input = page.locator('[data-cvn-cli-suggest-target="1"]').first();
  await input.click({ timeout: 5000 });
  await input.type(String(value), { delay: 80 });
  await page.waitForTimeout(1500);
  const clicked = await clickSuggestOption(page, value);
  if (!clicked.ok) {
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(300);
    await page.keyboard.press("Enter");
  }
  await page.waitForTimeout(700);

  return page.evaluate(() => {
    const el = document.querySelector("[data-cvn-cli-suggest-target='1']");
    if (!el) return { ok: false, reason: "lost-widget" };
    el.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));
    el.blur();
    el.dispatchEvent(new Event("blur", { bubbles: true, cancelable: true }));
    return { ok: true, set: el.value };
  });
}

async function clickSuggestOption(page, value) {
  return page.evaluate(({ wantedText }) => {
    const norm = (s) =>
      (s || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const target = document.querySelector("[data-cvn-cli-suggest-target='1']");
    const targetRect = target?.getBoundingClientRect();
    if (!targetRect) return { ok: false, reason: "no-target" };

    const wanted = norm(wantedText);
    const candidates = Array.from(document.querySelectorAll("td, div, li, span"))
      .map((el) => ({
        el,
        text: (el.textContent || "").trim().replace(/\s+/g, " "),
        rect: el.getBoundingClientRect(),
      }))
      .filter(({ text, rect }) => {
        if (!text || !norm(text).includes(wanted)) return false;
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (rect.top < targetRect.bottom - 20) return false;
        if (rect.top > targetRect.bottom + 320) return false;
        if (rect.height > 90 || rect.width > 900) return false;
        return true;
      })
      .sort(
        (a, b) =>
          a.text.length - b.text.length ||
          Math.abs(a.rect.top - targetRect.bottom) -
            Math.abs(b.rect.top - targetRect.bottom),
      );

    const picked = candidates[0];
    if (!picked) return { ok: false, reason: "no-option" };
    picked.el.click();
    return { ok: true, text: picked.text };
  }, { wantedText: value });
}

async function fillOneField(page, { label, value, aliases = [], kind }) {
  return page.evaluate(
    ({ labelText, val, aliases, kind }) => {
      const norm = (s) =>
        (s || "")
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/\s+/g, " ")
          .trim();
      const display = (s) => (s || "").trim().replace(/\s+/g, " ");
      const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
      const WIDGET_SEL =
        "select.editableElement, select.gwt-ListBox, " +
        "input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, " +
        "input.suggestTextBox, input[type='text']";

      const nodes = Array.from(
        document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`),
      );
      const pairs = [];
      let lastLabel = null;
      for (const n of nodes) {
        if (n.matches(LABEL_SEL)) {
          const t = display(n.textContent);
          if (t) lastLabel = t;
        } else if (n.offsetParent && !n.disabled) {
          pairs.push({ label: lastLabel, el: n });
        }
      }

      const wantSelect = kind === "select";
      const wanted = norm(labelText);
      const matches = pairs.filter((p) => {
        const label = norm(p.label);
        return (
          (label === wanted || label.startsWith(`${wanted} `)) &&
          (wantSelect ? p.el.tagName === "SELECT" : p.el.tagName === "INPUT")
        );
      });
      const picked = matches[0];
      if (!picked) return { ok: false, reason: "no-widget" };

      const el = picked.el;
      const fire = (type) =>
        el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));

      el.focus();
      fire("focus");

      if (wantSelect) {
        const opts = Array.from(el.options);
        const wantedValues = [val, ...aliases].filter(Boolean).map(norm);
        let idx = -1;
        for (const wantedValue of wantedValues) {
          idx = opts.findIndex((o) => norm(o.textContent) === wantedValue);
          if (idx >= 0) break;
          idx = opts.findIndex((o) =>
            norm(o.textContent).includes(wantedValue),
          );
          if (idx >= 0) break;
        }
        if (idx < 0 && /^\d+$/.test(String(val))) {
          idx = opts.findIndex(
            (o) => norm(o.textContent).includes(`${val} ano`) || o.value === val,
          );
        }
        if (idx < 0) {
          return {
            ok: false,
            reason: "no-option",
            options: opts.map(
              (o) => `${o.value}=${display(o.textContent).slice(0, 60)}`,
            ),
          };
        }
        el.selectedIndex = idx;
        el.value = opts[idx].value;
        fire("input");
        fire("change");
        el.blur();
        fire("blur");
        return {
          ok: true,
          chosen: display(opts[idx].textContent),
          chosenValue: opts[idx].value,
        };
      }

      const proto = Object.getPrototypeOf(el);
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, String(val));
      else el.value = String(val);
      fire("input");
      fire("change");
      el.blur();
      fire("blur");
      return { ok: true, set: el.value };
    },
    { labelText: label, val: value, aliases, kind },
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
