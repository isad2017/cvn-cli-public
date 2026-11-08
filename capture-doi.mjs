/**
 * Capture a persistirBeans payload WITH a DOI filled in the
 * "Identificador publicación" multi-value table.
 *
 * Uses the persistent CVN profile (log in once, reuse forever).
 */
import { writeFileSync, mkdirSync, existsSync } from "fs";
import {
  launchCaptureSession,
  fillOneField,
  prompt,
  clickWithFallback,
} from "./src/capture-helpers.js";

if (!existsSync("./captures")) mkdirSync("./captures", { recursive: true });

const { context, page } = await launchCaptureSession({ headless: false });

let captured = [];
page.on("request", (req) => {
  const body = req.postData() || "";
  if (body.includes("persistirBeans")) {
    captured.push(body);
    writeFileSync(
      "./captures/doi_persistirBeans_" + captured.length + ".txt",
      body,
    );
    console.log(
      "  💾 CAPTURED #" +
        captured.length +
        " (" +
        body.split("|").length +
        " tokens)",
    );
  }
});
page.on("response", async (res) => {
  const body = res.request().postData() || "";
  if (body.includes("persistirBeans")) {
    try {
      console.log("  📥 response: " + (await res.text()).slice(0, 80));
    } catch {}
  }
});

try {
  prompt("Press ENTER to navigate to Publicaciones...");
  await page
    .locator("text=Actividad científica y tecnológica")
    .first()
    .click({ force: true });
  await page.waitForTimeout(7000);
  await page
    .locator("text=Publicaciones científicas y técnicas")
    .first()
    .click({ force: true });
  await page.waitForTimeout(7000);

  prompt(
    "On Publicaciones. Press ENTER to open new publication form (Añadir)...",
  );
  await page.locator("img[title='Añadir']").first().click();
  await page.waitForTimeout(5000);
  try {
    await page.locator("text=Más campos").first().click({ timeout: 5000 });
    console.log("   ✅ Clicked 'Más campos'");
  } catch {
    console.log("   (i) 'Más campos' not found — may already be expanded");
  }
  await page.waitForTimeout(2000);

  prompt("Form open. Press ENTER to fill main fields...");
  const ts = Date.now();
  const mains = [
    { labelText: "Tipo de producción", code: "020", kind: "select" },
    { labelText: "Fecha de publicación", val: "06/2026", kind: "text" },
    { labelText: "Tipo de soporte", code: "057", kind: "select" },
    {
      labelText: "Título de la publicación",
      val: "CAPTURE DOI " + ts,
      kind: "text",
    },
    {
      labelText: "Nombre de la publicación",
      val: "Journal of Test",
      kind: "text",
    },
    { labelText: "Editorial", val: "Test Pub", kind: "text" },
    { labelText: "Volumen", val: "42", kind: "text" },
    { labelText: "Inicial", val: "100", kind: "text" },
  ];
  for (const f of mains) {
    const r = await fillOneField(page, f);
    console.log(
      "  " +
        (r.ok ? "✅" : "❌") +
        " " +
        f.labelText +
        ": " +
        (r.chosen || r.set || r.reason),
    );
    await page.waitForTimeout(200);
  }

  prompt("Main fields filled. Press ENTER to fill the 3 target fields...");
  let r = await fillOneField(page, {
    labelText: "Nº total de autores",
    val: "2",
    kind: "text",
  });
  console.log(
    "  " +
      (r.ok ? "✅" : "❌") +
      " Nº total de autores=2: " +
      (r.set || r.reason),
  );
  r = await fillOneField(page, {
    labelText: "Posición de firma",
    val: "1",
    kind: "text",
  });
  console.log(
    "  " +
      (r.ok ? "✅" : "❌") +
      " Posición de firma=1: " +
      (r.set || r.reason),
  );
  r = await fillOneField(page, {
    labelText: "Grado de contribución",
    val: "Autor",
    kind: "select",
  });
  console.log(
    "  " +
      (r.ok ? "✅" : "❌") +
      " Grado de contribución: " +
      (r.ok ? r.chosen + " [" + r.chosenValue + "]" : JSON.stringify(r)),
  );

  prompt("3 fields filled. Press ENTER to add 2 authors...");
  await page.evaluate(() => {
    for (const e of document.querySelectorAll(".gwt-Label")) {
      if ((e.textContent || "").includes("Autores")) {
        e.scrollIntoView();
        break;
      }
    }
  });
  await page.waitForTimeout(1000);

  const AUTHOR_ANADIR =
    "#registrosgrid > tbody > tr:nth-child(3) > td > fieldset > table > tbody > tr:nth-child(5) > td > table > tbody > tr > td > fieldset > table > tbody > tr:nth-child(1) > td > table > tbody > tr > td > table > tbody > tr > td:nth-child(12) > img";
  // Count authors currently in the table (rows with a "Firma" column under the autores grid)
  let authorRowCount = await page
    .locator('#registrosgrid td:has-text("Firma")')
    .count()
    .catch(() => 0);
  async function clickAuthorAnadir() {
    const prevCount = authorRowCount;
    const ok = await clickWithFallback(page, {
      primarySelector: AUTHOR_ANADIR,
      label: "author Añadir",
      verify: async (p) => {
        const c = await p
          .locator('#registrosgrid td:has-text("Firma")')
          .count()
          .catch(() => 0);
        authorRowCount = c;
        return c > prevCount;
      },
      waitAfterClick: 2000,
      maxRetries: 3,
    });
    return ok;
  }

  await fillOneField(page, {
    labelText: "Nombre",
    val: "Autor",
    kind: "text",
    occurrence: 0,
  });
  await fillOneField(page, {
    labelText: "Primer Apellido",
    val: "Demo",
    kind: "text",
    occurrence: 0,
  });
  await fillOneField(page, {
    labelText: "Firma",
    val: "Demo, A.K.",
    kind: "text",
    occurrence: 0,
  });
  await page.waitForTimeout(500);
  await clickAuthorAnadir();
  console.log("  ✅ Author 1 added");

  await fillOneField(page, {
    labelText: "Nombre",
    val: "Autora",
    kind: "text",
    occurrence: 0,
  });
  await fillOneField(page, {
    labelText: "Primer Apellido",
    val: "Prueba",
    kind: "text",
    occurrence: 0,
  });
  await fillOneField(page, {
    labelText: "Firma",
    val: "Prueba, P.",
    kind: "text",
    occurrence: 0,
  });
  await page.waitForTimeout(500);
  await clickAuthorAnadir();
  console.log("  ✅ Author 2 added");

  // ===== DOI / Identifier section =====
  prompt(
    "2 authors added. Press ENTER to scroll to Identificador publicación and inspect...",
  );
  await page.evaluate(() => {
    for (const e of document.querySelectorAll(".gwt-Label")) {
      if ((e.textContent || "").includes("Identificador publicación")) {
        e.scrollIntoView();
        break;
      }
    }
  });
  await page.waitForTimeout(1500);

  const anadirInfo = await page.evaluate(() => {
    return Array.from(document.querySelectorAll("img[title='Añadir']"))
      .map((img) => {
        const r = img.getBoundingClientRect();
        return {
          y: Math.round(r.y),
          x: Math.round(r.x),
          visible: !!img.offsetParent,
        };
      })
      .filter((i) => i.visible && i.y > 0);
  });
  console.log("   📋 Visible Añadir buttons (y/x):");
  for (const a of anadirInfo) console.log("      y=" + a.y + " x=" + a.x);

  const labelInfo = await page.evaluate(() => {
    const out = [];
    for (const n of document.querySelectorAll(
      ".gwt-Label, .label-titulo, legend",
    )) {
      const t = (n.textContent || "").trim();
      if (t && n.offsetParent) {
        const r = n.getBoundingClientRect();
        if (r.y > 0)
          out.push({
            text: t.slice(0, 40),
            y: Math.round(r.y),
            x: Math.round(r.x),
          });
      }
    }
    return out.filter((l) => /dentific|SBN|SSN|OI|epósito/i.test(l.text));
  });
  console.log("   📋 Identifier-related labels:");
  for (const l of labelInfo)
    console.log("      [y=" + l.y + '] "' + l.text + '"');

  prompt(
    "Inspect the browser. Press ENTER to click the identifier 'Añadir' button...",
  );

  // Primary selector for the identifier-section Añadir button (captured from live form).
  // If it's wrong, clickWithFallback will ask for the correct selector on the terminal.
  const ID_ANADIR =
    "#registrosgrid > tbody > tr:nth-child(6) > td > fieldset > table > tbody > tr:nth-child(3) > td > table > tbody > tr > td > fieldset > table > tbody > tr:nth-child(1) > td > table > tbody > tr > td:nth-child(1) > table > tbody > tr > td:nth-child(1) > img";

  // Verifier: after a successful Añadir click, a "Tipo identificador" dropdown
  // (with a DOI option) becomes available in the identifier section.
  const idAdded = await clickWithFallback(page, {
    primarySelector: ID_ANADIR,
    label: "identifier Añadir",
    verify: async (p) => {
      // Look for any visible <select> near "Identificador publicación" that has options
      const found = await p.evaluate(() => {
        const selects = Array.from(
          document.querySelectorAll("select.gwt-ListBox"),
        );
        for (const sel of selects) {
          if (!sel.offsetParent) continue;
          const opts = Array.from(sel.options).map((o) =>
            (o.textContent || "").trim().toLowerCase(),
          );
          if (opts.some((o) => o === "doi" || o.includes("doi"))) return true;
        }
        return false;
      });
      return found;
    },
    waitAfterClick: 2000,
    maxRetries: 3,
  });
  console.log(
    "   Identifier row ready: " +
      (idAdded ? "yes" : "no (will try to fill anyway)"),
  );

  prompt(
    "Check if a new identifier row appeared. Press ENTER to select DOI type and fill value...",
  );
  r = await fillOneField(page, {
    labelText: "Tipo identificador",
    val: "DOI",
    kind: "select",
  });
  console.log(
    "  " +
      (r.ok ? "✅" : "❌") +
      " Tipo identificador=DOI: " +
      (r.ok ? r.chosen + " [" + r.chosenValue + "]" : JSON.stringify(r)),
  );
  r = await fillOneField(page, {
    labelText: "Identificador publicación",
    val: "10.0000/example.001",
    kind: "text",
  });
  console.log(
    "  " +
      (r.ok ? "✅" : "❌") +
      " Identificador publicación: " +
      (r.set || r.reason),
  );

  prompt("DOI filled. Press ENTER to click Guardar and capture...");
  const GUARDAR_BTN =
    "#registrosgrid > tbody > tr:nth-child(4) > td > button.guardarButton";
  await page
    .locator(GUARDAR_BTN)
    .last()
    .scrollIntoViewIfNeeded()
    .catch(() => {});
  await page.waitForTimeout(300);
  await page.locator(GUARDAR_BTN).last().click({ timeout: 10000 });
  console.log("   ✅ Clicked Guardar");
  await page.waitForTimeout(8000);

  console.log("\n============================================================");
  console.log(
    captured.length
      ? "✅ Captured " + captured.length + " payload(s)!"
      : "❌ No payloads captured!",
  );
  console.log("============================================================");

  prompt("Done. Press ENTER to close browser...");
} finally {
  await context.close();
}
console.log("🏁 Done");
