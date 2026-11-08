import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { loadCongresoFile } from "../congreso-file.js";
import { parseRpcResponse } from "../gwt-rpc.js";
import { buildPersistirCongresoPayload } from "../rpc-client.js";

test("buildPersistirCongresoPayload matches the sanitized browser fixture", () => {
  const congreso = loadCongresoFile("examples/congreso.json");
  const captured = readFileSync(
    "captures/congreso_persistirBeans_1.txt",
    "utf8",
  );
  assert.equal(buildPersistirCongresoPayload(congreso), captured);
});

test("captured congreso persist response is a successful GWT response", () => {
  const response = readFileSync(
    "captures/congreso_persistirBeans_response_1.txt",
    "utf8",
  );
  const parsed = parseRpcResponse(response);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.stringTable, []);
});
