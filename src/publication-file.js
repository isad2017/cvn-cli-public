import { readFileSync } from "fs";
import { resolve } from "path";

const SCHEMA = "cvn-cli.publication.v1";

/**
 * Load and validate metadata for a DOI-less direct publication insert.
 *
 * @param {string} filePath JSON file path
 * @returns {object} normalized metadata accepted by addPublicacionDirect
 */
export function loadPublicationFile(filePath) {
  if (!filePath) {
    throw new Error(
      "--publicaciones --add requires --publication-file <path> or --doi <doi>",
    );
  }

  const absolutePath = resolve(filePath);
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(absolutePath, "utf8"));
  } catch (err) {
    throw new Error(`Could not read publication file "${filePath}": ${err.message}`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Publication file must contain one JSON object");
  }
  if (parsed.schema && parsed.schema !== SCHEMA) {
    throw new Error(
      `Unsupported publication schema "${parsed.schema}"; expected "${SCHEMA}"`,
    );
  }

  const requiredStrings = [
    "titulo",
    "tipoCodigo",
    "soporteCodigo",
    "nombrePublicacion",
    "fecha",
  ];
  for (const field of requiredStrings) {
    if (typeof parsed[field] !== "string" || !parsed[field].trim()) {
      throw new Error(`Publication field "${field}" is required`);
    }
  }

  if (!/^\d{1,2}\/\d{4}$|^\d{1,2}\/\d{1,2}\/\d{4}$/.test(parsed.fecha)) {
    throw new Error(
      'Publication field "fecha" must use MM/YYYY or DD/MM/YYYY format',
    );
  }
  if (!Array.isArray(parsed.autores) || parsed.autores.length === 0) {
    throw new Error('Publication field "autores" must contain at least one author');
  }

  const autores = parsed.autores.map((author, index) => {
    if (!author || typeof author !== "object" || Array.isArray(author)) {
      throw new Error(`Author ${index + 1} must be a JSON object`);
    }
    if (typeof author.apellido1 !== "string" || !author.apellido1.trim()) {
      throw new Error(`Author ${index + 1} requires "apellido1"`);
    }
    return {
      nombre: String(author.nombre || "").trim(),
      apellido1: author.apellido1.trim(),
      apellido2: String(author.apellido2 || "").trim(),
      firma: String(author.firma || "").trim(),
      posicion: Number(author.posicion) || index + 1,
    };
  });

  const issns = [
    ...(Array.isArray(parsed.issns) ? parsed.issns : []),
    ...(parsed.issn ? [parsed.issn] : []),
  ]
    .map((value) => String(value).trim().toUpperCase())
    .filter((value, index, all) => value && all.indexOf(value) === index);
  for (const issn of issns) {
    if (!/^\d{4}-\d{3}[\dX]$/.test(issn)) {
      throw new Error(`Invalid ISSN "${issn}"; expected NNNN-NNNX`);
    }
  }

  const posicionFirma = Number(parsed.posicionFirma) || 1;
  if (posicionFirma < 1 || posicionFirma > autores.length) {
    throw new Error(
      `"posicionFirma" must be between 1 and ${autores.length}`,
    );
  }

  const doi = String(parsed.doi || "")
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, "")
    .trim();
  let jcr = null;
  if (parsed.jcr != null) {
    if (typeof parsed.jcr !== "object" || Array.isArray(parsed.jcr)) {
      throw new Error('Publication field "jcr" must be a JSON object');
    }
    for (const field of ["categoria", "indiceImpacto", "posicion", "numRevistas"]) {
      if (parsed.jcr[field] == null || String(parsed.jcr[field]).trim() === "") {
        throw new Error(`JCR field "${field}" is required`);
      }
    }
    jcr = {
      categoria: String(parsed.jcr.categoria).trim(),
      indiceImpacto: String(parsed.jcr.indiceImpacto).trim(),
      posicion: Number(parsed.jcr.posicion),
      numRevistas: Number(parsed.jcr.numRevistas),
      quartile: String(parsed.jcr.quartile || "").trim().toUpperCase(),
      dentro25:
        parsed.jcr.dentro25 != null
          ? Boolean(parsed.jcr.dentro25)
          : String(parsed.jcr.quartile || "").trim().toUpperCase() === "Q1",
      year: parsed.jcr.year != null ? Number(parsed.jcr.year) : null,
    };
    if (!Number.isFinite(jcr.posicion) || !Number.isFinite(jcr.numRevistas)) {
      throw new Error('JCR fields "posicion" and "numRevistas" must be numbers');
    }
  }

  return {
    ...parsed,
    schema: parsed.schema || SCHEMA,
    titulo: parsed.titulo.trim(),
    tipoCodigo: parsed.tipoCodigo.trim(),
    soporteCodigo: parsed.soporteCodigo.trim(),
    nombrePublicacion: parsed.nombrePublicacion.trim(),
    fecha: parsed.fecha.trim(),
    editorial: String(parsed.editorial || "").trim(),
    volumen: String(parsed.volumen || "").trim(),
    paginas: String(parsed.paginas || "").trim(),
    doi,
    issns,
    autores,
    posicionFirma,
    gradoCodigo: String(parsed.gradoCodigo || "070").trim(),
    jcr,
  };
}
