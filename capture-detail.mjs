/**
 * Capture the DETAIL RPC for an existing publication.
 *
 * Mirrors capture-doi.mjs: persistent profile, interactive prompts, logs EVERY
 * .rpc request+response. Navigate to Publicaciones, then OPEN an existing
 * publication (double-click its row / click its edit icon — whichever the
 * editor uses). The detail-fetch RPC will be captured to /tmp/cvn-detail-capture/.
 *
 * Usage: node capture-detail.mjs   (run interactively; follow the prompts)
 */
import { writeFileSync, mkdirSync, existsSync } from "fs";
import { launchCaptureSession, prompt } from "./src/capture-helpers.js";

const CAPTURE_DIR = "/tmp/cvn-detail-capture";
if (!existsSync(CAPTURE_DIR)) mkdirSync(CAPTURE_DIR, { recursive: true });

const { context, page } = await launchCaptureSession({ headless: false });

let n = 0;
// Log ALL .rpc requests + responses (not just persistirBeans) so we catch the
// detail-fetch method whatever it's called.
page.on("response", async (res) => {
  const req = res.request();
  if (!req.url().endsWith(".rpc")) return;
  const postData = req.postData() || "";
  n++;
  const method = postData.split("|")[6] || "?";
  const svc = req.url().split("/").pop();
  let respBody = "";
  try {
    respBody = await res.text();
  } catch {}
  writeFileSync(
    `${CAPTURE_DIR}/${String(n).padStart(2, "0")}_${svc}_${method}_REQ.txt`,
    postData,
  );
  writeFileSync(
    `${CAPTURE_DIR}/${String(n).padStart(2, "0")}_${svc}_${method}_RESP.txt`,
    respBody,
  );
  console.log(
    `  #${String(n).padStart(2)} ${svc.replace(".rpc", "")}.${method}  HTTP ${res.status()}  req=${postData.length}b resp=${respBody.length}b`,
  );
});

try {
  prompt("Press ENTER to navigate via the menu to Publicaciones...");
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
    "Publicaciones grid loaded.\n" +
      "  >>> In the BROWSER: OPEN an existing publication (double-click its row,\n" +
      "  >>> or click its edit/modify icon) so the detail form loads.\n" +
      "  >>> If there's a 'Más campos' link, click it too.\n" +
      "  Press ENTER here ONCE the detail form is fully open...",
  );

  prompt("Detail should be captured. Press ENTER to close the browser...");
} finally {
  await context.close();
}
console.log(`\n🏁 Done — ${n} RPC calls saved to ${CAPTURE_DIR}/`);
