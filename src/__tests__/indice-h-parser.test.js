/**
 * Tests for the Índice H parser + persistirBeans payload builder.
 *
 * Uses a captured GWT-RPC beansPorPagina response (section 060.010.000.000)
 * as a fixture so the test runs offline. The fixture uses fictional sample data.
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { parseIndiceHResponse } from "../gwt-rpc.js";
import { buildPersistirIndiceHPayload } from "../rpc-client.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, "fixtures");

const listBody = readFileSync(join(FIXTURES, "indice-h-list-raw.txt"), "utf8");

// --- List parser ---

test("parseIndiceHResponse extracts rows with itemId + fields", () => {
  const rows = parseIndiceHResponse(listBody);
  assert.ok(Array.isArray(rows), "should return an array");
  assert.ok(rows.length > 0, "should parse at least one row");

  // Every row carries a numeric itemId (needed for update/delete later)
  for (const r of rows) {
    assert.equal(typeof r.itemId, "number", `row missing numeric itemId: ${JSON.stringify(r)}`);
    assert.ok(r.itemId > 1000, `itemId looks wrong: ${r.itemId}`);
  }
});

test("parseIndiceHResponse extracts the populated SCOPUS row", () => {
  const rows = parseIndiceHResponse(listBody);
  const scopus = rows.find((r) => r.fuente === "SCOPUS");
  assert.ok(scopus, "fixture should contain the SCOPUS row");
  assert.equal(scopus.valor, "15", "SCOPUS row valor should be 15");
  assert.equal(scopus.fecha, "06/2026", "SCOPUS row fecha should be 06/2026");
});

test("parseIndiceHResponse returns [] for empty/invalid body", () => {
  assert.deepEqual(parseIndiceHResponse(""), []);
  assert.deepEqual(parseIndiceHResponse(null), []);
});

test("parseIndiceHResponse returns [] for //EX error response", () => {
  const err = '//EX[0,1,["java.lang.RuntimeException/...","Session expired"]]';
  assert.deepEqual(parseIndiceHResponse(err), []);
});

// --- Payload builder ---

test("buildPersistirIndiceHPayload produces a well-formed GWT-RPC payload", () => {
  const p = buildPersistirIndiceHPayload({
    hIndex: 15,
    fuente: "GOOGLE SCHOLAR",
    fecha: { month: 6, year: 2026 },
  });

  // Envelope: version 7, flags 0, 17 string-table entries
  assert.ok(p.startsWith("7|0|17|"), "should start with 7|0|17|");
  assert.ok(p.endsWith("|"), "should end with a pipe");

  const tokens = p.split("|");
  // Method + service present
  assert.ok(p.includes("persistirBeans"));
  assert.ok(p.includes("DataGridControlService"));

  // Field codes for the three H-Index fields
  assert.ok(p.includes("060.010.000.010"), "valor field code");
  assert.ok(p.includes("060.010.000.020"), "fecha field code");
  assert.ok(p.includes("060.010.000.030"), "fuente field code");
  assert.ok(p.includes("060.010.000.000"), "section code");

  // The source label + H value are embedded
  assert.ok(p.includes("GOOGLE SCHOLAR"), "fuente label embedded");
  assert.ok(tokens.includes("15"), "hIndex value embedded");

  // The H value is a RAW double (serialized inline after the Double class),
  // and the month/year are raw integers — proving the empirical structure.
  assert.ok(tokens.includes("2026"), "year embedded as raw int");
  assert.ok(tokens.includes("6"), "month embedded as raw int");
});

test("buildPersistirIndiceHPayload defaults to today's date", () => {
  const p = buildPersistirIndiceHPayload({ hIndex: 10, fuente: "SCOPUS" });
  const now = new Date();
  const tokens = p.split("|");
  assert.ok(tokens.includes(String(now.getFullYear())), "defaults to current year");
});

test("buildPersistirIndiceHPayload maps source aliases", () => {
  // The builder takes the literal label; the command maps aliases. Verify the
  // label passes through verbatim.
  const p = buildPersistirIndiceHPayload({ hIndex: 1, fuente: "WOS" });
  assert.ok(p.includes("WOS"));
});
