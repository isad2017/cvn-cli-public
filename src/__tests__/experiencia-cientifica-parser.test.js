import test from "node:test";
import assert from "node:assert/strict";
import { parseExperienciaCientificaResponse } from "../gwt-rpc.js";

function buildResponse({ fieldOrder, rows, backrefFields = [] }) {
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
  for (const [rowIndex, row] of rows.entries()) {
    reversed.push(40_000 + rowIndex, 1, fieldOrder.length);
    for (const [fieldIndex, [code, key]] of fieldOrder.entries()) {
      if (rowIndex) reversed.push(-20 - fieldIndex);
      else reversed.push(2, ref(code));
      if (rowIndex && backrefFields.includes(key)) {
        reversed.push(-100 - fieldIndex);
      } else {
        reversed.push(2, ref(row[key]));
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

test("parses competitive projects and repeated entity backrefs", () => {
  const section = "050.020.010.000";
  const fieldOrder = [
    ["050.020.010.010", "nombreProyecto"],
    ["050.020.010.100", "entidadRealizacion"],
    ["050.020.010.270", "fechaInicio"],
  ];
  const rows = [
    {
      nombreProyecto: "Proyecto uno",
      entidadRealizacion: "Universidad de ejemplo",
      fechaInicio: "01/03/2022",
    },
    {
      nombreProyecto: "Proyecto dos",
      entidadRealizacion: "Universidad de ejemplo",
      fechaInicio: "02/01/2025",
    },
  ];
  const result = parseExperienciaCientificaResponse(
    buildResponse({ fieldOrder, rows, backrefFields: ["entidadRealizacion"] }),
    section,
  );
  assert.equal(result.length, 2);
  assert.equal(result[1].nombreProyecto, "Proyecto dos");
  assert.equal(result[1].entidadRealizacion, "Universidad de ejemplo");
  assert.equal(result[1].fechaInicio, "02/01/2025");
});

test("parses non-competitive project fields by CVN code", () => {
  const section = "050.020.020.000";
  const fieldOrder = [
    ["050.020.020.180", "fechaInicio"],
    ["050.020.020.010", "nombreProyecto"],
    ["050.020.020.120", "entidadesFinanciadoras"],
  ];
  const rows = [
    {
      nombreProyecto: "Convenio uno",
      entidadesFinanciadoras: "Entidad de ejemplo",
      fechaInicio: "03/2024",
    },
  ];
  assert.deepEqual(
    parseExperienciaCientificaResponse(
      buildResponse({ fieldOrder, rows }),
      section,
    )[0],
    { ...rows[0], itemId: 40_000 },
  );
});

test("rejects invalid and unsupported scientific-experience responses", () => {
  assert.deepEqual(
    parseExperienciaCientificaResponse("//EX[error]", "050.020.010.000"),
    [],
  );
  assert.deepEqual(
    parseExperienciaCientificaResponse("//OK[]", "999.999.999.999"),
    [],
  );
});
