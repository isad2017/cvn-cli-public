import { ENV } from "./config.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { getSituacionProfesional } from "./rpc-client.js";

function resolveCookies({ json = false } = {}) {
  const log = json ? console.error : console.log;
  const cache = loadCookieCache();
  if (cache?.cvnNode) {
    log("📁 Using cached cookies from ~/.cvn-cli/cookies.json");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }

  const cvnNode = process.env[ENV.COOKIE];
  const jsessionid = process.env[ENV.JSESSION_COOKIE];
  if (cvnNode) {
    log("📁 Using cookies from environment variables");
    return { cvnNode, jsessionid: jsessionid || null };
  }

  log("🔐 No cookies found. Use the CVN CLI Authentication extension.");
  try {
    const extracted = requireExtensionAuth({ quiet: true });
    return { cvnNode: extracted.cvnNode, jsessionid: extracted.jsessionid };
  } catch (err) {
    console.error(`\n❌ Could not load cookies: ${err.message}`);
    process.exit(1);
  }
}

function printRows(title, rows) {
  console.log(`\n${title} (${rows.length})`);
  if (!rows.length) {
    console.log("  —");
    return;
  }
  for (const [index, row] of rows.entries()) {
    console.log(`  ${index + 1}. ${row.categoriaProfesional || "—"}`);
    console.log(`     Entidad: ${row.entidadEmpleadora || "—"}`);
    console.log(`     Inicio: ${row.fechaInicio || "—"}`);
  }
}

export async function runSituacion(opts = {}) {
  if (!opts.direct) {
    throw new Error(
      "--situacion currently requires --direct. Run: cvn-cli --situacion --direct",
    );
  }

  const log = opts.json ? console.error : console.log;
  const session = resolveCookies({ json: opts.json });
  log("Fetching professional situation via direct RPC...");
  const data = await getSituacionProfesional(session);
  if (!data) {
    throw new Error("Direct RPC failed. Run cvn-cli --auth and try again.");
  }

  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
  } else {
    console.log("\n╔══════════════════════════════════════════════════════╗");
    console.log("║   CVN - Situación profesional                         ║");
    console.log("╚══════════════════════════════════════════════════════╝");
    const resumen = opts.raw
      ? data.resumenActividadProfesional.html
      : data.resumenActividadProfesional.texto;
    console.log(`\nResumen de la actividad profesional\n\n${resumen || "—"}`);
    printRows("Situación profesional actual", data.situacionProfesionalActual);
    printRows("Cargos y actividades anteriores", data.cargosAnteriores);
    console.log("");
  }

  return data;
}
