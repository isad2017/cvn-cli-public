#!/usr/bin/env node
/**
 * Transform backup/papers.json (cvn-cli --detail OUTPUT format) into individual
 * files in backup/papers-v1/ using the cvn-cli.publication.v1 INPUT schema
 * accepted by `--publicaciones --add --direct --publication-file`.
 *
 * Each output file is validated through the real loadPublicationFile() loader,
 * so anything that survives this script is guaranteed to be accepted by --add.
 *
 * Usage:
 *   node transform-papers.mjs                # write + validate all
 *   node transform-papers.mjs --dry-run      # validate only, do not write
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, basename } from "node:path";
import { loadPublicationFile } from "./src/publication-file.js";

const SOURCE = "backup/papers.json";
const OUT_DIR = "backup/papers-v1";
const DRY_RUN = process.argv.includes("--dry-run");

// --- Helpers --------------------------------------------------------------

/**
 * Parse a CVN firma string ("Apellido, Iniciales" or "Apellido1 Apellido2, I.")
 * into { nombre, apellido1, apellido2, firma }.
 * "Ficticio, D."         -> { apellido1:"Ficticio", nombre:"D." }
 * "Ejemplo-Compuesto, J."         -> { apellido1:"Ejemplo-Compuesto", nombre:"J." }
 * "de la Torre, M. A."    -> { apellido1:"de la Torre", nombre:"M. A." }
 * "Smith"                 -> { apellido1:"Smith", nombre:"" }
 */
function parseAuthor(firma) {
  const raw = String(firma || "").trim();
  if (!raw) return { nombre: "", apellido1: "Unknown", apellido2: "", firma: raw };
  const commaIdx = raw.indexOf(",");
  if (commaIdx === -1) {
    // No comma: assume the whole thing is apellido1
    return { nombre: "", apellido1: raw, apellido2: "", firma: raw };
  }
  const apellidos = raw.slice(0, commaIdx).trim();
  const iniciales = raw.slice(commaIdx + 1).trim();
  const parts = apellidos.split(/\s+/);
  const apellido1 = parts[0] || apellidos;
  const apellido2 = parts.length > 1 ? parts.slice(1).join(" ") : "";
  return { nombre: iniciales, apellido1, apellido2, firma: raw };
}

/**
 * Convert the --detail indiceImpacto object into a publication.v1 `jcr` object.
 * Returns null if any required validator field (categoria / indiceImpacto /
 * posicion / numRevistas) cannot be confidently produced, so the loader won't
 * reject the whole publication.
 *
 * Input shape: { indice:"1.9 (Q3)", fuente:"000", categoria:"COMPUTER...",
 *                posicion:78, numRevistas:128, dentro25:false }
 */
function parseIndiceImpacto(ii, paperYear) {
  if (!ii || typeof ii !== "object") return null;
  const categoria = String(ii.categoria || "").trim();
  const posicion = Number(ii.posicion);
  const numRevistas = Number(ii.numRevistas);
  if (!categoria) return null;
  if (!Number.isFinite(posicion) || !Number.isFinite(numRevistas)) return null;

  // indice may be "1.9 (Q3)", "1.9", "Q1", "" or even "1.9 (Q3); 2.1 (Q2)"
  const indiceStr = String(ii.indice || "").trim();
  const m = indiceStr.match(/([\d.]+)\s*(?:\((Q[1-4])\))?/);
  const indiceImpacto = m && m[1] ? m[1] : "";
  const quartile = m && m[2] ? m[2] : "";

  // If we cannot extract a numeric indiceImpacto, skip jcr entirely
  if (!indiceImpacto) return null;

  return {
    year: paperYear != null ? Number(paperYear) : null,
    categoria,
    indiceImpacto,
    quartile,
    posicion,
    numRevistas,
    dentro25: ii.dentro25 != null ? Boolean(ii.dentro25) : false,
  };
}

function normalizeIssn(issn) {
  const s = String(issn || "").trim().toUpperCase();
  if (!s) return null;
  return /^\d{4}-\d{3}[\dX]$/.test(s) ? s : null;
}

/**
 * Normalize fecha to MM/YYYY or DD/MM/YYYY (the two formats loadPublicationFile
 * accepts). The --detail output sometimes stores a bare 4-digit year ("2025")
 * when the CVN item has no month/day; we default those to January (01/YYYY).
 * Returns "" if the value cannot be coerced.
 */
function normalizeFecha(fecha) {
  const s = String(fecha || "").trim();
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)) return s; // DD/MM/YYYY
  if (/^\d{1,2}\/\d{4}$/.test(s)) return s; // MM/YYYY
  if (/^\d{4}$/.test(s)) return `01/${s}`; // YYYY -> 01/YYYY
  return "";
}

// --- Main -----------------------------------------------------------------

const papers = JSON.parse(readFileSync(SOURCE, "utf8"));
console.log(`Loaded ${papers.length} papers from ${SOURCE}`);

if (!DRY_RUN) {
  if (existsSync(OUT_DIR)) rmSync(OUT_DIR, { recursive: true, force: true });
  mkdirSync(OUT_DIR, { recursive: true });
}

// Temp dir for dry-run validation (loader takes a file path)
const tmpRoot = DRY_RUN ? mkdtempSync(join(tmpdir(), "cvn-papers-")) : null;

let okCount = 0;
const failures = [];
const written = [];

for (let i = 0; i < papers.length; i++) {
  const p = papers[i];
  const idx = String(i + 1).padStart(2, "0");

  const issns = [normalizeIssn(p.issn)].filter(Boolean);
  const autores = (p.autores && p.autores.length ? p.autores : []).map(
    (firma, k) => ({ ...parseAuthor(firma), posicion: k + 1 }),
  );

  if (autores.length === 0) {
    failures.push({ idx, titulo: p.titulo, error: "no authors" });
    continue;
  }

  // Clamp posicionFirma to the number of parsed authors
  let posicionFirma = Number(p.posicionFirma);
  if (!Number.isFinite(posicionFirma) || posicionFirma < 1) posicionFirma = 1;
  if (posicionFirma > autores.length) posicionFirma = autores.length;

  const out = {
    schema: "cvn-cli.publication.v1",
    tipoCodigo: String(p.tipoCodigo || "020"),
    titulo: String(p.titulo || "").trim(),
    soporteCodigo: String(p.soporteCodigo || "057"),
    nombrePublicacion: String(p.nombrePublicacion || "").trim(),
    editorial: String(p.editorial || "").trim(),
    volumen: String(p.volumen || "").trim(),
    paginas: String(p.paginas || "").trim(),
    fecha: normalizeFecha(p.fecha),
    doi: String(p.doi || "").trim(),
    issns,
    posicionFirma,
    gradoCodigo: String(p.gradoContribucion || "070"),
    jcr: parseIndiceImpacto(p.indiceImpacto, p.year),
    autores,
  };

  // Validate through the real loader
  const validatePath = DRY_RUN
    ? join(tmpRoot, `paper-${idx}.json`)
    : join(OUT_DIR, `paper-${idx}.json`);
  writeFileSync(validatePath, JSON.stringify(out, null, 2));

  try {
    loadPublicationFile(validatePath);
    okCount++;
    if (!DRY_RUN) written.push(validatePath);
  } catch (err) {
    failures.push({ idx, titulo: p.titulo, error: err.message });
  }
}

console.log("");
console.log(`✅ Valid (publication.v1): ${okCount}/${papers.length}`);
if (written.length) console.log(`📁 Written to ${OUT_DIR}/ (${written.length} files)`);
if (failures.length) {
  console.log(`❌ Failed: ${failures.length}`);
  for (const f of failures) {
    console.log(`   paper #${f.idx} — ${f.titulo?.slice(0, 60)}`);
    console.log(`       ↳ ${f.error}`);
  }
  process.exit(1);
}
