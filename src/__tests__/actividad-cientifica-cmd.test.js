import test from "node:test";
import assert from "node:assert/strict";
import { buildActividadCientificaJson } from "../actividad-cientifica-cmd.js";

test("buildActividadCientificaJson preserves every aggregate section", () => {
  const results = [
    { section: "Publicaciones", records: [{ titulo: "Artículo" }], count: 1 },
    { section: "Indicadores generales", records: "Texto", count: 1 },
    { section: "Índice H", records: [{ valor: "12" }], count: 1 },
  ];

  assert.deepEqual(buildActividadCientificaJson(results), {
    Publicaciones: [{ titulo: "Artículo" }],
    "Indicadores generales": "Texto",
    "Índice H": [{ valor: "12" }],
  });
});
