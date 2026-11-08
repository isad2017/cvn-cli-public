import { CVN_EDITOR_URL } from "./config.js";
import { htmlToText } from "./gwt-rpc.js";

export const TEXTO_LIBRE_FIELDS = [
  {
    key: "resumenLibreCurriculum",
    label: "Resumen libre del currículum",
  },
  {
    key: "otrosMeritosLiderazgo",
    label: "Otros méritos de liderazgo",
  },
];

const TEXTO_LIBRE_URL = `${CVN_EDITOR_URL}#TEXTO_LIBRE`;

export function normalizeTextoLibreData(data) {
  return Object.fromEntries(
    TEXTO_LIBRE_FIELDS.map(({ key }) => {
      const html = data?.[key]?.html ?? data?.[key] ?? "";
      return [key, { texto: htmlToText(html), html }];
    }),
  );
}

export function formatTextoLibre(data, { raw = false } = {}) {
  return TEXTO_LIBRE_FIELDS.map(({ key, label }) => {
    const value = raw ? data[key]?.html : data[key]?.texto;
    const body = value && value.length ? value : "(empty — textarea has no content)";
    return `${label}\n${"=".repeat(label.length)}\n\n${body}`;
  }).join("\n\n");
}

export async function extractTextoLibreData(page) {
  await page.goto(TEXTO_LIBRE_URL, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });

  await page.waitForFunction(
    () =>
      document.body?.textContent?.includes("Resumen libre del currículum") &&
      document.body?.textContent?.includes("Otros méritos de liderazgo"),
    { timeout: 20000 },
  );

  // GWT fills the rich-text iframes asynchronously after rendering the labels.
  await page.waitForTimeout(3000);

  const raw = await page.evaluate((fields) => {
    const normalize = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const readIframeHtml = (iframe) => {
      try {
        return iframe.contentDocument?.body?.innerHTML || "";
      } catch {
        return "";
      }
    };

    const result = {};
    const legends = Array.from(document.querySelectorAll("legend"));

    for (const { key, label } of fields) {
      const candidates = legends
        .filter((legend) => normalize(legend.textContent) === label)
        .map((legend) => {
          const fieldset = legend.closest("fieldset");
          const iframe = fieldset?.querySelector("iframe.richTextArea");
          const rect = iframe?.getBoundingClientRect();
          return { legend, fieldset, iframe, rect };
        })
        .filter(({ iframe, rect }) => iframe && rect?.width > 0 && rect?.height > 0);

      const match = candidates[0];
      result[key] = match ? readIframeHtml(match.iframe) : "";
    }

    return result;
  }, TEXTO_LIBRE_FIELDS);

  return normalizeTextoLibreData(raw);
}
