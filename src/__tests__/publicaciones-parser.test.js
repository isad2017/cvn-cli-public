/**
 * Tests for the publicaciones parsers (list + detail).
 *
 * Uses captured GWT-RPC responses as fixtures so the tests run offline
 * (no live CVN session required).
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parsePublicacionesResponse,
  parsePublicacionDetailResponse,
} from "../gwt-rpc.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, "fixtures");

const listBody = readFileSync(
  join(FIXTURES, "publicaciones-list-raw.txt"),
  "utf8",
);
const detailBody = readFileSync(
  join(FIXTURES, "publicacion-detail-raw.txt"),
  "utf8",
);
const impactDetailBody = readFileSync(
  join(FIXTURES, "publicacion-impacto-detail-raw.txt"),
  "utf8",
);

// --- List parser ---

test("parsePublicacionesResponse extracts summary fields + itemId", () => {
  const pubs = parsePublicacionesResponse(listBody);
  assert.ok(pubs.length > 0, "should parse at least one publication");

  const first = pubs[0];
  assert.equal(
    first.titulo,
    "Synthetic publication 01",
  );
  assert.equal(first.nombrePublicacion, "Example journal 01");
  assert.equal(first.tipo, "Artículo científico");
  assert.ok(first.fecha, "should have a fecha");
  assert.ok(first.itemId, "should have an itemId");
  assert.equal(typeof first.itemId, "number");
  assert.ok(first.itemId > 1000, "itemId should look like a real id");

  // Every publication should carry an itemId (needed for detail fetch)
  for (const p of pubs) {
    assert.ok(
      p.itemId,
      `publication "${p.titulo?.slice(0, 30)}" missing itemId`,
    );
  }
});

// --- Detail parser ---

test("parsePublicacionDetailResponse extracts all detail fields", () => {
  const d = parsePublicacionDetailResponse(detailBody);
  assert.ok(d, "parser should return a record");

  // Scalar fields
  assert.equal(d.tipoCodigo, "020");
  assert.equal(
    d.titulo,
    "Synthetic publication 01",
  );
  assert.equal(d.soporteCodigo, "057");
  assert.equal(d.volumen, "35");
  assert.equal(d.paginas, "102834");
  assert.equal(d.editorial, "Elsevier BV");
  assert.equal(d.year, 2026);
  assert.equal(d.nombrePublicacion, "Example journal 01");
  assert.equal(d.gradoContribucion, "070");
  assert.equal(d.doi, "10.0000/example.001");

  // Doubles are raw numbers (not string-table refs)
  assert.equal(d.posicionFirma, 3);
  assert.equal(d.numTotalAutores, 5);

  // Authors sorted by signature order
  assert.deepEqual(d.autores, [
    "Ficticio, D.",
    "Ejemplo-Compuesto, J.",
    "Ejemplo, J.",
    "Modelo, R.",
    "Muestra, R.",
  ]);
  assert.equal(
    d.autoresFirma,
    "Ficticio, D.; Ejemplo-Compuesto, J.; Ejemplo, J.; Modelo, R.; Muestra, R.",
  );
  assert.equal(d.autoresDetalle.length, 5);
  assert.equal(d.autoresDetalle[0].order, 1);
  assert.equal(d.autoresDetalle[4].order, 5);
});

test("parsePublicacionDetailResponse returns null for empty/invalid body", () => {
  assert.equal(parsePublicacionDetailResponse(""), null);
  assert.equal(parsePublicacionDetailResponse("garbage"), null);
  assert.equal(parsePublicacionDetailResponse("//EX[err]"), null);
});

test("parsePublicacionDetailResponse reads ISSN from the dedicated field", () => {
  const body =
    "//OK" +
    JSON.stringify([
      3, 1, 2,
      ["rO0ABXcEAAAAAA==", "1529-3181", "060.010.010.160"],
      0,
      7,
    ]);
  assert.equal(parsePublicacionDetailResponse(body).issn, "1529-3181");
});

test("parsePublicacionDetailResponse exposes JCR impact details", () => {
  const d = parsePublicacionDetailResponse(impactDetailBody);
  assert.deepEqual(d.indiceImpacto, {
    indice: "3.3",
    fuente: "000",
    categoria: "COMPUTER SCIENCE, SOFTWARE ENGINEERING",
    posicion: 40,
    numRevistas: 108,
    dentro25: false,
  });
});

test("parsePublicacionDetailResponse does not include null fields", () => {
  const d = parsePublicacionDetailResponse(detailBody);
  for (const [k, v] of Object.entries(d)) {
    assert.ok(v !== null && v !== undefined, `field ${k} should not be null`);
  }
});
