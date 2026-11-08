import { test } from "node:test";
import assert from "node:assert/strict";

import { buildPersistirBeansPayloadWithAuthors } from "../rpc-client.js";

test("direct publication payload writes ISSN to field 160, not the DOI field", () => {
  const payload = buildPersistirBeansPayloadWithAuthors(
    {
      titulo: "A DOI-less paper",
      nombrePublicacion: "Example Journal",
      fecha: "01/2026",
      issns: ["1529-3181"],
      autores: [{ nombre: "J.", apellido1: "Ejemplo" }],
    },
    [
      {
        nombre: "J.",
        apellido1: "Ejemplo",
        firma: "Ejemplo, J.",
        posicion: 1,
      },
    ],
  );

  assert.match(payload, /CvnExternalPKIdBean\/1597791019\|010\|1529-3181\|060\.010\.010\.160\|/);
  assert.ok(!payload.includes("040|1529-3181|060.010.010.400"));
});

test("direct publication payload keeps ISSN and DOI in distinct CVN fields", () => {
  const payload = buildPersistirBeansPayloadWithAuthors(
    { titulo: "Paper", fecha: "01/2026", issn: "1529-3181" },
    [{ nombre: "J.", apellido1: "Ejemplo", firma: "Ejemplo, J.", posicion: 1 }],
    [{ tipoCodigo: "040", valor: "10.1000/example" }],
  );

  assert.match(payload, /040\|10\.1000\/example\|060\.010\.010\.400\|/);
  assert.match(payload, /010\|1529-3181\|060\.010\.010\.160\|/);
});

test("direct publication payload uses the source publication month", () => {
  const payload = buildPersistirBeansPayloadWithAuthors(
    { titulo: "Paper", fecha: "13/03/2026" },
    [{ nombre: "J.", apellido1: "Ejemplo", firma: "Ejemplo, J.", posicion: 1 }],
  );
  const tokens = payload.split("|");
  const stringCount = Number(tokens[2]);
  const strings = tokens.slice(3, 3 + stringCount);
  const data = tokens.slice(3 + stringCount).map(Number);
  const dateType = strings.indexOf(
    "es.fecyt.cvn.codes.idBeans.beans.CvnDateMonthYearId/772010615",
  ) + 1;
  const integer = strings.indexOf("java.lang.Integer/3438268394") + 1;
  const start = data.indexOf(dateType);
  assert.deepEqual(data.slice(start, start + 8), [
    dateType, 0, integer, 3, 0, integer, 2026, 0,
  ]);
});

test("direct publication payload stores only one ISSN", () => {
  const payload = buildPersistirBeansPayloadWithAuthors(
    { titulo: "Paper", fecha: "03/2026", issns: ["1138-2783", "1390-3306"] },
    [{ nombre: "J.", apellido1: "Ejemplo", firma: "Ejemplo, J.", posicion: 1 }],
  );
  assert.ok(payload.includes("|1138-2783|"));
  assert.ok(!payload.includes("|1390-3306|"));
});
