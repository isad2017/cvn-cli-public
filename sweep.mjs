// sweep.mjs — Sweep all candidate section codes and identify them by decoded label
// Usage: node sweep.mjs
import { GWT } from "./src/config.js";
import { loadCookieCache } from "./src/auth.js";

const cache = loadCookieCache();
const cookie = `CVN_NODE=${cache.cvnNode}; JSESSIONID=${cache.jsessionid}`;

// Generate all plausible section codes under 060 (Actividad científica)
const codes = [];

// Pattern 1: 060.XX.YYY.000 (XX=10-50, YYY=000-100 step 10)
for (let xx = 10; xx <= 50; xx += 10) {
  for (let yyy = 0; yyy <= 100; yyy += 10) {
    codes.push(
      `060.${String(xx).padStart(2, "0")}.${String(yyy).padStart(3, "0")}.000`,
    );
  }
}

// Also try the codes we know exist from browser capture
const knownCodes = [
  "060.010.010.000",
  "060.010.020.000",
  "060.010.030.000",
  "060.010.040.000",
  "060.010.050.000",
  "060.010.000.000",
  "060.020.010.000",
  "060.020.020.000",
  "060.020.030.000",
  "060.020.040.000",
  "060.020.050.000",
  "060.020.060.000",
  "060.030.010.000",
  "060.030.020.000",
  "060.030.030.000",
  "060.030.040.000",
  "060.030.050.000",
  "060.030.060.000",
  "060.030.070.000",
  "060.030.090.000",
  "060.030.100.000",
];

// Use known codes first, then sweep
const allCodes = [...new Set([...knownCodes, ...codes])];

const CONGRESOS_KEYWORDS = [
  "congreso",
  "Congreso",
  "Trabajos presentados",
  "ponencia",
  "comunicación",
];

console.log(`Sweeping ${allCodes.length} codes...\n`);
console.log(
  "CODE                                | LABEL                                      | HAS_DATA | STATUS",
);
console.log(
  "------------------------------------+--------------------------------------------+----------+--------",
);

for (const section of allCodes) {
  const payload = `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.DataGridControlService}|${GWT.SERVICES.DataGridControlService}|beansPorPagina|es.fecyt.cvn.editor.presentacion.DataGridControl.shared.CVNParam/3798038080|${section}|spa|java.lang.Integer/3438268394|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;

  let resp;
  try {
    resp = await fetch(`${GWT.MODULE_BASE}DataGridControlService.rpc`, {
      method: "POST",
      headers: {
        "Content-Type": GWT.CONTENT_TYPE,
        "X-GWT-Module-Base": GWT.MODULE_BASE,
        "X-GWT-Permutation": GWT.PERMUTATION,
        Cookie: cookie,
        Referer: "https://editor.cvn.fecyt.es/editor/cvn.html?locale=spa",
      },
      body: payload,
    });
  } catch (e) {
    console.log(`${section.padEnd(38)} | ERROR: ${e.message}`);
    continue;
  }

  const body = await resp.text();

  if (!resp.ok) {
    console.log(`${section} | (error ${resp.status})`.padEnd(100));
    continue;
  }

  if (!body.startsWith("//OK")) {
    console.log(`${section} | (not //OK)`.padEnd(100));
    continue;
  }

  let arr;
  try {
    arr = JSON.parse(body.slice(4));
  } catch {
    console.log(`${section} | (parse error)`.padEnd(100));
    continue;
  }

  const stringTable = arr.at(-3);

  // Check for java.util.HashMap in string table — the "has data" signal
  const hasData = stringTable.some(
    (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
  );

  // The root label is always the SECOND-TO-LAST entry in the string table.
  // The LAST entry is always the section code (e.g. "060.010.040.000").
  // Do NOT scan for it — just read it directly.
  const rootLabel =
    typeof stringTable[stringTable.length - 2] === "string"
      ? stringTable[stringTable.length - 2].slice(0, 75)
      : "";

  const dataStr = hasData ? "DATA" : "empty";
  const isCongresos = CONGRESOS_KEYWORDS.some((k) =>
    rootLabel.toLowerCase().includes(k.toLowerCase()),
  );
  const marker = isCongresos ? " ← CONGRESOS!" : "";

  console.log(
    `${section} | ${rootLabel.padEnd(42)} | ${dataStr.padEnd(8)} | ${resp.status}${marker}`,
  );

  if (isCongresos) {
    // Save the response for analysis
    const { writeFileSync } = await import("fs");
    writeFileSync(
      `/tmp/sweep_congresos_${section.replace(/\./g, "_")}.txt`,
      body,
    );
  }
}

console.log("\nDone.");
