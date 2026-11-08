/**
 * Tests for the "Indicadores generales de calidad" rich-text parser.
 *
 * Uses a captured GWT-RPC response (getResultadosForRichTextControl) as a
 * fixture so the test runs offline (no live CVN session required). Guards
 * against both correctness (HTML entity decoding) and robustness (structural
 * GWT-RPC parsing instead of keyword heuristics) regressions.
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseIndicadoresGeneralesResponse,
  parseRichTextControlStateResponse,
} from "../gwt-rpc.js";
import { buildPersistirRichTextPayload } from "../rpc-client.js";
import {
  loadIndicadoresGeneralesFile,
  textToHtml,
} from "../indicadores-generales-cmd.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, "fixtures");

const body = readFileSync(
  join(FIXTURES, "indicadores-generales-raw.txt"),
  "utf8",
);

// --- Structural extraction + full entity decoding ---

test("parseIndicadoresGeneralesResponse extracts the rich-text body", () => {
  const res = parseIndicadoresGeneralesResponse(body);
  assert.ok(res, "should return an object, not null");
  assert.ok(res.texto.length > 0, "texto should be non-empty");
  assert.ok(res.html.length > 0, "html should be non-empty");
  assert.ok(
    res.texto.startsWith("H-Index: 3"),
    `texto should start with "H-Index: 3", got: ${res.texto.slice(0, 30)}`,
  );
});

test("rich-text state parser extracts dynamic identifiers for safe updates", () => {
  const state = parseRichTextControlStateResponse(body);
  assert.deepEqual(state.metadata, {
    richTextIdentifier: 100002,
    sessionId: 100000,
    itemIdentifier: 100001,
    fieldCode: "060.010.060.010",
    sectionCode: "060.010.060.000",
  });
});

test("direct rich-text writer reproduces the captured browser payload", () => {
  const captured = readFileSync(
    join(FIXTURES, "indicadores-generales-save.txt"),
    "utf8",
  ).trimEnd();
  const parts = captured.split("|");
  const unescapeGwt = (value) =>
    value
      .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
      .replace(/\\!/g, "|")
      .replace(/\\\\/g, "\\");
  const built = buildPersistirRichTextPayload({
    html: unescapeGwt(parts[11]),
    texto: unescapeGwt(parts[12]),
    metadata: {
      richTextIdentifier: 100002,
      sessionId: 100000,
      itemIdentifier: 100001,
      fieldCode: "060.010.060.010",
      sectionCode: "060.010.060.000",
    },
  });
  assert.equal(built, captured);
});

test("texto input is HTML-escaped before rich-text writing", () => {
  assert.equal(
    textToHtml('A < B & "C"\nsegunda línea'),
    "A &lt; B &amp; &quot;C&quot;<br/>segunda línea",
  );
});

test("indicadores input loader accepts texto-only JSON", () => {
  assert.deepEqual(
    loadIndicadoresGeneralesFile(
      join(FIXTURES, "indicadores-generales-input.json"),
    ),
    {
      html: "Primera &amp; segunda<br/>Tercera",
      texto: "Primera & segunda\nTercera",
    },
  );
});

test("texto has NO raw HTML entities (all decoded)", () => {
  const { texto } = parseIndicadoresGeneralesResponse(body);
  assert.ok(!texto.includes("&amp;"), "texto must not contain &amp;");
  assert.ok(!texto.includes("&gt;"), "texto must not contain &gt;");
  assert.ok(!texto.includes("&lt;"), "texto must not contain &lt;");
  assert.ok(!texto.includes("&quot;"), "texto must not contain &quot;");
  assert.ok(!texto.includes("&apos;"), "texto must not contain &apos;");
  assert.ok(!texto.includes("&#160;"), "texto must not contain numeric &#160;");
});

test("texto decodes &amp; -> & and &gt; -> >", () => {
  const { texto } = parseIndicadoresGeneralesResponse(body);
  assert.ok(
    texto.includes("Standards & Interfaces"),
    "should contain decoded ampersand in 'Standards & Interfaces'",
  );
  assert.ok(
    texto.includes(">"),
    "should contain decoded '>' from &gt; (e.g. '->')",
  );
});

test("html preserves the raw markup for round-tripping", () => {
  const { html } = parseIndicadoresGeneralesResponse(body);
  assert.ok(html.includes("<br>"), "html should keep raw <br> tags");
  assert.ok(html.includes("&amp;"), "html should keep raw &amp; entities");
  assert.ok(html.includes("H-Index"), "html should contain the content");
});

test("parser is structural, not keyword-dependent", () => {
  // Replace the recognizable keywords with innocuous text in the content
  // string only; structural parsing must STILL find the content via the
  // CvnRichTextId type marker + SEP layout.
  const arr = JSON.parse(body.slice(4));
  const st = arr.at(-3);
  // Content is the only string starting with "H-Index"
  const ci = st.findIndex(
    (s) => typeof s === "string" && s.startsWith("H-Index"),
  );
  assert.ok(ci >= 0, "fixture should contain the content string");
  arr[arr.length - 3] = [
    ...st.slice(0, ci),
    "Plain boring text without any keywords.",
    ...st.slice(ci + 1),
  ];
  const mutated = "//OK" + JSON.stringify(arr);
  const res = parseIndicadoresGeneralesResponse(mutated);
  assert.ok(res, "should still return an object");
  assert.equal(
    res.texto,
    "Plain boring text without any keywords.",
    "structural parsing finds content without keywords",
  );
});

// --- Edge cases ---

test("empty body returns null", () => {
  assert.equal(parseIndicadoresGeneralesResponse(""), null);
  assert.equal(parseIndicadoresGeneralesResponse(null), null);
});

test("//EX[...] error response returns null", () => {
  const err = '//EX[0,1,["java.lang.RuntimeException/...","Session expired"]]';
  assert.equal(parseIndicadoresGeneralesResponse(err), null);
});

test("empty textarea (no CvnRichTextId content) returns empty texto+html", () => {
  // A descriptor-only response: valid structure (payload + stringTable +
  // version + flags) but the string table has SEP and no CvnRichTextId data
  // row, so there is nothing to extract.
  const stringTable = [
    "es.fecyt.cvn.editor.presentacion.EditControl.shared.EditControlResult/1",
    "es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/2",
    "rO0ABXcEAAAAAA==",
  ];
  // arr layout: [...payload, stringTable, version, flags]
  const empty = "//OK" + JSON.stringify([stringTable, 0, 0]);
  const res = parseIndicadoresGeneralesResponse(empty);
  assert.deepEqual(res, { texto: "", html: "" });
});
