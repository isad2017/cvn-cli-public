import { test } from "node:test";
import assert from "node:assert/strict";
import {
  filterExistingPeriodos,
  isSamePeriodo,
  loadPeriodosFile,
} from "../periodos-add.js";

test("loadPeriodosFile reads the requested quinquenios and sexenio", () => {
  const rows = loadPeriodosFile(
    "examples/periodos.json",
  );

  assert.equal(rows.length, 5);
  assert.deepEqual(
    rows.map((r) => [r.nombreActuacion, r.fechaObtencion, r.calificacion || ""]),
    [
      ["Quinquenio", "01/03/2006", "Aceptado"],
      ["Quinquenio", "01/03/2011", "Aceptado"],
      ["Quinquenio", "01/03/2016", "Aceptado"],
      ["Quinquenio", "01/03/2021", "Aceptado"],
      ["Sexenio CNEAI", "01/03/2022", ""],
    ],
  );
  assert.equal(rows[0].categoriaAsignada, "DEMO-A");
  assert.equal(rows[0].entidadAcreditante, "Universidad de Ejemplo");
  assert.equal(rows[3].categoriaAsignada, "DEMO-B");
  assert.equal(rows[3].entidadAcreditante, "Universidad de Ejemplo");
  assert.equal(rows[4].tipoActividad, "Investigación");
  assert.equal(rows[4].tramoVivo, "Sí");
});

test("loadPeriodosFile rejects unsupported actuaciones", () => {
  assert.throws(
    () => loadPeriodosFile("src/__tests__/fixtures/periodos-invalid.json"),
    /nombreActuacion must be/,
  );
});

test("isSamePeriodo matches existing rows by action and obtained date", () => {
  assert.equal(
    isSamePeriodo(
      { titulo: "Sexenio CNEAI", fecha: "01/03/2022" },
      { nombreActuacion: "Sexenio CNEAI", fechaObtencion: "01/03/2022" },
    ),
    true,
  );
  assert.equal(
    isSamePeriodo(
      { titulo: "Quinquenio", fecha: "01/03/2016" },
      { nombreActuacion: "Quinquenio", fechaObtencion: "01/03/2021" },
    ),
    false,
  );
});

test("filterExistingPeriodos removes already-present rows", () => {
  const rows = loadPeriodosFile(
    "examples/periodos.json",
  );
  const pending = filterExistingPeriodos(rows, [
    { titulo: "Quinquenio", fecha: "01/03/2006" },
    { titulo: "Sexenio CNEAI", fecha: "01/03/2022" },
  ]);

  assert.equal(pending.length, 3);
  assert.deepEqual(
    pending.map((r) => r.fechaObtencion),
    ["01/03/2011", "01/03/2016", "01/03/2021"],
  );
});
