import { test } from "node:test";
import assert from "node:assert/strict";

import { parseProfileResponse } from "../gwt-rpc.js";

// Synthetic date and numeric sentinel; no personal profile data.
// Minimal response preserving the reverse GWT-RPC serialization of a
// CvnDateDayMonthYearId and the adjacent field that used to be mistaken for it.
const stringTable = [
  "java.lang.Integer/3438268394",                    // ref 1
  "es.fecyt.cvn.codes.idBeans.beans.CvnDateDayMonthYearId/845803270", // ref 2
  "000.010.000.050",                                 // ref 3
  "000000000",                                       // ref 4
  "000.010.000.240",                                 // ref 5
];

const body =
  "//OK" +
  JSON.stringify([
    3, 3, 2000, 1, 3, 1, 1, 3, 1, 1, 3, 2,
    stringTable,
    0,
    7,
  ]);

test("parseProfileResponse decodes CvnDateDayMonthYearId structurally", () => {
  const profile = parseProfileResponse(body);
  assert.equal(profile.fechaNacimiento, "01/01/2000");
  assert.ok(!("_fechaNacimientoRaw" in profile));
});

test("parseProfileResponse does not use the following field as the date", () => {
  const profile = parseProfileResponse(body);
  assert.notEqual(profile.fechaNacimiento, "000000000");
});
