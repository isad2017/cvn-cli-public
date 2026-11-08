import { ENV } from "./config.js";
import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { getDocente } from "./rpc-client.js";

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

function printRichText(title, value, raw) {
  console.log(`\n${title}\n\n${raw ? value.html : value.texto || "—"}`);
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

export async function runDocente(opts = {}) {
  if (!opts.direct) {
    throw new Error(
      "--docente currently requires --direct. Run: cvn-cli --docente --direct",
    );
  }

  const log = opts.json ? console.error : console.log;
  const session = resolveCookies({ json: opts.json });
  log("Fetching teaching activity via direct RPC...");
  const data = await getDocente(session);
  if (!data) {
    throw new Error("Direct RPC failed. Run cvn-cli --auth and try again.");
  }

  if (opts.json) {
    console.log(JSON.stringify(data, null, 2));
    return data;
  }

  const title = "CVN - Actividad docente seleccionada";
  const width = 54;
  console.log(`\n╔${"═".repeat(width)}╗`);
  console.log(`║  ${title.padEnd(width - 2, " ")}║`);
  console.log(`╚${"═".repeat(width)}╝`);
  printRichText(
    "Pluralidad, interdisciplinariedad y complejidad docente",
    data.pluralidadInterdisciplinariedadComplejidad,
    opts.raw,
  );
  printRows(
    "Dirección de tesis doctorales y/o trabajos fin de estudios",
    data.direccionTesisTrabajosFinEstudios,
    [
      ["tituloTrabajo", "Título"],
      ["entidadRealizacion", "Entidad"],
      ["fechaDefensa", "Fecha"],
    ],
  );
  printRows("Cursos y seminarios impartidos", data.cursosSeminariosImpartidos, [
    ["nombreEvento", "Evento"],
    ["entidadOrganizadora", "Entidad"],
    ["fechaImparticion", "Fecha"],
  ]);
  printRows(
    "Material y otras publicaciones docentes o pedagógicas",
    data.materialPublicacionesDocentes,
    [
      ["nombreMaterial", "Material"],
      ["tituloPublicacion", "Publicación"],
      ["fechaPublicacion", "Fecha"],
    ],
  );
  printRows("Proyectos de innovación docente", data.proyectosInnovacionDocente, [
    ["tituloProyecto", "Proyecto"],
    ["entidadFinanciadora", "Entidad"],
    ["fechaFinalizacion", "Fecha"],
  ]);
  printRichText("Otros méritos de docencia", data.otrosMeritosDocencia, opts.raw);
  console.log("");
  return data;
}
