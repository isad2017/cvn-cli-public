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

test("parsePublicacionesResponse maps entries by field code, not by position", () => {
  // The live grid serializes the columns as journal, fuente, tipo, título,
  // fecha — a different order than the older fixture. Rows after the first
  // reference the first row's strings by back-reference.
  const stringTable = [
    "java.util.HashMap/1797211028",
    "java.lang.String/2004016611",
    "060.010.010.210",
    "Journal A",
    "060.010.010.550",
    "",
    "060.010.010.010",
    "Artículo científico",
    "060.010.010.030",
    "Title A",
    "060.010.010.140",
    "01/2026",
    "java.lang.Integer/3438268394",
    "RowWrapper",
    "Title B",
  ];
  const STRING = 2;
  const row = (itemId, entries) => [
    14, 13, itemId,
    1, 5,
    ...entries,
  ];
  const toks = [
    ...row(1111111111, [
      STRING, 3, STRING, 4, // journal
      STRING, 5, STRING, 6, // fuente
      STRING, 7, STRING, 8, // tipo
      STRING, 9, STRING, 10, // título
      STRING, 11, STRING, 12, // fecha
    ]),
    ...row(2222222222, [
      -20, -21, // journal (backref)
      -22, -23, // fuente (backref to "")
      -24, -25, // tipo (backref)
      -26, STRING, 15, // título (new string)
      -28, -29, // fecha (backref)
    ]),
  ];
  const body = "//OK" + JSON.stringify([...toks.reverse(), stringTable, 0, 7]);

  const pubs = parsePublicacionesResponse(body);
  assert.equal(pubs.length, 2);
  assert.deepEqual(
    {
      titulo: pubs[0].titulo,
      nombrePublicacion: pubs[0].nombrePublicacion,
      tipo: pubs[0].tipo,
      fecha: pubs[0].fecha,
      fuente: pubs[0].fuente,
      itemId: pubs[0].itemId,
    },
    {
      titulo: "Title A",
      nombrePublicacion: "Journal A",
      tipo: "Artículo científico",
      fecha: "01/2026",
      fuente: "",
      itemId: 1111111111,
    },
  );
  // Back-references must resolve to the first row's values.
  assert.equal(pubs[1].titulo, "Title B");
  assert.equal(pubs[1].nombrePublicacion, "Journal A");
  assert.equal(pubs[1].tipo, "Artículo científico");
  assert.equal(pubs[1].fecha, "01/2026");
  assert.equal(pubs[1].itemId, 2222222222);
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
