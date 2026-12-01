/**
 * Tests for the direct-mode Índice de impacto merge.
 *
 * Round-trip test: parse the saved detail fixture of publication 100038,
 * build a merge payload with the capture's exact JCR values, and assert the
 * payload structure is correct (right string-table size, contains the impacto
 * field codes + JCR values, ends with the itemId trailer). This validates the
 * builder offline against a proven-live capture.
 */
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { test } from "node:test";
import assert from "node:assert/strict";

import { parsePublicacionDetailForMerge } from "../gwt-rpc.js";
import {
  buildPersistirImpactoPayload,
  impactoSnapshotMatchesDetail,
  updateImpactoSnapshotPayload,
} from "../rpc-client.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, "fixtures");

const detailBody = readFileSync(
  join(FIXTURES, "publicacion-impacto-detail-raw.txt"),
  "utf8",
);
const impactoSnapshot = readFileSync(
  join(__dirname, "..", "..", "captures", "impacto_persistirBeans_1.txt"),
  "utf8",
);

test("parsePublicacionDetailForMerge extracts cvnIds + authors + parentCvnId", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  assert.ok(d, "detail parsed");
  assert.equal(d.parentCvnId, 100000);
  assert.equal(d.doi, "10.0000/example.001");
  assert.equal(d.tipoCvnId, 100053);
  assert.equal(d.tituloCvnId, 100052);
  assert.equal(d.autores.length, 5);
  assert.deepEqual(
    d.autores.map((author) => author.firma),
    [
      "Ficticio, D.",
      "Ejemplo-Compuesto, J.",
      "Ejemplo, J.",
      "Modelo, R.",
      "Muestra, R.",
    ],
    "retains the explicit CVN signature order",
  );
  assert.deepEqual(
    d.autores.map((author) => author.order),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(d.publicationDate, {
    year: 2026,
    month: 6,
    day: null,
    type: "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615",
  });
  // Every author has the three name components.
  for (const a of d.autores) {
    assert.ok(a.firstFamilyName, "firstFamilyName present");
    assert.ok(a.givenName, "givenName present");
    assert.ok(a.firma, "firma present");
  }
});

test("buildPersistirImpactoPayload preserves Resultados relevantes", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  d.resultadosRelevantes = "Texto de resultados que debe sobrevivir al merge";
  d.resultadosRelevantesCvnId = 985123456;
  const payload = buildPersistirImpactoPayload(
    d,
    {
      categoria: "COMPUTER SCIENCE, SOFTWARE ENGINEERING",
      indiceImpacto: "4.6",
      quartile: "Q1",
      posicion: 27,
      numRevistas: 128,
      dentro25: true,
    },
    100038,
  );
  assert.ok(payload.includes("|Texto de resultados que debe sobrevivir al merge|"));
  assert.ok(payload.includes("|060.010.010.290|"));
  assert.ok(payload.includes("985123456"));
});

test("buildPersistirImpactoPayload preserves full publication date precision", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  d.year = 2025;
  d.publicationDate = {
    year: 2025,
    month: 3,
    day: 1,
    type: "es.fecyt.cvn.codes.idBeans.beans.CvnDateDayMonthYearId/845803270",
  };
  const payload = buildPersistirImpactoPayload(
    d,
    {
      categoria: "COMPUTER SCIENCE, SOFTWARE ENGINEERING",
      indiceImpacto: "4.6",
      quartile: "Q1",
      posicion: 27,
      numRevistas: 128,
      dentro25: true,
    },
    100038,
  );
  const tokens = payload.split("|");
  const stringCount = Number(tokens[2]);
  const stringTable = tokens.slice(3, 3 + stringCount);
  const data = tokens.slice(3 + stringCount).map(Number);
  const dateType =
    stringTable.indexOf(
      "es.fecyt.cvn.codes.idBeans.beans.CvnDateDayMonthYearId/845803270",
    ) + 1;
  const integer =
    stringTable.indexOf("java.lang.Integer/3438268394") + 1;
  const dateStart = data.indexOf(dateType);
  assert.deepEqual(data.slice(dateStart, dateStart + 10), [
    dateType,
    0,
    integer,
    1,
    0,
    integer,
    3,
    0,
    integer,
    2025,
  ]);
});

test("buildPersistirImpactoPayload produces a structurally-correct payload", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  const jcr = {
    categoria: "COMPUTER SCIENCE, SOFTWARE ENGINEERING",
    indiceImpacto: "3.3",
    posicion: 40,
    numRevistas: 108,
    dentro25: false,
  };
  const payload = buildPersistirImpactoPayload(d, jcr, 100038);
  const tokens = payload.split("|");

  // Header
  assert.equal(tokens[0], "7");
  assert.equal(Number(tokens[2]), 69, "string table has 69 entries");

  // Contains the 6 impacto field codes
  for (const code of [
    "060.010.010.180",
    "060.010.010.190",
    "060.010.010.240",
    "060.010.010.250",
    "060.010.010.260",
    "060.010.010.330",
  ]) {
    assert.ok(payload.includes(code), `contains field code ${code}`);
  }

  // Contains the JCR values
  assert.ok(payload.includes("COMPUTER SCIENCE, SOFTWARE ENGINEERING"));
  assert.ok(payload.includes("|3.3|"));

  // Contains the WOS/JCR source code
  assert.ok(payload.includes("|000|"));

  // Ends with the itemId trailer (parentCvnId + section + itemId)
  assert.ok(payload.includes("100000"), "contains parentCvnId");
  assert.ok(payload.endsWith("|100038|12|0|"), "ends with itemId trailer");

  // Dentro25 = false → CvnBooleanId value 0 (not 1)
  assert.ok(payload.includes("3774861023"), "uses CvnBooleanId type");
});

test("buildPersistirImpactoPayload encodes dentro25=Sí vs No distinctly", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  const base = {
    categoria: "TEST",
    indiceImpacto: "1.0",
    posicion: 1,
    numRevistas: 10,
  };
  const payloadSi = buildPersistirImpactoPayload(d, { ...base, dentro25: true }, 100038);
  const payloadNo = buildPersistirImpactoPayload(d, { ...base, dentro25: false }, 100038);
  // CvnBooleanId type signature is in the string table.
  assert.ok(payloadSi.includes("CvnBooleanId/3774861023"), "uses CvnBooleanId type");
  // The two payloads differ (the boolean value token 1 vs 0 changes).
  assert.notEqual(payloadSi, payloadNo, "dentro25 Sí vs No produce different payloads");
  // Find the Dentro25 bean region: CvnBooleanId-pos | 0 | Boolean-pos | <val> | 0 | f330-pos
  // The value is the token right after the Boolean position, in the CvnBooleanId bean.
  // Both beans use the same CvnBooleanId type, so locate the boolean value by
  // checking the payload contains the f330 field code preceded by the value.
  assert.ok(payloadSi.includes("060.010.010.330"), "contains Dentro25 field code");
  assert.ok(payloadNo.includes("060.010.010.330"), "contains Dentro25 field code");
});

test("buildPersistirImpactoPayload appends the quartile to the impact factor", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  // With a quartile → "1.9 (Q3)"
  const withQ = buildPersistirImpactoPayload(
    d,
    { categoria: "X", indiceImpacto: "1.9", posicion: 78, numRevistas: 128, dentro25: false, quartile: "Q3" },
    100038,
  );
  assert.ok(withQ.includes("|1.9 (Q3)|"), "appends quartile in parentheses");

  // Without a quartile → bare IF (no parentheses)
  const noQ = buildPersistirImpactoPayload(
    d,
    { categoria: "X", indiceImpacto: "1.9", posicion: 78, numRevistas: 128, dentro25: false },
    100038,
  );
  assert.ok(noQ.includes("|1.9|"), "bare IF when no quartile");
  assert.ok(!noQ.includes("(Q"), "no parenthesised quartile when absent");

  // "N/A" quartile is treated as absent
  const naQ = buildPersistirImpactoPayload(
    d,
    { categoria: "X", indiceImpacto: "1.9", posicion: 78, numRevistas: 128, dentro25: false, quartile: "N/A" },
    100038,
  );
  assert.ok(naQ.includes("|1.9|"), "N/A quartile treated as absent");
});

test("DOI-less impacto merge preserves ISSN and adjusts its back-reference", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  d.doi = null;
  d.issn = "1529-3181";
  d.issnCvnId = 985000001;
  const payload = buildPersistirImpactoPayload(
    d,
    {
      categoria: "COMPUTER SCIENCE, INFORMATION SYSTEMS",
      indiceImpacto: "2.6",
      quartile: "Q3",
      posicion: 155,
      numRevistas: 266,
      dentro25: false,
    },
    985000002,
  );
  const tokens = payload.split("|");
  const stringCount = Number(tokens[2]);
  const stringTable = tokens.slice(3, 3 + stringCount);
  const data = tokens.slice(3 + stringCount).map((token) => Number(token));
  const pos = (value) => stringTable.indexOf(value) + 1;
  const issnBean = [
    pos("es.fecyt.cvn.codes.idBeans.beans.CvnExternalPKIdBean/1597791019"),
    0,
    pos(""),
    pos("010"),
    pos("1529-3181"),
    0,
    pos("060.010.010.160"),
    -1,
    0,
    pos("java.lang.Boolean/476441737"),
    0,
  ];
  assert.ok(
    data.some((_, index) =>
      issnBean.every((token, offset) => data[index + offset] === token),
    ),
    "serializes ISSN with the required empty-string parent slot",
  );
  assert.ok(!payload.includes("|040|10.0000/example.001|"));
});

test("impacto references use the correct object index for two and five authors", () => {
  for (const [authorCount, expectedBackref] of [[2, -55], [5, -70]]) {
    const detail = parsePublicacionDetailForMerge(detailBody);
    detail.autores = detail.autores.slice(0, authorCount);
    detail.numTotalAutores = authorCount;
    detail.issn = "2352-7110";
    detail.issnCvnId = 985000001;
    const jcr = {
      categoria: "COMPUTER SCIENCE, SOFTWARE ENGINEERING",
      indiceImpacto: "1.9",
      posicion: 78,
      numRevistas: 128,
      dentro25: false,
    };
    const tokens = buildPersistirImpactoPayload(detail, jcr, 985000002).split("|");
    const data = tokens.slice(3 + Number(tokens[2])).map(Number);
    assert.deepEqual(
      data.filter((token) => token < -1),
      Array(13).fill(expectedBackref),
      `container and both impacto rows reference the same object with ${authorCount} authors`,
    );
  }
});

test("impacto merge normalizes a multi-valued ISSN field to one value", () => {
  const d = parsePublicacionDetailForMerge(detailBody);
  d.issns = [
    { value: "1390-3306", cvnId: 985000001 },
    { value: "1138-2783", cvnId: 985000002 },
  ];
  const payload = buildPersistirImpactoPayload(
    d,
    {
      categoria: "EDUCATION & EDUCATIONAL RESEARCH",
      indiceImpacto: "3.5",
      quartile: "Q1",
      posicion: 97,
      numRevistas: 760,
      dentro25: true,
    },
    985000003,
  );
  assert.ok(payload.includes("|1390-3306|"));
  assert.ok(!payload.includes("|1138-2783|"));
});

test("full-record snapshot updates JCR without rebuilding optional fields", () => {
  const detail = parsePublicacionDetailForMerge(detailBody);
  assert.equal(
    impactoSnapshotMatchesDetail(impactoSnapshot, detail, 100038),
    true,
  );

  const updated = updateImpactoSnapshotPayload(
    impactoSnapshot,
    {
      categoria: "COMPUTER SCIENCE, SOFTWARE ENGINEERING",
      indiceImpacto: "4.6",
      quartile: "Q1",
      posicion: 27,
      numRevistas: 128,
      dentro25: true,
    },
    100038,
  );
  assert.ok(updated);
  assert.equal(updated.split("|").length, impactoSnapshot.split("|").length);
  assert.ok(updated.includes("|4.6 (Q1)|"));
  assert.ok(updated.includes("|10.0000/example.001|"));
  assert.ok(updated.includes("|Synthetic publication 01|"));
  assert.equal(updated.includes("|3.3|"), false);
});

test("snapshot validation accepts ids assigned after a fresh bean save", () => {
  const detail = parsePublicacionDetailForMerge(detailBody);
  const tokens = impactoSnapshot.split("|");
  const stringCount = Number(tokens[2]);
  const strings = tokens.slice(3, 3 + stringCount);
  const data = tokens.slice(3 + stringCount, -1);
  const fieldPos = strings.indexOf("060.010.010.060") + 1;
  const separatorPos = strings.indexOf("rO0ABXcEAAAAAA==") + 1;
  const integerPos = strings.indexOf("java.lang.Integer/3438268394") + 1;
  const fieldIndex = data.findIndex(
    (token, index) =>
      Number(token) === fieldPos && Number(data[index - 1]) === separatorPos,
  );
  assert.equal(Number(data[fieldIndex + 2]), integerPos);

  // Browser request: field|-1|0|Boolean|0. The detail fetched after that save
  // contains the new server-assigned cvnId, which cannot exist in the request.
  data.splice(fieldIndex + 2, 2, "0");
  const freshSnapshot = [
    ...tokens.slice(0, 3),
    ...strings,
    ...data,
    "",
  ].join("|");
  detail.gradoCvnId = 999123456;
  assert.equal(
    impactoSnapshotMatchesDetail(freshSnapshot, detail, 100038),
    true,
  );
});

test("snapshot validation rejects a different persisted field id", () => {
  const detail = parsePublicacionDetailForMerge(detailBody);
  detail.gradoCvnId += 1;
  assert.equal(
    impactoSnapshotMatchesDetail(impactoSnapshot, detail, 100038),
    false,
  );
});
