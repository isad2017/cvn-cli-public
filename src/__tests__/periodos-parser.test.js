import test from "node:test";
import assert from "node:assert/strict";
import { parsePeriodosResponse } from "../gwt-rpc.js";

function buildResponse(rows) {
  const fields = [
    ["060.030.070.110", "fecha"],
    ["060.030.070.160", "titulo"],
    ["060.030.070.050", "entidad"],
  ];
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
    reversed.push(50_000 + rowIndex, 1, fields.length);
    for (const [fieldIndex, [code, key]] of fields.entries()) {
      if (rowIndex) reversed.push(-20 - fieldIndex);
      else reversed.push(2, ref(code));
      if (rowIndex && key === "entidad") reversed.push(-100 - fieldIndex);
      else reversed.push(2, ref(row[key]));
    }
  }
  return `//OK${JSON.stringify([
    ...reversed.reverse(),
    stringTable,
    0,
    7,
  ])}`;
}

test("parsePeriodosResponse follows current three-column grid codes", () => {
  const body = buildResponse([
    {
      titulo: "Quinquenio",
      entidad: "Universidad de ejemplo",
      fecha: "01/03/2021",
    },
    {
      titulo: "Quinquenio",
      entidad: "Universidad de ejemplo",
      fecha: "01/03/2016",
    },
  ]);

  assert.deepEqual(parsePeriodosResponse(body), [
    {
      titulo: "Quinquenio",
      entidad: "Universidad de ejemplo",
      fecha: "01/03/2021",
      tipoEntidad: "",
      itemId: 50_000,
    },
    {
      titulo: "Quinquenio",
      entidad: "Universidad de ejemplo",
      fecha: "01/03/2016",
      tipoEntidad: "",
      itemId: 50_001,
    },
  ]);
});
