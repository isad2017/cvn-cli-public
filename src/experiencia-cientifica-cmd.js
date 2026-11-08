import { ENV } from "./config.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { getExperienciaCientifica } from "./rpc-client.js";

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
    throw new Error(`Could not load cookies: ${err.message}`);
  }
}

function printProjects(title, rows, entityKey) {
  console.log(`\n${title} (${rows.length})`);
  if (!rows.length) {
    console.log("  —");
    return;
  }
  for (const [index, row] of rows.entries()) {
    console.log(`  ${index + 1}. ${row.nombreProyecto || "—"}`);
    console.log(`     Entidad: ${row[entityKey] || "—"}`);
    console.log(`     Fecha de inicio: ${row.fechaInicio || "—"}`);
  }
}

export async function runExperienciaCientifica(opts = {}) {
  if (!opts.direct) {
    throw new Error(
      "--experiencia-cientifica currently requires --direct. Run: cvn-cli --experiencia-cientifica --direct",
    );
  }

  const log = opts.json ? console.error : console.log;
  const session = resolveCookies({ json: opts.json });
  log("Fetching scientific and technological experience via direct RPC...");
  const data = await getExperienciaCientifica(session);
  if (!data) {
    throw new Error("Direct RPC failed. Run cvn-cli --auth and try again.");
  }

  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
    return data;
  }

  const title = "CVN - Experiencia científica y tecnológica";
  const width = 54;
  console.log(`\n╔${"═".repeat(width)}╗`);
  console.log(`║  ${title.padEnd(width - 2, " ")}║`);
  console.log(`╚${"═".repeat(width)}╝`);
  printProjects(
    "Proyectos de I+D+i competitivos",
    data.proyectosCompetitivos,
    "entidadRealizacion",
  );
  printProjects(
    "Contratos, convenios o proyectos de I+D+i no competitivos",
    data.proyectosNoCompetitivos,
    "entidadesFinanciadoras",
  );
  console.log("\nTransferencia e intercambio de conocimiento\n");
  console.log(
    opts.raw
      ? data.transferenciaConocimiento.html
      : data.transferenciaConocimiento.texto || "—",
  );
  console.log("");
  return data;
}
