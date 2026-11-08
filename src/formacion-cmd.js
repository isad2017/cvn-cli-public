import { ENV } from "./config.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { getFormacion } from "./rpc-client.js";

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

function printRows(title, rows, fields) {
  console.log(`\n${title} (${rows.length})`);
  if (!rows.length) {
    console.log("  —");
    return;
  }
  for (const [index, row] of rows.entries()) {
    console.log(`  ${index + 1}. ${row[fields[0][0]] || "—"}`);
    for (const [key, label] of fields.slice(1)) {
      console.log(`     ${label}: ${row[key] || "—"}`);
    }
  }
}

export async function runFormacion(opts = {}) {
  if (!opts.direct) {
    throw new Error(
      "--formacion currently requires --direct. Run: cvn-cli --formacion --direct",
    );
  }

  const log = opts.json ? console.error : console.log;
  const session = resolveCookies({ json: opts.json });
  log("Fetching education and training via direct RPC...");
  const data = await getFormacion(session);
  if (!data) {
    throw new Error("Direct RPC failed. Run cvn-cli --auth and try again.");
  }

  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
    return data;
  }

  const title = "CVN - Formación seleccionada";
  const width = 54;
  console.log(`\n╔${"═".repeat(width)}╗`);
  console.log(`║  ${title.padEnd(width - 2, " ")}║`);
  console.log(`╚${"═".repeat(width)}╝`);
  printRows("Estudios de 1º y 2º ciclo", data.estudiosPrimerSegundoCiclo, [
    ["nombreTitulo", "Título"],
    ["entidadTitulacion", "Entidad"],
    ["fechaTitulacion", "Fecha"],
  ]);
  printRows("Doctorados", data.doctorados, [
    ["programaDoctorado", "Programa"],
    ["entidadTitulacion", "Entidad"],
    ["fechaTitulacion", "Fecha"],
  ]);
  printRows("Conocimiento de idiomas", data.conocimientoIdiomas, [
    ["idioma", "Idioma"],
    ["comprensionAuditiva", "Comprensión auditiva"],
    ["comprensionLectura", "Comprensión lectora"],
    ["interaccionOral", "Interacción oral"],
    ["expresionOral", "Expresión oral"],
    ["expresionEscrita", "Expresión escrita"],
  ]);
  printRows("Cursos y seminarios de mejora docente", data.cursosMejoraDocente, [
    ["titulo", "Título"],
    ["entidadOrganizadora", "Entidad"],
    ["fechaFinalizacion", "Fecha"],
  ]);
  console.log("");
  return data;
}
