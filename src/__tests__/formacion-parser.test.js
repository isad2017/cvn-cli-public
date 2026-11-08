import test from "node:test";
import assert from "node:assert/strict";
import { parseFormacionResponse } from "../gwt-rpc.js";

function buildResponse({ fieldOrder, rows, repeatedValues = false }) {
  const stringTable = [
    "java.util.HashMap/1797211028",
    "java.lang.String/2004016611",
  ];
  const ref = (value) => {
    let index = stringTable.indexOf(value);
    if (index < 0) {
      stringTable.push(value);
      index = stringTable.length - 1;
    }
    return index + 1;
  };
  const reversed = [];
  const seenValues = new Map();

  for (const [rowIndex, row] of rows.entries()) {
    reversed.push(20_000 + rowIndex, 1, fieldOrder.length);
    for (const [fieldIndex, [code, key]] of fieldOrder.entries()) {
      if (rowIndex) reversed.push(-20 - fieldIndex);
      else reversed.push(2, ref(code));

      const value = row[key];
      if (repeatedValues && seenValues.has(value)) {
        reversed.push(seenValues.get(value));
      } else {
        reversed.push(2, ref(value));
        if (repeatedValues) seenValues.set(value, -100 - seenValues.size);
      }
    }
  }

  return `//OK${JSON.stringify([
    ...reversed.reverse(),
    stringTable,
    0,
    7,
  ])}`;
}

test("parseFormacionResponse parses degrees by field code", () => {
  const section = "020.010.010.000";
  const body = buildResponse({
    fieldOrder: [
      ["020.010.010.090", "entidadTitulacion"],
      ["020.010.010.030", "nombreTitulo"],
      ["020.010.010.130", "fechaTitulacion"],
    ],
    rows: [
      {
        nombreTitulo: "Grado de ejemplo",
        entidadTitulacion: "Universidad de ejemplo",
        fechaTitulacion: "2020",
      },
    ],
  });

  assert.deepEqual(parseFormacionResponse(body, section), [
    {
      nombreTitulo: "Grado de ejemplo",
      entidadTitulacion: "Universidad de ejemplo",
      fechaTitulacion: "2020",
      itemId: 20_000,
    },
  ]);
});

test("parseFormacionResponse resolves repeated language-level backrefs", () => {
  const section = "020.060.000.000";
  const levels = {
    comprensionAuditiva: "C1",
    comprensionLectura: "C1",
    interaccionOral: "C1",
    expresionOral: "C1",
    expresionEscrita: "C1",
  };
  const body = buildResponse({
    fieldOrder: [
      ["020.060.000.010", "idioma"],
      ["020.060.000.120", "comprensionAuditiva"],
      ["020.060.000.150", "expresionOral"],
      ["020.060.000.160", "expresionEscrita"],
      ["020.060.000.130", "comprensionLectura"],
      ["020.060.000.140", "interaccionOral"],
    ],
    rows: [{ idioma: "Inglés", ...levels }],
    repeatedValues: true,
  });

  assert.deepEqual(parseFormacionResponse(body, section)[0], {
    idioma: "Inglés",
    ...levels,
    itemId: 20_000,
  });
});

test("parseFormacionResponse rejects invalid or unsupported responses", () => {
  assert.deepEqual(parseFormacionResponse("", "020.060.000.000"), []);
  assert.deepEqual(parseFormacionResponse("//EX[error]", "020.060.000.000"), []);
  assert.deepEqual(parseFormacionResponse("//OK[]", "999.999.999.999"), []);
});
