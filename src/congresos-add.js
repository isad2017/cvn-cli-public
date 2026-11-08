import { CVN_EDITOR_URL } from "./config.js";
import { launchCvnSession } from "./scraper.js";
import { attachPersistirBeansCapture } from "./capture-helpers.js";

const CONGRESOS_TITLE =
  "Trabajos presentados en congresos nacionales o internacionales";

export async function addCongreso(
  { cvnNode, jsessionid },
  congreso,
  opts = {},
) {
  const { headless = true, slowMo = 0, capturePayload = false } = opts;
  const { browser, page } = await launchCvnSession(
    { cvnNode, jsessionid },
    { headless, slowMo },
  );
  if (capturePayload) attachPersistirBeansCapture(page, "congreso");

  try {
    await page.goto(CVN_EDITOR_URL);
    await page.waitForTimeout(8000);
    await acceptCookies(page);

    console.log("  Navigating to Actividad científica...");
    await page
      .getByText("Actividad científica y tecnológica", { exact: true })
      .first()
      .click({ timeout: 15000 });
    await page.waitForTimeout(6000);
    await page
      .getByText("Trabajos presentados en congresos", { exact: true })
      .first()
      .click({ timeout: 10000 });
    await page.waitForTimeout(6000);

    console.log("  Clicking 'Añadir'...");
    const title = page.locator(`.titulo[title="${CONGRESOS_TITLE}"]`);
    const toolbar = title.locator(
      'xpath=ancestor::table[contains(@class,"cabeceraTabla")]',
    );
    await toolbar.locator("a.aniadirAnchor").click({ timeout: 8000 });
    await page.waitForTimeout(4500);

    await page
      .getByText("Más campos", { exact: true })
      .last()
      .click({ timeout: 2500 })
      .catch(() => {});
    await page.waitForTimeout(1000);

    console.log("  Filling congreso fields...");
    await fillForm(page, congreso);
    await commitActiveElement(page);

    let acceptedAlert = false;
    page.once("dialog", async (dialog) => {
      acceptedAlert = true;
      await dialog.accept();
    });

    console.log("  Saving...");
    const clicked = await clickCongresoGuardar(page);
    if (!clicked) return false;
    await page.waitForTimeout(5500);
    console.log(
      acceptedAlert
        ? "  Congreso saved (confirmation accepted)."
        : "  Congreso save submitted.",
    );
    return true;
  } catch (err) {
    console.error(`  ${err.message}`);
    return false;
  } finally {
    await browser.close();
  }
}

async function acceptCookies(page) {
  await page
    .locator("#onetrust-accept-btn-handler")
    .click({ timeout: 3000 })
    .catch(() => {});
}

async function fillOneField(page, { label, value, code, kind = "text" }) {
  return page.evaluate(
    ({ label, value, code, kind }) => {
      const norm = (text) => (text || "").trim().replace(/\s+/g, " ");
      const labelSelector = ".gwt-Label, .label-titulo, legend";
      const widgetSelector =
        "select.editableElement, select.gwt-ListBox, input.gwt-TextBox, " +
        "input.longTextBox, input.shortNumberTextBox, input.suggestTextBox, " +
        "input[type='text'], textarea";
      const nodes = Array.from(
        document.querySelectorAll(`${labelSelector}, ${widgetSelector}`),
      );
      const pairs = [];
      let lastLabel = "";
      for (const node of nodes) {
        if (node.matches(labelSelector)) {
          const text = norm(node.textContent);
          if (text) lastLabel = text;
        } else if (node.offsetParent && !node.disabled) {
          pairs.push({ label: lastLabel, element: node });
        }
      }

      const wantedTag = kind === "select" ? "SELECT" : null;
      const match = pairs.find(
        ({ label: candidate, element }) =>
          candidate === label &&
          (wantedTag
            ? element.tagName === wantedTag
            : element.tagName !== "SELECT"),
      );
      if (!match) return { ok: false, reason: "no-widget" };

      const element = match.element;
      const fire = (type) =>
        element.dispatchEvent(
          new Event(type, { bubbles: true, cancelable: true }),
        );
      element.focus();
      fire("focus");

      if (kind === "select") {
        const options = Array.from(element.options);
        const index = options.findIndex((option) => option.value === code);
        if (index < 0) return { ok: false, reason: "no-option", code };
        element.selectedIndex = index;
        element.value = options[index].value;
      } else {
        const prototype = Object.getPrototypeOf(element);
        const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
        if (setter) setter.call(element, String(value));
        else element.value = String(value);
      }
      fire("input");
      fire("change");
      element.blur();
      fire("blur");
      return { ok: true, value: element.value };
    },
    { label, value, code, kind },
  );
}

async function fillForm(page, congreso) {
  const fields = [
    ["Título del trabajo", "titulo"],
    ["Fecha de celebración", "fecha"],
    ["Fecha de finalización", "fechaFin"],
    ["Nombre del congreso", "nombreCongreso"],
    ["Ciudad de celebración", "ciudadCelebracion"],
    ["País de celebración", "paisCelebracionCodigo", "select"],
    ["C. Autón./Reg. de celebración", "regionCelebracionCodigo", "select"],
    ["Entidad organizadora", "entidadOrganizadora"],
    ["Ciudad entidad organizadora", "ciudadEntidadOrganizadora"],
    ["País entidad organizadora", "paisEntidadOrganizadoraCodigo", "select"],
    [
      "C. Autón./Reg. entidad organizadora",
      "regionEntidadOrganizadoraCodigo",
      "select",
    ],
    ["Título de la publicación", "tituloPublicacion"],
    ["Tipo evento", "tipoEventoCodigo", "select"],
    ["Forma de contribución", "formaContribucionCodigo", "select"],
    ["Fecha de publicación", "fechaPublicacion"],
    ["Nombre de la publicación", "nombrePublicacion"],
    ["Con comité de admisión ext.", "comiteAdmisionCodigo", "select"],
    ["Ámbito geográfico", "ambitoCodigo", "select"],
    ["Tipo de participación", "tipoParticipacionCodigo", "select"],
    ["Intervención por", "intervencionCodigo", "select"],
    ["Volumen", "volumen"],
    ["Número", "numero"],
    ["Inicial", "paginaInicial"],
    ["Final", "paginaFinal"],
    ["Editorial", "editorial"],
    ["ISBN", "isbn"],
    ["ISSN", "issn"],
    ["Depósito legal", "depositoLegal"],
    ["Publicación en acta congreso", "publicacionActaCodigo", "select"],
    ["URL", "url"],
    ["País de publicación", "paisPublicacionCodigo", "select"],
    ["C. Autón./Reg.de publicación", "regionPublicacionCodigo", "select"],
    ["Resultados relevantes", "resultadosRelevantes", "textarea"],
  ];

  for (const [label, key, kind = "text"] of fields) {
    const value = congreso[key];
    if (value == null || value === "") continue;
    const result = await fillOneField(page, {
      label,
      value,
      code: kind === "select" ? String(value) : undefined,
      kind: kind === "select" ? "select" : "text",
    });
    console.log(
      `    ${result.ok ? "✓" : "✗"} ${label}: ${result.ok ? result.value : result.reason}`,
    );
    if (!result.ok) {
      throw new Error(`Could not fill "${label}" (${result.reason})`);
    }
    if (kind === "select" && key.startsWith("pais")) {
      await page.waitForTimeout(400);
    }
  }
}

async function commitActiveElement(page) {
  await page.evaluate(() => {
    const element = document.activeElement;
    if (element && element !== document.body) {
      element.dispatchEvent(new Event("change", { bubbles: true }));
      element.blur();
      element.dispatchEvent(new Event("blur", { bubbles: true }));
    }
  });
}

async function clickCongresoGuardar(page) {
  return page.evaluate(() => {
    const norm = (text) => (text || "").trim().replace(/\s+/g, " ");
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const titleLabel = Array.from(
      document.querySelectorAll(".gwt-Label, .label-titulo, legend"),
    ).find((element) => norm(element.textContent) === "Título del trabajo");
    const titleY = titleLabel?.getBoundingClientRect().top ?? 0;
    const candidates = Array.from(
      document.querySelectorAll("button, a, span, div"),
    )
      .filter(
        (element) => visible(element) && norm(element.textContent) === "Guardar",
      )
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(({ rect }) => rect.top > titleY && rect.top < titleY + 1800)
      .sort((a, b) => a.rect.top - b.rect.top);
    const picked = candidates[0]?.element;
    if (!picked) return false;
    picked.scrollIntoView({ block: "center" });
    picked.click();
    return true;
  });
}
