/**
 * Capture the persistirBeans payload for an H-Index row under
 * "Producción científica" (section 060.010.000.000).
 *
 * Navigates to Actividad científica → Producción científica, opens the
 * "Índice H" grid's "Añadir" form, fills valor + fecha + fuente (GOOGLE
 * SCHOLAR), and intercepts the persistirBeans RPC so we can reverse-engineer
 * the exact direct-mode payload.
 *
 * Usage:  node capture-indice-h.mjs
 * (interactive — keeps the browser visible; uses the persistent CVN profile)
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
    writeFileSync("./captures/indice-h_persistirBeans_" + captured.length + ".txt", body);
    console.log(
      "  💾 CAPTURED persistirBeans #" + captured.length +
        " (" + body.split("|").length + " tokens)",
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

// Also capture the beansPorPagina list so we can see existing rows.
page.on("request", (req) => {
  const body = req.postData() || "";
  if (body.includes("beansPorPagina") && body.includes("060.010.000.000")) {
    writeFileSync("./captures/indice-h_list_" + Date.now() + ".txt", body);
  }
});

const today = new Date();
const fecha = `${String(today.getDate()).padStart(2, "0")}/${String(today.getMonth() + 1).padStart(2, "0")}/${today.getFullYear()}`;

try {
  prompt(
    "The browser shows the CVN landing page (#INDEX).\n" +
      "Click 'Mi CVN Online' to enter the GWT editor if needed, then expand\n" +
      "'Actividad científica y tecnológica' → 'Producción científica' until\n" +
      "you can see the 'Índice H' DataGrid. Then press ENTER to continue...",
  );
  await page.bringToFront();

  console.log("→ Clicking 'Añadir' on the Índice H grid...");
  // The Índice H grid toolbar has an Añadir (plus) image button.
  const clicked = await clickWithFallback(page, {
    primarySelector: "img[title='Añadir']",
    label: "Índice H Añadir",
    waitAfterClick: 4000,
    maxRetries: 3,
  });
  console.log("  Añadir clicked: " + clicked);

  prompt("The 'Añadir' form should be open now. Press ENTER to fill it...");
  let r;

  // Índice H (valor) — numeric. The dropdown "Fuente de Indice H" is a select.
  r = await fillOneField(page, { labelText: "Índice H", val: "99", kind: "text" });
  console.log("  " + (r.ok ? "✅" : "❌") + " Índice H=99: " + (r.set || JSON.stringify(r)));

  r = await fillOneField(page, { labelText: "Fecha de aplicación", val: fecha, kind: "text" });
  console.log("  " + (r.ok ? "✅" : "❌") + " Fecha=" + fecha + ": " + (r.set || JSON.stringify(r)));

  // Fuente dropdown — select GOOGLE SCHOLAR by visible text.
  r = await fillOneField(page, { labelText: "Fuente", val: "GOOGLE SCHOLAR", kind: "select" });
  console.log(
    "  " + (r.ok ? "✅" : "❌") + " Fuente=GOOGLE SCHOLAR: " +
      (r.ok ? r.chosen + " [code=" + r.chosenValue + "]" : JSON.stringify(r)),
  );

  prompt("Fields filled. Press ENTER to click 'Guardar' and capture persistirBeans...");
  // The form's Guardar button.
  const guardarBtns = await page.locator("text=Guardar").all();
  for (const btn of guardarBtns) {
    try {
      const box = await btn.boundingBox();
      if (box && box.y > 0) {
        await btn.click({ force: true, timeout: 5000 });
        console.log("  ✅ Clicked Guardar");
        break;
      }
    } catch {}
  }
  await page.waitForTimeout(6000);

  if (captured.length) {
    console.log("\n✅ Captured " + captured.length + " persistirBeans payload(s).");
    console.log("   Saved to ./captures/indice-h_persistirBeans_*.txt");
  } else {
    console.log("\n⚠️  No persistirBeans captured. Check the browser — did it save?");
  }
  prompt("Done. Press ENTER to close the browser.");
} finally {
  await context.close();
}
