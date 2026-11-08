import { readFileSync } from "fs";
import { resolve } from "path";

const SCHEMA = "cvn-cli.congreso.v1";

const CODE_FIELDS = {
  paisCelebracionCodigo: /^\d{3}$/,
  paisEntidadOrganizadoraCodigo: /^\d{3}$/,
  paisPublicacionCodigo: /^\d{3}$/,
  tipoEventoCodigo: /^(008|064|031|063|065|OTHERS)$/,
  formaContribucionCodigo:
    /^(020|203|202|004|209|106|208|018|207|032|205|206|211|210|204|OTHERS)$/,
  ambitoCodigo: /^(000|010|020|030|OTHERS)$/,
  tipoParticipacionCodigo: /^(050|060|070|080|730|960|970|OTHERS)$/,
  intervencionCodigo: /^(000|770|879|880|OTHERS)$/,
  comiteAdmisionCodigo: /^(T|V)$/,
  publicacionActaCodigo: /^(T|V)$/,
  autorCorrespondenciaCodigo: /^(T|V)$/,
};

function normalizeDate(value, field) {
  const text = String(value || "").trim();
  const match = text.match(/^(?:(\d{1,2})\/)?(\d{1,2})\/(\d{4})$/);
  if (!match) {
    throw new Error(
      `Congreso field "${field}" must use MM/YYYY or DD/MM/YYYY format`,
    );
  }
  const [, day, month, year] = match;
  const mm = Number(month);
  const dd = day == null ? null : Number(day);
  if (mm < 1 || mm > 12 || (dd != null && (dd < 1 || dd > 31))) {
    throw new Error(
      `Congreso field "${field}" must use MM/YYYY or DD/MM/YYYY format`,
    );
  }
  return day == null
    ? `${String(mm).padStart(2, "0")}/${year}`
    : `${String(dd).padStart(2, "0")}/${String(mm).padStart(2, "0")}/${year}`;
}

export function loadCongresoFile(filePath) {
  if (!filePath) {
    throw new Error("--congresos --add requires --congreso-file <path>");
  }

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(filePath), "utf8"));
  } catch (err) {
    throw new Error(`Could not read congreso file "${filePath}": ${err.message}`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Congreso file must contain one JSON object");
  }
  if (parsed.schema && parsed.schema !== SCHEMA) {
    throw new Error(
      `Unsupported congreso schema "${parsed.schema}"; expected "${SCHEMA}"`,
    );
  }
  for (const field of ["titulo", "nombreCongreso", "fecha"]) {
    if (typeof parsed[field] !== "string" || !parsed[field].trim()) {
      throw new Error(`Congreso field "${field}" is required`);
    }
  }

  const normalized = { schema: parsed.schema || SCHEMA };
  for (const [key, value] of Object.entries(parsed)) {
    if (value == null) continue;
    normalized[key] = typeof value === "string" ? value.trim() : value;
  }
  normalized.titulo = parsed.titulo.trim();
  normalized.nombreCongreso = parsed.nombreCongreso.trim();
  normalized.fecha = normalizeDate(parsed.fecha, "fecha");
  if (parsed.fechaFin) {
    normalized.fechaFin = normalizeDate(parsed.fechaFin, "fechaFin");
  }
  if (parsed.fechaPublicacion) {
    normalized.fechaPublicacion = normalizeDate(
      parsed.fechaPublicacion,
      "fechaPublicacion",
    );
  }

  for (const [field, pattern] of Object.entries(CODE_FIELDS)) {
    const value = normalized[field];
    if (value && !pattern.test(String(value))) {
      throw new Error(`Invalid Congreso dropdown code "${value}" for "${field}"`);
    }
  }

  return normalized;
}
