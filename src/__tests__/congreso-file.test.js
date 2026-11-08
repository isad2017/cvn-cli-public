import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { loadCongresoFile } from "../congreso-file.js";

function writeCongreso(data) {
  const dir = mkdtempSync(join(tmpdir(), "cvn-congreso-"));
  const file = join(dir, "congreso.json");
  writeFileSync(file, JSON.stringify(data));
  return file;
}

test("loadCongresoFile loads and normalizes the example", () => {
  const congreso = loadCongresoFile("examples/congreso.json");
  assert.equal(congreso.schema, "cvn-cli.congreso.v1");
  assert.equal(congreso.fecha, "22/06/2025");
  assert.equal(congreso.tipoEventoCodigo, "008");
  assert.equal(congreso.tipoParticipacionCodigo, "960");
});

test("loadCongresoFile normalizes one-digit date components", () => {
  const file = writeCongreso({
    titulo: "Talk",
    nombreCongreso: "Conference",
    fecha: "2/6/2025",
  });
  assert.equal(loadCongresoFile(file).fecha, "02/06/2025");
});

test("loadCongresoFile rejects an invalid fecha", () => {
  const file = writeCongreso({
    titulo: "Talk",
    nombreCongreso: "Conference",
    fecha: "2025-06-22",
  });
  assert.throws(() => loadCongresoFile(file), /must use MM\/YYYY/);
});

test("loadCongresoFile rejects missing required fields", () => {
  const file = writeCongreso({ nombreCongreso: "Conference", fecha: "06/2025" });
  assert.throws(() => loadCongresoFile(file), /"titulo" is required/);
});

test("loadCongresoFile rejects an invalid dropdown code", () => {
  const file = writeCongreso({
    titulo: "Talk",
    nombreCongreso: "Conference",
    fecha: "06/2025",
    tipoParticipacionCodigo: "oral",
  });
  assert.throws(() => loadCongresoFile(file), /Invalid Congreso dropdown code/);
});
