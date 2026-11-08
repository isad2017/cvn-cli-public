import test from "node:test";
import assert from "node:assert/strict";
import { parseDocenteResponse } from "../gwt-rpc.js";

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
    reversed.push(30_000 + rowIndex, 1, fieldOrder.length);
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

test("parseDocenteResponse parses thesis directions and entity backrefs", () => {
  const section = "030.040.000.000";
  const body = buildResponse({
    fieldOrder: [
      ["030.040.000.140", "fechaDefensa"],
      ["030.040.000.080", "entidadRealizacion"],
      ["030.040.000.030", "tituloTrabajo"],
    ],
    rows: [
      {
        tituloTrabajo: "Trabajo uno",
        entidadRealizacion: "Facultad de ejemplo",
        fechaDefensa: "01/02/2025",
      },
      {
        tituloTrabajo: "Trabajo dos",
        entidadRealizacion: "Facultad de ejemplo",
        fechaDefensa: "02/02/2025",
      },
    ],
    backrefFields: ["entidadRealizacion"],
  });

  assert.deepEqual(parseDocenteResponse(body, section), [
    {
      tituloTrabajo: "Trabajo uno",
      entidadRealizacion: "Facultad de ejemplo",
      fechaDefensa: "01/02/2025",
      itemId: 30_000,
    },
    {
      tituloTrabajo: "Trabajo dos",
      entidadRealizacion: "Facultad de ejemplo",
      fechaDefensa: "02/02/2025",
      itemId: 30_001,
    },
  ]);
});

test("parseDocenteResponse parses teaching publications by field code", () => {
  const section = "030.070.000.000";
  const body = buildResponse({
    fieldOrder: [
      ["030.070.000.010", "nombreMaterial"],
      ["030.070.000.150", "fechaPublicacion"],
      ["030.070.000.080", "tituloPublicacion"],
    ],
    rows: [
      {
        nombreMaterial: "Material docente",
        tituloPublicacion: "Publicación docente",
        fechaPublicacion: "2024",
      },
    ],
  });
  assert.deepEqual(parseDocenteResponse(body, section)[0], {
    nombreMaterial: "Material docente",
    tituloPublicacion: "Publicación docente",
    fechaPublicacion: "2024",
    itemId: 30_000,
  });
});

test("parseDocenteResponse rejects invalid or unsupported responses", () => {
  assert.deepEqual(parseDocenteResponse("", "030.040.000.000"), []);
  assert.deepEqual(parseDocenteResponse("//EX[error]", "030.040.000.000"), []);
  assert.deepEqual(parseDocenteResponse("//OK[]", "999.999.999.999"), []);
});
