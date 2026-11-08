import test from "node:test";
import assert from "node:assert/strict";
import { parseSituacionProfesionalResponse } from "../gwt-rpc.js";

function responseWithRows(
  rows,
  fieldOrder = [
    "entidadEmpleadora",
    "categoriaProfesional",
    "fechaInicio",
  ],
) {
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

  const HASHMAP = 1;
  const STRING = 2;
  const fieldCodes = {
    entidadEmpleadora: "010.020.000.020",
    categoriaProfesional: "010.020.000.170",
    fechaInicio: "010.020.000.180",
  };
  const reversed = [];
  for (const [index, row] of rows.entries()) {
    reversed.push(10_000 + index, HASHMAP, 3);
    for (const [fieldIndex, fieldName] of fieldOrder.entries()) {
      if (index) reversed.push(-16 - fieldIndex * 2);
      else reversed.push(STRING, ref(fieldCodes[fieldName]));
      reversed.push(STRING, ref(row[fieldName]));
    }
  }
  return `//OK${JSON.stringify([
    ...reversed.reverse(),
    stringTable,
    0,
    7,
  ])}`;
}

test("parseSituacionProfesionalResponse extracts professional rows", () => {
  const body = responseWithRows([
    {
      entidadEmpleadora: "Universidad de ejemplo",
      categoriaProfesional: "Profesor/a",
      fechaInicio: "2024",
    },
    {
      entidadEmpleadora: "Empresa anterior",
      categoriaProfesional: "Ingeniero/a",
      fechaInicio: "01/02/2020",
    },
  ]);

  assert.deepEqual(parseSituacionProfesionalResponse(body), [
    {
      entidadEmpleadora: "Universidad de ejemplo",
      categoriaProfesional: "Profesor/a",
      fechaInicio: "2024",
      itemId: 10_000,
    },
    {
      entidadEmpleadora: "Empresa anterior",
      categoriaProfesional: "Ingeniero/a",
      fechaInicio: "01/02/2020",
      itemId: 10_001,
    },
  ]);
});

test("parseSituacionProfesionalResponse returns [] for invalid responses", () => {
  assert.deepEqual(parseSituacionProfesionalResponse(""), []);
  assert.deepEqual(parseSituacionProfesionalResponse("//EX[error]"), []);
  assert.deepEqual(parseSituacionProfesionalResponse("//OK[broken"), []);
});

test("parseSituacionProfesionalResponse follows field codes, not column order", () => {
  const body = responseWithRows(
    [
      {
        entidadEmpleadora: "Empresa",
        categoriaProfesional: "Dirección técnica",
        fechaInicio: "03/12/2001",
      },
    ],
    ["fechaInicio", "categoriaProfesional", "entidadEmpleadora"],
  );

  assert.deepEqual(parseSituacionProfesionalResponse(body)[0], {
    entidadEmpleadora: "Empresa",
    categoriaProfesional: "Dirección técnica",
    fechaInicio: "03/12/2001",
    itemId: 10_000,
  });
});
