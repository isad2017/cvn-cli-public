import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { loadPublicationFile } from "../publication-file.js";

test("loadPublicationFile loads and normalizes the example template", () => {
  const meta = loadPublicationFile("examples/paper.json");
  assert.equal(meta.titulo, "Synthetic publication example");
  assert.equal(meta.doi, "");
  assert.equal(meta.jcr.indiceImpacto, "2.6");
  assert.deepEqual(meta.issns, ["1529-3181"]);
  assert.equal(meta.autores.length, 2);
  assert.equal(meta.posicionFirma, 2);
});

test("loadPublicationFile rejects an invalid ISSN", () => {
  const dir = mkdtempSync(join(tmpdir(), "cvn-publication-"));
  const file = join(dir, "paper.json");
  writeFileSync(
    file,
    JSON.stringify({
      titulo: "Paper",
      tipoCodigo: "020",
      soporteCodigo: "057",
      nombrePublicacion: "Journal",
      fecha: "01/2026",
      issn: "not-an-issn",
      autores: [{ apellido1: "Ejemplo" }],
    }),
  );
  assert.throws(() => loadPublicationFile(file), /Invalid ISSN/);
});

test("loadPublicationFile requires authors for direct insertion", () => {
  const dir = mkdtempSync(join(tmpdir(), "cvn-publication-"));
  const file = join(dir, "paper.json");
  writeFileSync(
    file,
    JSON.stringify({
      titulo: "Paper",
      tipoCodigo: "020",
      soporteCodigo: "057",
      nombrePublicacion: "Journal",
      fecha: "01/2026",
      autores: [],
    }),
  );
  assert.throws(() => loadPublicationFile(file), /at least one author/);
});
