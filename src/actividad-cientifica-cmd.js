/**
 * --actividad-cientifica command: aggregate all sections under
 * "Actividad científica y tecnológica" into a single output.
 */

import { loadCookieCache, requireExtensionAuth } from "./auth.js";
import { ENV } from "./config.js";
import { getPublicaciones } from "./rpc-client.js";
import { getCongresos } from "./rpc-client.js";
import { getDivulgacion } from "./rpc-client.js";
import { getComites } from "./rpc-client.js";
import { getEstancias } from "./rpc-client.js";
import { getPeriodos } from "./rpc-client.js";
import { getOtrosMeritos } from "./rpc-client.js";
import { getIndicadoresGenerales } from "./rpc-client.js";
import { getIndiceHList } from "./rpc-client.js";

function resolveCookies({ json = false } = {}) {
  const log = json ? console.error : console.log;
  const cache = loadCookieCache();
  if (cache?.cvnNode) {
    log("📁 Using cached cookies from ~/.cvn-cli/cookies.json\n");
    return { cvnNode: cache.cvnNode, jsessionid: cache.jsessionid };
  }
  const envCvnNode = process.env[ENV.COOKIE];
  if (envCvnNode) {
    log("📁 Using cookies from environment variables\n");
    return {
      cvnNode: envCvnNode,
      jsessionid: process.env[ENV.JSESSION_COOKIE] || null,
    };
  }
  log("🔐 No cookies found. Use the CVN CLI Authentication extension.");
  try {
    const e = requireExtensionAuth({ quiet: true });
    return { cvnNode: e.cvnNode, jsessionid: e.jsessionid };
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(1);
  }
}

const SECTIONS = [
  { name: "Publicaciones", fn: getPublicaciones, isList: true },
  { name: "Congresos", fn: getCongresos, isList: true },
  { name: "Divulgación", fn: getDivulgacion, isList: true },
  { name: "Comités", fn: getComites, isList: true },
  { name: "Estancias", fn: getEstancias, isList: true },
  { name: "Períodos", fn: getPeriodos, isList: true },
  { name: "Otros méritos", fn: getOtrosMeritos, isList: false },
  { name: "Indicadores generales", fn: getIndicadoresGenerales, isList: false },
  { name: "Índice H", fn: getIndiceHList, isList: true },
];

export function buildActividadCientificaJson(results) {
  return Object.fromEntries(
    results.map((result) => [result.section, result.records]),
  );
}

export async function runActividadCientifica(opts = {}) {
  const jsonOutput = opts.json ?? false;
  const log = jsonOutput ? console.error : console.log;
  const { cvnNode, jsessionid } = resolveCookies({ json: jsonOutput });

  log("Fetching all Actividad Científica sections via direct RPC...\n");

  const startTime = Date.now();
  const results = await Promise.all(
    SECTIONS.map(async (section) => {
      const t0 = Date.now();
      const data = await section.fn({ cvnNode, jsessionid });
      const elapsed = Date.now() - t0;

      if (
        data === null ||
        (Array.isArray(data) && data.length === 0 && section.isList)
      ) {
        log(`  ${section.name.padEnd(22)} 0 records (${elapsed}ms)`);
        return { section: section.name, records: [], count: 0 };
      }
      if (section.isList) {
        log(
          `  ${section.name.padEnd(22)} ${data.length} records (${elapsed}ms)`,
        );
        return {
          section: section.name,
          records: data,
          count: data.length,
        };
      }

      const text = opts.raw ? data?.html || "" : data?.texto || "";
      const hasText = text.length > 0;
      log(
        `  ${section.name.padEnd(22)} ${hasText ? "✓" : "empty"} (${elapsed}ms)`,
      );
      return {
        section: section.name,
        records: text,
        count: hasText ? 1 : 0,
      };
    }),
  );

  const total = Date.now() - startTime;

  // Output
  if (jsonOutput) {
    console.log(JSON.stringify(buildActividadCientificaJson(results), null, 2));
  } else {
    console.log(`\n${"═".repeat(60)}`);
    console.log(`  CVN — Actividad Científica y Tecnológica`);
    console.log(`${"═".repeat(60)}`);

    for (const r of results) {
      if (r.count === 0) continue;
      console.log(`\n── ${r.section} (${r.count}) ──`);

      if (Array.isArray(r.records)) {
        for (const [i, rec] of r.records.entries()) {
          const title =
            rec.titulo ||
            rec.nombrePublicacion ||
            (rec.valor ? `h=${rec.valor} · ${rec.fuente || "sin fuente"}` : "");
          console.log(`  ${i + 1}. ${title}`);
        }
      } else {
        console.log(`  ${r.records}`);
      }
    }

    console.log(`\n${"─".repeat(60)}`);
    console.log(`  Total sections: ${results.length}  |  Time: ${total}ms`);
    console.log(`${"─".repeat(60)}`);
  }

  return results;
}
