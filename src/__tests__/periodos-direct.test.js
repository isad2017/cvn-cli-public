import { readFileSync } from "fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPeriodosFile } from "../periodos-add.js";
import { buildPersistirPeriodoPayload } from "../rpc-client.js";

test("buildPersistirPeriodoPayload matches captured Quinquenio with entity", () => {
  const [quinquenio] = loadPeriodosFile(
    "examples/periodos.json",
  );
  const expected = readFileSync(
    "captures/periodos_persistirBeans_1.txt",
    "utf8",
  );

  assert.equal(buildPersistirPeriodoPayload(quinquenio), expected);
});

test("buildPersistirPeriodoPayload matches captured Sexenio CNEAI", () => {
  const rows = loadPeriodosFile(
    "examples/periodos.json",
  );
  const sexenio = rows.at(-1);
  const expected = readFileSync(
    "captures/periodos_persistirBeans_5.txt",
    "utf8",
  );

  assert.equal(buildPersistirPeriodoPayload(sexenio), expected);
});
