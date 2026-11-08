/**
 * Playwright-based scraper for CVN editor data.
 *
 * Uses a headless browser to navigate the CVN editor, inject the session cookie,
 * and extract form data from the DOM. This is the most reliable approach since
 * the CVN editor uses GWT-RPC (a complex binary serialization protocol).
 */

import { chromium } from "playwright";
import {
  CVN_EDITOR_URL,
  SESSION_COOKIE_NAME,
  JSESSION_COOKIE_NAME,
  SECTIONS,
} from "./config.js";

/**
 * Launch a browser, inject the CVN session cookies, and navigate to the editor.
 *
 * @param {object} cookies - Cookie values
 * @param {string} cookies.cvnNode - CVN_NODE cookie value
 * @param {string} cookies.jsessionid - JSESSIONID cookie value
 * @param {object} [opts]
 * @param {boolean} [opts.headless=true]
 * @param {number} [opts.slowMo=0]
 * @returns {Promise<{browser: import('playwright').Browser, context: import('playwright').BrowserContext, page: import('playwright').Page}>}
 */
export async function launchCvnSession({ cvnNode, jsessionid }, opts = {}) {
  const { headless = true, slowMo = 0 } = opts;

  const browser = await chromium.launch({ headless, slowMo });
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
  });

  // Inject both cookies before navigation
  const cookiesToSet = [
    {
      name: SESSION_COOKIE_NAME,
      value: cvnNode,
      domain: "editor.cvn.fecyt.es",
      path: "/",
      secure: true,
      sameSite: "Lax",
    },
  ];

  if (jsessionid) {
    cookiesToSet.push({
      name: JSESSION_COOKIE_NAME,
      value: jsessionid,
      domain: "editor.cvn.fecyt.es",
      path: "/editor/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    });
  }

  await context.addCookies(cookiesToSet);

  const page = await context.newPage();
  return { browser, context, page };
}

/**
 * Extract personal identification data from the CVN editor DOM.
 *
 * @param {import('playwright').Page} page - Playwright page object
 * @returns {Promise<object>} Personal data object
 */
export async function extractIdentificationData(page) {
  // Navigate to the identification section
  await page.goto(`${CVN_EDITOR_URL}#${SECTIONS.IDENTIFICACION}`);

  // Wait for the GWT app to render (look for known form fields)
  await page.waitForSelector("input.gwt-TextBox, input.longTextBox", {
    timeout: 15000,
  });

  // Wait a bit more for all fields to populate
  await page.waitForTimeout(3000);

  // Extract all form data from the DOM
  const data = await page.evaluate(() => {
    const getText = (labelText) => {
      const inputs = document.querySelectorAll(
        'input[type="text"], input:not([type])',
      );
      for (const input of inputs) {
        // Strategy 1: check if any ancestor's direct text content contains the label
        let el = input.parentElement;
        for (let i = 0; i < 8 && el; i++) {
          // Check the element's own text (not children's) for the label
          const directText = Array.from(el.childNodes)
            .filter(
              (n) =>
                n.nodeType === 3 ||
                n.tagName === "SPAN" ||
                n.tagName === "LABEL",
            )
            .map((n) => n.textContent.trim())
            .join(" ");
          if (
            directText.toLowerCase().includes(labelText.toLowerCase()) &&
            input.value.trim()
          ) {
            return input.value.trim();
          }
          el = el.parentElement;
        }
        // Strategy 2: check previous siblings of ancestors
        let parent = input.parentElement;
        for (let i = 0; i < 6 && parent; i++) {
          let prev = parent.previousElementSibling;
          for (let j = 0; j < 3 && prev; j++) {
            if (
              prev.textContent
                .trim()
                .toLowerCase()
                .includes(labelText.toLowerCase()) &&
              input.value.trim()
            ) {
              return input.value.trim();
            }
            prev = prev.previousElementSibling;
          }
          parent = parent.parentElement;
        }
      }
      return "";
    };

    const getSelect = (labelText) => {
      const selects = document.querySelectorAll("select");
      for (const sel of selects) {
        let parent = sel.parentElement;
        for (let i = 0; i < 6 && parent; i++) {
          const prev = parent.previousElementSibling;
          if (
            prev &&
            prev.textContent
              .trim()
              .toLowerCase()
              .includes(labelText.toLowerCase())
          ) {
            return sel.options[sel.selectedIndex]?.text?.trim() || sel.value;
          }
          parent = parent.parentElement;
        }
      }
      return "";
    };

    // Extract known fields
    const primerApellido = getText("Primer Apellido");
    const segundoApellido = getText("Segundo Apellido");
    const nombre = getText("Nombre");
    const dni = getText("DNI");
    const email = getText("Correo electrónico");
    const sexo = getSelect("Sexo");
    const telefono = getText("Número");
    const paginaWeb = getText("Página web personal");
    const direccion = getText("Dirección de contacto");
    const direccionResto = getText("Resto de dirección");
    const codigoPostal = getText("Código postal");
    const ciudadContacto = getText("Ciudad de contacto");
    const ciudadNacimiento = getText("Ciudad de nacimiento");

    // Date: look for dd/mm/yyyy pattern
    const fechaNacimiento = (() => {
      const inputs = document.querySelectorAll(
        'input[type="text"], input:not([type])',
      );
      for (const input of inputs) {
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(input.value.trim())) {
          return input.value.trim();
        }
      }
      return "";
    })();

    // ORCID: looks like 0000-000X-XXXX-XXXX
    const orcid = (() => {
      const inputs = document.querySelectorAll(
        'input[type="text"], input:not([type])',
      );
      for (const input of inputs) {
        if (/^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/.test(input.value.trim())) {
          return input.value.trim();
        }
      }
      return "";
    })();

    // ResearcherID: looks like G-XXXX-YYYY
    const researcherId = (() => {
      const inputs = document.querySelectorAll(
        'input[type="text"], input:not([type])',
      );
      for (const input of inputs) {
        if (/^[A-Z]-\d{4}-\d{4}$/.test(input.value.trim())) {
          return input.value.trim();
        }
      }
      return "";
    })();

    return {
      nombre,
      primerApellido,
      segundoApellido,
      sexo,
      fechaNacimiento,
      dni,
      email,
      telefono,
      paginaWeb,
      direccion,
      direccionResto,
      codigoPostal,
      ciudadContacto,
      ciudadNacimiento,
      orcid,
      researcherId,
    };
  });

  return data;
}

/**
 * Extract professional situation data.
 *
 * @param {import('playwright').Page} page
 * @returns {Promise<object[]>}
 */
export async function extractSituacionProfesional(page) {
  await page.goto(`${CVN_EDITOR_URL}#${SECTIONS.SITUACION_PROFESIONAL}`);
  await page.waitForSelector("input.gwt-TextBox, input.longTextBox, table", {
    timeout: 15000,
  });
  await page.waitForTimeout(3000);

  const data = await page.evaluate(() => {
    const rows = [];
    // Look for table rows with professional data
    const tableCells = document.querySelectorAll("td div, td span, td input");
    tableCells.forEach((cell) => {
      const text = cell.textContent?.trim() || cell.value?.trim();
      if (text && text.length > 2) {
        rows.push(text);
      }
    });
    return rows;
  });

  return data;
}

/**
 * Close the browser session.
 */
export async function closeSession(browser) {
  if (browser) {
    await browser.close();
  }
}
