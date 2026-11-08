import { test } from "node:test";
import assert from "node:assert/strict";

import { formatTextoLibre, normalizeTextoLibreData } from "../texto-libre.js";

test("normalizeTextoLibreData keeps html and derives plain text", () => {
  const data = normalizeTextoLibreData({
    resumenLibreCurriculum: "<b>Resumen</b><br>Software &amp; IA",
    otrosMeritosLiderazgo:
      "<b>Liderazgo</b><br>Coordinación universidad-empresa",
  });

  assert.equal(data.resumenLibreCurriculum.html, "<b>Resumen</b><br>Software &amp; IA");
  assert.equal(data.resumenLibreCurriculum.texto, "Resumen\nSoftware & IA");
  assert.equal(
    data.otrosMeritosLiderazgo.texto,
    "Liderazgo\nCoordinación universidad-empresa",
  );
});

test("formatTextoLibre default output strips tags", () => {
  const data = normalizeTextoLibreData({
    resumenLibreCurriculum: "<b>Resumen</b><br>Software &amp; IA",
    otrosMeritosLiderazgo: "",
  });

  const output = formatTextoLibre(data);
  assert.match(output, /Resumen libre del currículum/);
  assert.match(output, /Resumen\nSoftware & IA/);
  assert.doesNotMatch(output, /<b>Resumen<\/b>/);
  assert.match(output, /\(empty — textarea has no content\)/);
});

test("formatTextoLibre raw output preserves rich-text HTML", () => {
  const data = normalizeTextoLibreData({
    resumenLibreCurriculum: "<b>Resumen</b><br>Software &amp; IA",
    otrosMeritosLiderazgo: "<i>Liderazgo</i>",
  });

  const output = formatTextoLibre(data, { raw: true });
  assert.match(output, /<b>Resumen<\/b><br>Software &amp; IA/);
  assert.match(output, /<i>Liderazgo<\/i>/);
});
