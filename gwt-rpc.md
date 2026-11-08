# GWT-RPC Direct Calls — Developer Guide

How the `--direct` mode works and how to add new features using it.

## Architecture overview

```
┌──────────────┐     ┌──────────────────┐     ┌─────────────────────┐
│  cli.js      │────▶│  rpc-client.js   │────▶│  gwt-rpc.js         │
│  --profile   │     │  getProfile()    │     │  parseProfileResp() │
│  --direct    │     │  checkLogin()    │     │  extractStringTbl() │
└──────────────┘     └──────────────────┘     └─────────────────────┘
                            │                           │
                            │  fetch() + exact          │  String table
                            │  payload template         │  heuristics
                            ▼                           ▼
                     ┌──────────────────┐     ┌─────────────────────┐
                     │  CVN Server      │     │  Structured data    │
                     │  GWT-RPC API     │     │  {nombre, dni, …}   │
                     └──────────────────┘     └─────────────────────┘
```

- **`rpc-client.js`** — sends GWT-RPC payload templates via `fetch()`. One function per CVN feature.
- **`gwt-rpc.js`** — parses `//OK[...]` responses. Extracts the string table and maps field codes to values.
- **`config.js`** — strong-name hashes, service URLs, permutation hash.

## GWT-RPC request format

Requests are pipe-delimited payloads sent as `POST` with `Content-Type: text/x-gwt-rpc; charset=UTF-8`.

```
VERSION|FLAGS|STR_COUNT|MODULE_BASE|STRONG_NAME|SERVICE|METHOD|...strings...|PARAM_COUNT|TYPE_IDX...|VALUES...|
```

| Position    | Example                                          | Description                                                                                  |
| ----------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| VERSION     | `7`                                              | Always 7 (GWT version)                                                                       |
| FLAGS       | `0`                                              | Always 0                                                                                     |
| STR_COUNT   | `4` or `8`                                       | Total strings in string table: 4 built-in + N additional                                     |
| MODULE_BASE | `https://editor.cvn.fecyt.es/editor/gwtappbase/` | GWT app base URL                                                                             |
| STRONG_NAME | `CBE9B3048C5FA9C4C4EB01562FD49499`               | Service strong-name hash (changes per deployment)                                            |
| SERVICE     | `es.fecyt.cvn…LoginService`                      | Fully-qualified Java service interface                                                       |
| METHOD      | `getRol`                                         | Method name                                                                                  |
| _strings…_  | `java.lang.String/2004016611`                    | Additional string table entries (type signatures, param values)                              |
| PARAM_COUNT | `1` or `3`                                       | Actual params + 1 (implicit return-type param always included)                               |
| TYPE_IDX…   | `2\|3\|4`                                        | Type indices into string table. Implicit param uses `2,3,4`. Each explicit param uses `5+N`. |
| VALUES…     | `0`                                              | Serialized values. Implicit param = `0`. Strings are referenced by string table index.       |

### Example: LoginService.getRol (0 params)

```
7|0|4|https://editor.cvn.fecyt.es/editor/gwtappbase/|CBE9B3048C5FA9C4C4EB01562FD49499|es.fecyt.cvn.editor.presentacion.autentificacion.client.LoginService|getRol|1|2|3|4|0|
```

- STR_COUNT=4 (only the 4 built-in strings, no additional)
- PARAM_COUNT=1 (just the implicit return-type param)
- Implicit param: type indices `2,3,4`, value `0`

### Example: EditControlService.getResultadosForIdentifyControl (2 params)

```
7|0|8|https://editor.cvn.fecyt.es/editor/gwtappbase/|D0C552E0CC6DA7B4B5A359EC42C6C364|es.fecyt.cvn.editor.presentacion.EditControl.client.EditControlService|getResultadosForIdentifyControl|java.lang.String/2004016611|java.lang.Boolean/476441737|spa|000.010.000.000|1|2|3|4|3|5|5|6|7|8|6|1|
```

- STR_COUNT=8 (4 built-in + 2 type strings + 2 value strings)
- Additional strings: `java.lang.String/2004016611`, `java.lang.Boolean/476441737`, `spa`, `000.010.000.000`
- PARAM_COUNT=3 (1 implicit + 2 explicit)
- Implicit param: `2,3,4` → value `0`? No — looking at the actual values after type indices: `3` (for implicit), then `5,5` are type indices for param 1 and 2, values `6,7` reference string table entries `"spa"` and `"000.010.000.000"`.

**⚠️ The exact format is empirically determined. Always capture real traffic to build new templates.**

## GWT-RPC response format

### Success: `//OK[...]`

```
//OK[serializedData, ["string1", "string2", ...], version, flags]
```

The response is a JSON array where:

- **Last element**: flags (integer)
- **Second-to-last**: version (integer, always 7)
- **Third-to-last**: string table (JSON array of strings)
- **Everything else**: serialized data tokens (comma-separated integers)

```js
const arr = JSON.parse(body.slice(4)); // Remove "//OK" prefix
const stringTable = arr.at(-3);
const payload = arr.slice(0, -3);
```

### Error: `//EX[...]`

```
//EX[exceptionType, message]
```

### ⚠️ CRITICAL: The serialized token stream must be read in REVERSE order

The GWT client deserializes objects by reading tokens from the **end** of the payload array to the **beginning**. This is the single most important insight for parsing GWT-RPC responses.

```js
const toks = [...payload].reverse();
```

### Token types in serialized data

| Token value       | Meaning                                                    |
| ----------------- | ---------------------------------------------------------- |
| `0`               | null                                                       |
| Positive int `N`  | 1-based reference into string table: `stringTable[N-1]`    |
| Negative int `-K` | Back-reference to previously seen object: `seenArray[K-1]` |

### Type markers

When a positive token references a string table entry that matches the pattern `package.ClassName/1234567890`, it's a **type marker** indicating the start of a new object. Common type markers:

| Token | String table entry              | Type            |
| ----- | ------------------------------- | --------------- |
| `42`  | `java.util.HashMap/1797211028`  | HashMap         |
| `43`  | `java.lang.String/2004016611`   | String          |
| `9`   | `java.lang.Integer/3438268394`  | Integer         |
| `7`   | `java.lang.Boolean/476441737`   | Boolean         |
| `41`  | `...CVNRegistroGrid/1259358803` | CVNRegistroGrid |

**idBeans type signatures** (the CVN `es.fecyt.cvn.codes.idBeans.beans.*` wrappers
used in `persistirBeans` payloads). The `/NNNN` suffix is a type hash and is
required verbatim in the string table:

| Bean type             | Signature suffix | Value carried                        |
| --------------------- | ---------------- | ------------------------------------ |
| `CvnItemIdBean`       | `947993022`      | Bean ID wrapper                      |
| `AutoPersistantHashSet`| `194899502`     | Bean-set wrapper (collection)        |
| `CvnStringId`         | `2799280168`     | A string value                       |
| `CvnDoubleId`         | `1593671761`     | A double/number value                |
| `CvnDateMonthYearId`  | `772010615`      | A MM/YYYY date                       |
| `CvnVolumeIdBean`     | `2561627846`     | Volume (with embedded empty)         |
| `CvnPageIdBean`       | `3166404523`     | Pages (with embedded empty)          |
| `CvnAuthorIdBean`     | `907127844`      | One author                           |
| `CvnFamilyNameIdBean` | `3486228892`     | Author family-name sub-bean          |
| `CvnExternalPKIdBean` | `1597791019`     | An identifier (DOI/ISBN/etc.)        |
| `CvnCodeGroupId`      | `487567415`      | A vocabulary **code** (e.g. agency)  |
| `CvnTitleIdBean`      | `1458010096`     | A title/vocabulary tuple (e.g. JCR category) |
| `CvnBooleanId`        | `3774861023`     | A boolean (0=No, 1=Sí)               |

### String table structure

The string table is a **deduplicated pool** of all unique strings in the response. It contains:

1. **Type signatures** (indices 0-N): Java class names with hash codes
2. **Field descriptors**: labels, help text, field codes (like `060.010.010.140`)
3. **Data values**: the actual publication data (dates, titles, journal names, etc.)

**Important**: Because the string table is deduplicated, you CANNOT parse records by scanning it sequentially. The actual record structure is encoded in the serialized data tokens via HashMap objects and back-references.

### Field code → value mapping

#### Profile data (EditControlService)

For profile data, values are usually **adjacent** to their field codes in the string table. Our parser:

1. Builds a `fieldIdx` map: `{ "000.010.000.020": 20, "000.010.000.140": 22, … }`
2. For each field code, looks at **immediate neighbors** (prev and next)
3. Skips type signatures (contain `/` followed by digits) and other field codes
4. For multi-value fields (apellidos), looks 2 positions back

The exception is `fechaNacimiento` (`000.010.000.050`). It is a serialized
`CvnDateDayMonthYearId`, so its day, month, and year must be read from the RPC
payload tokens. The next string-table value belongs to the following field and
must not be treated as an encoded date.

```js
function isValue(v) {
  return (
    typeof v === "string" &&
    !/\.java\b/.test(v) && // not a type like "Foo.java.Bar"
    !/^[\w.]+\/\d+$/.test(v) && // not "package.Class/12345"
    !/^\d{3}\.\d{3}\.\d{3}\.\d{3}$/.test(v)
  ); // not a field code
}
```

#### DataGrid responses (DataGridControlService)

For DataGrid responses (like publicaciones), the record structure is encoded in **HashMap objects** within the serialized data. Each HashMap represents one record and maps field codes to values.

**HashMap structure** (read in reverse order):

```
[0]: 42         → HashMap type marker
[1]: 5          → size (number of entries, raw integer)
[2-21]:         → entries (key-value pairs)
```

Each entry consists of:

- **Key**: either a direct string table reference or a backref
- **Value**: either a direct string table reference, a backref, or empty (0)

**Field order** for publicaciones (discovered from HashMap 1):

1. `fecha` (date)
2. `nombrePublicacion` (journal/conference name)
3. `fuente` (source, often empty)
4. `tipo` (publication type)
5. `titulo` (title)

> ℹ️ These are the **summary fields only** — the list/grid response does not carry authors, DOI, volumen, etc. For full per-record details, see [Per-record item IDs](#per-record-item-ids-for-detail-fetching) and [Fetching full record details](#fetching-full-record-details-editcontrolservicegetresultadosforeditcontrol) below.

**Backref resolution**: Backrefs reference previously seen objects in the deserialization stream. For publicaciones, the common backrefs are:

- `-25` → `""` (empty fuente)
- `-27` → `"Artículo científico"` (most common tipo)
- `-47` → `"Artículo científico"` (another tipo backref)

These are inferred from context by finding HashMaps that have direct references for these fields.

### Pagination control

The `beansPorPagina` method accepts a page size parameter. The last value in the payload determines how many records to return:

| Last value | Meaning                             |
| ---------- | ----------------------------------- |
| `5`        | Return first 5 records (first page) |
| `10`       | Return first 10 records             |
| `-1`       | Return ALL records (no pagination)  |

**Tip**: Use `-1` to get all records in a single request instead of implementing pagination loops.

### Rich-text controls (EditControlService)

Single rich-text editors are loaded with
`EditControlService.getResultadosForRichTextControl`, not
`DataGridControlService.beansPorPagina`. The request template is:

```text
7|0|9|{MODULE_BASE}|{EditControlStrongName}|{EditControlService}|
getResultadosForRichTextControl|
java.lang.String/2004016611|
java.lang.Integer/3438268394|
java.lang.Boolean/476441737|
spa|{sectionCode}|
1|2|3|4|4|5|5|6|7|8|9|0|7|1|
```

The response contains a `CvnRichTextId` data object. Parse it structurally by
finding the `CvnRichTextId/` type marker and the `rO0ABXcEAAAAAA==` separator in
the string table, then reading the serialized payload in reverse. A data
occurrence looks like:

```text
CvnRichTextId | SEP | contentStringRef | ...
```

Use `parseIndicadoresGeneralesResponse()` for this family of responses; it
returns both `{ texto, html }`. The `html` field preserves tags such as `<b>` and
`<br>`. The `texto` field strips tags and decodes entities via `htmlToText()`.

Rich-text updates use `DataGridControlService.persistirBeans` with a
`CvnItemIdBean` containing one `CvnRichTextId`. The writer first calls
`getResultadosForRichTextControl`, extracts the item, rich-text and session
identifiers from that response, and then builds the save payload. This
read-before-write step is required: those identifiers belong to the current
account and must not be hardcoded. The captured indicadores save request is
covered by a byte-for-byte fixture test.

Verified rich-text section codes:

| Section code      | CLI field / page label                                      |
| ----------------- | ----------------------------------------------------------- |
| `060.010.060.000` | `--indicadores-generales`: Indicadores generales de calidad |
| `070.010.000.000` | `--texto-libre`: Resumen libre del currículum               |
| `070.050.010.000` | `--texto-libre`: Otros méritos de liderazgo                 |

### DataGrid response parsing example

```js
export function parsePublicacionesResponse(body) {
  const arr = JSON.parse(body.slice(4)); // Remove "//OK"
  const stringTable = arr.at(-3);
  const payload = arr.slice(0, -3);
  const toks = [...payload].reverse(); // CRITICAL: read in reverse

  const HASHMAP = 42;
  const STRING_TYPE = 43;
  const BACKREF_MAP = {
    "-25": "",
    "-27": "Artículo científico",
    "-47": "Artículo científico",
  };
  const FIELD_ORDER = [
    "fecha",
    "nombrePublicacion",
    "fuente",
    "tipo",
    "titulo",
  ];

  // Find all HashMap markers
  const hmPositions = [];
  toks.forEach((t, i) => {
    if (t === HASHMAP) hmPositions.push(i);
  });

  const publications = [];
  for (const pos of hmPositions) {
    const size = toks[pos + 1];
    if (size !== 5) continue;

    const pub = {};
    let p = pos + 2;

    for (let e = 0; e < 5; e++) {
      const fieldName = FIELD_ORDER[e];

      // Read key (skip it, we know the order)
      const keyToken = toks[p++];
      if (keyToken === STRING_TYPE) p++;

      // Read value
      const valToken = toks[p];
      let val;
      if (valToken === STRING_TYPE) {
        p++;
        const valRef = toks[p++];
        val = valRef > 0 ? stringTable[valRef - 1] : valRef === 0 ? "" : "";
      } else if (valToken < 0) {
        p++;
        val = BACKREF_MAP[String(valToken)] || "";
      } else if (valToken === 0) {
        p++;
        val = "";
      }

      pub[fieldName] = val;
    }

    // Extract the per-record item ID (integer token before the HashMap marker)
    const maybeId = toks[pos - 1];
    if (typeof maybeId === "number" && maybeId > 1000) {
      pub.itemId = maybeId;
    }

    publications.push(pub);
  }

  return publications;
}
```

### Per-record item IDs (for detail fetching)

The `beansPorPagina` list response carries **summary fields only** (titulo, nombre, tipo, fecha, fuente). Full details (authors, DOI, volumen, etc.) require a **separate per-record RPC** keyed on an **item ID**.

The item ID is encoded in the list response as the **integer token immediately before each HashMap marker** (in the reverse token stream, that's `toks[pos - 1]`, preceded by the Integer type marker at `toks[pos - 2]`):

```js
// Inside the HashMap loop, before pushing the record:
const maybeId = toks[pos - 1];
if (
  typeof maybeId === "number" &&
  Number.isInteger(maybeId) &&
  maybeId > 1000
) {
  pub.itemId = maybeId; // e.g. 100038
}
```

Every record has an `itemId` — it is the key you pass to `getResultadosForEditControl` to fetch the detail.

### Fetching full record details: `EditControlService.getResultadosForEditControl`

This is the **read counterpart** of `persistirBeans` — it returns the full bean set for one record. It fires when you open an existing publication's edit form in the browser.

**Request payload** — near-identical to `getResultadosForIdentifyControl` (profile), but:

- method = `getResultadosForEditControl`
- param 2 type = `java.lang.Integer` (not `Boolean`)
- the **last value is the item ID** (not a boolean flag)

```js
function getPublicacionDetailPayload(
  itemId,
  lang = "spa",
  section = "060.010.010.000",
) {
  return `7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.EditControlService}|${GWT.SERVICES.EditControlService}|getResultadosForEditControl|java.lang.String/2004016611|java.lang.Integer/3438268394|${lang}|${section}|1|2|3|4|3|5|5|6|7|8|6|${itemId}|`;
}
```

### ⚠️ Detail responses are read FORWARD (not reverse)

Unlike `beansPorPagina` list responses (which must be read in **reverse**), the `getResultadosForEditControl` data section is a flat sequence of bean blocks read **forward**.

The response contains **two sections per field code**:

1. A **UI descriptor** section (field code followed by `%` hint strings like `"107%"`, `"Alphanumeric"`, `"Double"`)
2. A **data** section (field code followed by the value marker + actual value)

**Extraction rule (data section):**

A field-code token `P` where `payload[P + 1] === SEP` marks a **data occurrence** (`SEP` = string-table index of `"rO0ABXcEAAAAAA=="`, the base64 empty marker). Skip the UI-descriptor occurrences (`payload[P + 1]` is a `%` string there).

- **Scalar value** = `payload[P + 2]`.
- **Doubles** are serialized inline: if `payload[P + 3]` equals the `java.lang.Double` class index, then `payload[P + 2]` is a **raw number** (e.g. `3`, `5`) — not a string-table reference.
- Otherwise resolve `payload[P + 2]` as a 1-based string-table reference.

```js
const SEP = stringTable.findIndex((s) => s === "rO0ABXcEAAAAAA==") + 1;
const DOUBLE_CLASS =
  stringTable.findIndex((s) => s === "java.lang.Double/858496421") + 1;

function scalar(fieldCode) {
  const ci = stringTable.findIndex((s) => s === fieldCode) + 1;
  const pos = payload.findIndex((t, i) => t === ci && payload[i + 1] === SEP);
  if (pos < 0) return null;
  if (DOUBLE_CLASS > 0 && payload[pos + 3] === DOUBLE_CLASS)
    return payload[pos + 2]; // raw number
  const t = payload[pos + 2];
  return t > 0 ? stringTable[t - 1] : t;
}
```

### Publication field codes (VERIFIED)

> ⚠️ **Correction**: earlier doc drafts mislabeled `060.010.010.140` as "Tipo". In the **detail** response, `140` is the **date/year** (`CvnDateMonthYearId`, an integer). The **tipo code** is `060.010.010.010`. (In the **list** summary response, the HashMap field order is fecha/nombre/fuente/tipo/titulo — a different, deduplicated layout.)

| Field                 | Code              | Bean type             | Detail value                        |
| --------------------- | ----------------- | --------------------- | ----------------------------------- |
| Tipo code             | `060.010.010.010` | `CvnStringId`         | `"020"` (Artículo)                  |
| Título                | `060.010.010.030` | `CvnStringId`         | string                              |
| Tipo de soporte       | `060.010.010.070` | `CvnStringId`         | `"057"`                             |
| Volumen               | `060.010.010.080` | `CvnVolumeIdBean`     | string, then empty                  |
| Páginas               | `060.010.010.090` | `CvnPageIdBean`       | string, then empty                  |
| Editorial             | `060.010.010.100` | `CvnStringId`         | string                              |
| Fecha / Año           | `060.010.010.140` | `CvnDateMonthYearId`  | **integer year**                    |
| ISBN/ISSN             | `060.010.010.160` | `CvnExternalPKIdBean` | value, subtype `"010"`             |
| Nombre publicación    | `060.010.010.210` | `CvnStringId`         | string                              |
| Posición de firma     | `060.010.010.050` | `CvnDoubleId`         | **raw number**                      |
| Nº total de autores   | `060.010.010.380` | `CvnDoubleId`         | **raw number**                      |
| Grado de contribución | `060.010.010.060` | `CvnStringId`         | `"070"`                             |
| DOI / Identificador   | `060.010.010.400` | `CvnExternalPKIdBean` | value at `+2`, tipo `"040"` at `+3` |

Although ISBN/ISSN and DOI use the same bean type, they are distinct fields in
direct writes: ISBN/ISSN uses subtype `010` and field `060.010.010.160`; DOI
uses subtype `040` and field `060.010.010.400`.

### Parsing authors (field `060.010.010.040`, `CvnAuthorIdBean`)

Each author emits **two** `040` tokens in the data section. The "firma" occurrence is identified by:

```
payload[P]   === 040-idx
payload[P+1] === SEP
payload[P+3] === java.lang.Integer class index   ← distinguishes firma from family-name
```

Then:

- `signatureOrder = payload[P + 2]` (raw int — **sort authors by this** to recover citation order)
- `firma = resolve(payload[P + 4])` (e.g. `"Muestra, R."`)

```js
const A40 = stringTable.findIndex((s) => s === "060.010.010.040") + 1;
const INTEGER_CLASS =
  stringTable.findIndex((s) => s === "java.lang.Integer/3438268394") + 1;

const authors = [];
payload.forEach((t, i) => {
  if (t === A40 && payload[i + 1] === SEP && payload[i + 3] === INTEGER_CLASS) {
    authors.push({ order: payload[i + 2], firma: resolve(payload[i + 4]) });
  }
});
authors.sort((a, b) => a.order - b.order);
```

### ⚠️ Detail responses also carry per-bean `cvnId`s (needed for merge mode)

The detail response contains everything required to **rebuild** a record for an
edit/merge `persistirBeans` (not just display values). Two extra pieces are
embedded in the data section and were not obvious from the value-extraction
rules above:

**1. Per-bean `cvnId`** — a large server-assigned integer (~9 digits, e.g.
`100052`). It sits **3 tokens BEFORE** each field code's data occurrence:

```
payload[i-3] = cvnId
payload[i-2] = java.lang.Integer class index
payload[i-1] = -2
payload[i]   = <fieldCode>            ← the data occurrence (fieldCode, SEP)
payload[i+1] = SEP
payload[i+2] = <value>
```

So a merge builder extracts `{ cvnId, value }` per field by reading back from the
data occurrence:

```js
function fieldInfo(fieldCode) {
  const ci = idx1(fieldCode);
  for (let i = 0; i < payload.length; i++) {
    if (payload[i] !== ci || payload[i + 1] !== SEP) continue;
    const cvnIdToken = payload[i - 3];
    const cvnId = Number.isInteger(cvnIdToken) && cvnIdToken > 1000 ? cvnIdToken : null;
    return { cvnId, value: resolve(payload[i + 2]), idx: i };
  }
  return null;
}
```

**2. `parentCvnId`** — a small integer (e.g. `100000`) that appears immediately
**AFTER** the section code + SEP in the data section:

```
<sectionCode> | SEP | <parentCvnId> | java.lang.Integer | -6
```

Find it by scanning for the section code (`060.010.010.000`) followed by SEP,
then reading the integer two tokens ahead.

> ℹ️ In the **detail** response, the author/firma parsing yields authors in the
> traversal order the server emits — **not** a clean citation order. A merge
> builder re-saves whatever order it sends (the server does not validate order),
> so assigning sequential order values is safe. See `parsePublicacionDetailForMerge`
> in `gwt-rpc.js` for the complete merge-ready extraction.

### Performance note (N+1 detail fetches)

Detail fetches are **one RPC per record** (N calls for N publications). The detail calls are independent, so they can be parallelized with a bounded-concurrency pool (see `enrichPublicacionesWithDetail` in `rpc-client.js`, default 4). Gate the detail fetch behind a flag (e.g. `--detail`) so the default list command stays fast (1 RPC).

## How to capture a new RPC call

Use Playwright to intercept network traffic while navigating the CVN editor:

```js
import { chromium } from "playwright";
import { writeFileSync } from "fs";
import { loadCookieCache } from "./src/auth.js";
import {
  SESSION_COOKIE_NAME,
  JSESSION_COOKIE_NAME,
  CVN_EDITOR_URL,
} from "./src/config.js";

const cache = loadCookieCache();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
await context.addCookies([
  {
    name: SESSION_COOKIE_NAME,
    value: cache.cvnNode,
    domain: "editor.cvn.fecyt.es",
    path: "/",
    secure: true,
  },
  {
    name: JSESSION_COOKIE_NAME,
    value: cache.jsessionid,
    domain: "editor.cvn.fecyt.es",
    path: "/editor/",
    secure: true,
    httpOnly: true,
  },
]);

const page = await context.newPage();

// Intercept ALL RPC requests
page.on("request", (req) => {
  if (!req.url().includes(".rpc")) return;
  const pd = req.postData() || "";
  const url = req.url();
  const service = url.split("/").pop().replace(".rpc", "");
  writeFileSync(`/tmp/rpc_capture_${service}_req.txt`, pd);
});

// Intercept ALL RPC responses
page.on("response", async (resp) => {
  if (!resp.url().includes(".rpc")) return;
  const body = await resp.text();
  const service = resp.url().split("/").pop().replace(".rpc", "");
  writeFileSync(`/tmp/rpc_capture_${service}_resp.txt`, body);
  console.log(`Captured ${service}: ${body.length} bytes`);
});

// Navigate to the section you want to capture
await page.goto(`${CVN_EDITOR_URL}#SITUACION_PROFESIONAL`);
await page.waitForTimeout(5000);

await browser.close();
```

The captured files in `/tmp/` contain the exact pipe-delimited payloads and `//OK[...]` responses.

### Identifying which call does what

Look at the captured request payloads — the method name is the 7th pipe-delimited field:

```
…|EditControlService|getResultadosForIdentifyControl|…
                         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ method name
```

Or grep the captured files:

```bash
grep -l "getResultadosForIdentifyControl" /tmp/rpc_capture_*_req.txt
```

## How to add a new feature

### Step 1: Capture the RPC call

Run the Playwright capture script above, navigating to the CVN section you want to implement.

### Step 2: Build a payload template

Copy the captured request payload into `rpc-client.js` as a template function:

```js
// In rpc-client.js
function getPublicacionesPayload(lang = "spa", section = "000.060.000.000") {
  return `7|0|N|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.EditControlService}|${GWT.SERVICES.EditControlService}|nombreDelMetodo|java.lang.String/2004016611|java.lang.String/2004016611|${lang}|${section}|1|2|3|4|…rest of captured payload…|`;
}
```

Replace `N` with the captured STR_COUNT value. Replace dynamic values (`spa`, section code) with template variables.

### Step 3: Parse the response

Analyze the captured response string table to understand which values correspond to which fields. Add a parser function in `gwt-rpc.js` or handle it in `rpc-client.js`.

```js
// In gwt-rpc.js — add a new parser
export function parsePublicacionesResponse(body) {
  const { ok, stringTable } = parseRpcResponse(body);
  if (!ok) return null;

  // Build field code → index lookup (same pattern as parseProfileResponse)
  const fieldIdx = {};
  for (let i = 0; i < stringTable.length; i++) {
    const s = stringTable[i];
    if (typeof s === "string" && /^\d{3}\.\d{3}\.\d{3}\.\d{3}$/.test(s)) {
      fieldIdx[s] = i;
    }
  }

  // Find values adjacent to known field codes
  // … specific to the publicaciones section …
}
```

### Step 4: Add the public API function

```js
// In rpc-client.js
export async function getPublicaciones({ cvnNode, jsessionid }) {
  const cookie = cookieHeader({ cvnNode, jsessionid });

  const { loggedIn } = await checkLogin({ cvnNode, jsessionid });
  if (!loggedIn) return null;

  const { ok, status, body } = await gwtFetch(
    "EditControlService.rpc",
    cookie,
    getPublicacionesPayload(),
  );

  if (!ok) {
    if (status === 403) {
      /* session expired */
    }
    return null;
  }

  return parsePublicacionesResponse(body);
}
```

### Step 5: Wire into CLI

Add the command to `cli.js`:

```js
.option("--publicaciones", "Show scientific publications")
.action(async (options) => {
  if (options.publicaciones) {
    await runPublicaciones({ direct: options.direct, json: options.json });
  }
  …
});
```

Create a `src/publicaciones.js` similar to `src/profile.js` that calls `getPublicaciones()` in direct mode or uses Playwright otherwise.

## Known services & strong-name hashes

| Service                  | Strong Name                        | Purpose                                                                                                   |
| ------------------------ | ---------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `LoginService`           | `CBE9B3048C5FA9C4C4EB01562FD49499` | `getRol()` — session validation                                                                           |
| `EditControlService`     | `D0C552E0CC6DA7B4B5A359EC42C6C364` | `getResultadosForIdentifyControl()` — profile data, `getFieldDescriptorsForCapitulado()` — field metadata |
| `MenuControlService`     | `7D6B9761433978940A36CF208320A160` | `contarElementosCapitulado()` — section navigation                                                        |
| `DataGridControlService` | `A83BA58D7E432EA393954A6E3BC84CA1` | `beansPorPagina()` — table data with pagination                                                           |
| `BeansControlsService`   | `21EECF9C531C71A8B2E6BE302D31E865` | Reference table lookups (sex codes, country codes, etc.)                                                  |
| `AuthService`            | `B4FAB509F3A5E5B7245B5E100B98623B` | `obtenerNombreApellidos()` — user display name                                                            |

### Strong-name hashes

These hashes are generated by GWT at compile time and **change on every deployment**. They are embedded in `gwtappbase.nocache.js`. If the CVN editor is redeployed, all hashes will change and direct RPC calls will break until the new hashes are captured.

**Auto-detection (future)**: fetch `https://editor.cvn.fecyt.es/editor/gwtappbase/gwtappbase.nocache.js` and extract the permutation hash from the `$strongName` variable.

## Request headers

All GWT-RPC requests require these headers:

```js
{
  "Content-Type": "text/x-gwt-rpc; charset=UTF-8",
  "X-GWT-Module-Base": "https://editor.cvn.fecyt.es/editor/gwtappbase/",
  "X-GWT-Permutation": "51944CA4CC9DFBB76FE6AF3C497256EE",
  "Cookie": "CVN_NODE=xxx; JSESSIONID=yyy",
  "Referer": "https://editor.cvn.fecyt.es/editor/cvn.html?locale=spa",
}
```

- **`X-GWT-Module-Base`** — tells GWT which module this RPC belongs to
- **`X-GWT-Permutation`** — identifies the browser permutation (compiled JS variant)
- **`Cookie`** — both `CVN_NODE` (load balancer) and `JSESSIONID` (session auth) required
- **`Referer`** — some CVN endpoints check this for CSRF protection

## Error handling

| HTTP Status     | Cause                                               | Fix                                    |
| --------------- | --------------------------------------------------- | -------------------------------------- |
| 200 + `//EX[…]` | GWT-level error (bad params, internal server error) | Check payload format, captured hashes  |
| 403             | Session expired or invalid cookies                  | Run `cvn-cli --auth`, check JSESSIONID |
| 500             | Server error (likely GWT deserialization failure)   | Payload format mismatch — re-capture   |

## Section codes

CVN sections are identified by numeric codes like `000.010.000.000`:

### Personal data (module 000)

| Code              | Section                            |
| ----------------- | ---------------------------------- |
| `000.010.000.000` | Identificación personal            |
| `000.020.000.000` | Situación profesional              |
| `000.030.000.000` | Formación académica recibida       |
| `000.040.000.000` | Actividad docente                  |
| `000.050.000.000` | Experiencia profesional            |
| `000.060.000.000` | Actividad científica y tecnológica |

The professional-situation page is composed of three controls:

| Code              | Control                                      |
| ----------------- | -------------------------------------------- |
| `010.040.000.000` | Resumen de la actividad profesional          |
| `010.010.000.000` | Situación profesional actual                |
| `010.020.000.000` | Cargos y actividades desempeñados antes     |

Selected education controls supported by `--formacion --direct`:

| Code              | Control                                      |
| ----------------- | -------------------------------------------- |
| `020.010.010.000` | Estudios de 1º y 2º ciclo                |
| `020.010.020.000` | Doctorados                                   |
| `020.060.000.000` | Conocimiento de idiomas                      |
| `020.050.000.000` | Cursos y seminarios de mejora docente        |

Selected teaching controls supported by `--docente --direct`:

| Code              | Control                                      |
| ----------------- | -------------------------------------------- |
| `030.120.000.000` | Pluralidad y complejidad docente             |
| `030.040.000.000` | Dirección de tesis y trabajos finales        |
| `030.060.000.000` | Cursos y seminarios impartidos               |
| `030.070.000.000` | Material y publicaciones docentes            |
| `030.080.000.000` | Proyectos de innovación docente              |
| `030.100.010.000` | Otros méritos de docencia                    |

Populated scientific-experience controls supported by `--experiencia-cientifica --direct`:

| Code              | Control                                      |
| ----------------- | -------------------------------------------- |
| `050.020.010.000` | Proyectos I+D+i competitivos                 |
| `050.020.020.000` | Proyectos I+D+i no competitivos              |
| `050.040.000.000` | Transferencia e intercambio de conocimiento  |

### Scientific activity (module 060) — DataGrid sections

| Code              | Section                                                        | Status | Records |
| ----------------- | -------------------------------------------------------------- | ------ | ------- |
| `060.010.010.000` | Publicaciones, documentos científicos y técnicos               | ✅     | 33      |
| `060.010.020.000` | Trabajos presentados en congresos nacionales o internacionales | ✅     | 25      |
| `060.010.030.000` | Trabajos presentados en jornadas, seminarios, talleres         | ⚠️     | empty   |
| `060.010.040.000` | Actividades de divulgación                                     | ✅     | 7       |
| `060.020.010.000` | Comités científicos, técnicos y/o asesores                     | ✅     | 0       |

> **⚠️** = returns field descriptors but no data rows. May need session priming or different RPC method.

## Current direct RPC coverage

| Feature               | Status | RPC Method                                                          |
| --------------------- | ------ | ------------------------------------------------------------------- |
| Login check           | ✅     | `LoginService.getRol()`                                             |
| Profile data          | ✅     | `EditControlService.getResultadosForIdentifyControl()`              |
| Publicaciones         | ✅     | `DataGridControlService.beansPorPagina()` with page size `-1`       |
| Congresos             | ✅     | `DataGridControlService.beansPorPagina()` with page size `-1`       |
| Divulgación           | ✅     | `DataGridControlService.beansPorPagina()` with page size `-1`       |
| Comités               | ✅     | `DataGridControlService.beansPorPagina()` (0 records, parser ready) |
| Situación profesional | ✅     | Rich text + `DataGridControlService.beansPorPagina()`               |
| Formación seleccionada    | ✅     | `DataGridControlService.beansPorPagina()` with page size `-1`       |
| Actividad docente seleccionada | ✅     | Rich text + `DataGridControlService.beansPorPagina()`               |
| Experiencia científica con datos | ✅     | Rich text + `DataGridControlService.beansPorPagina()`                |
| Actividad científica agregada | ✅     | Nine supported readers via `--actividad-cientifica --direct`          |
| All sections          | ❌     | TBD                                                                 |

## Key insights & troubleshooting

### The string table is DEDUPLICATED

**Common mistake**: Trying to parse records by scanning the string table sequentially.

The string table is a pool of unique strings. Multiple records can reference the same string (e.g., "Artículo científico" appears once but is used by ~25 publications). The actual record structure is encoded in the serialized data via HashMap objects and back-references.

### Always read the token stream in REVERSE

**Common mistake**: Reading tokens from left to right.

GWT clients deserialize objects by reading from the END of the payload array to the BEGINNING. If your parser produces garbage or only finds 1 record, you're probably reading in the wrong direction.

```js
const toks = [...payload].reverse(); // ← CRITICAL
```

### Use page size `-1` to get all records

**Common mistake**: Implementing pagination loops or using default page sizes.

The `beansPorPagina` method accepts `-1` as the page size parameter, which tells the server to return ALL records in a single response. This is much simpler and faster than implementing pagination.

```js
// Last value in payload: -1 = all records
return `7|0|8|...|beansPorPagina|...|1|2|3|4|1|5|5|1|6|0|0|7|8|1|0|8|-1|`;
```

### Backrefs need context to resolve

**Common mistake**: Trying to resolve backrefs without understanding the deserialization order.

Backrefs (negative numbers) reference objects that were "seen" earlier in the deserialization stream. To resolve them, you need to either:

1. Build the full `seen` array by simulating the complete deserialization (complex)
2. Infer the mapping from context by finding records with direct references (simpler)

For publicaciones, the common backrefs were inferred by comparing HashMap 1 (which has all direct references) with HashMap 2+ (which use backrefs for common values).

### Type tokens are NOT fixed across sections

**Common mistake**: Hardcoding `HASHMAP=42` and `STRING_TYPE=43`.

These token values are 1-based indices into the string table. Since each section has different field descriptors, the string table layout shifts and the type tokens end up at different positions:

| Section                           | HashMap token | String token | Fields |
| --------------------------------- | ------------- | ------------ | ------ |
| Publicaciones (`060.010.010.000`) | 42            | 43           | 5      |
| Congresos (`060.010.020.000`)     | 45            | 46           | 4      |
| Divulgación (`060.010.040.000`)   | 44            | 45           | 4      |

**Always find type tokens dynamically:**

```js
const hashMapIdx = stringTable.findIndex(
  (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
);
const HASHMAP = hashMapIdx + 1; // 1-based

const stringIdx = stringTable.findIndex(
  (s) => typeof s === "string" && s.startsWith("java.lang.String/"),
);
const STRING_TYPE = stringIdx + 1;
```

### "Has data" check

A `beansPorPagina` response that contains actual records will have `java.util.HashMap/...` in its string table. A descriptor-only response won't. This is the quickest way to tell data from no-data without decoding the token stream:

```js
const hasData = stringTable.some(
  (s) => typeof s === "string" && s.startsWith("java.util.HashMap/"),
);
```

### Discovering new section codes

Don't guess section codes — sweep them systematically. The script `sweep.mjs` in the project root tries all plausible codes and reports each section's decoded label + whether it has data. Run it when adding a new section:

```bash
cd /opt/cvn-cli && node sweep.mjs
```

**How the sweep works:** For each candidate section code, it calls `DataGridControlService.beansPorPagina` with page size `-1`, then:

1. Checks for `java.util.HashMap/` in the string table → "has data"
2. Reads `stringTable[stringTable.length - 2]` → the **human-readable section label** (the last entry is always the section code itself)

**⚠️ Root label position:** In all DataGrid responses, the string table ends with:

```
[..., "Sección legible por humanos", "060.XXX.YYY.ZZZ"]
```

The second-to-last entry is the section title. The last entry is the section code. Always read `st[st.length - 2]` for the label.

**Known working sweep strategy:** The script sweeps pattern `060.XX.YYY.000` for XX in 10..50, YYY in 000..100 step 10. This pattern matches all known DataGrid sections (publicaciones, congresos, divulgacion, etc.).

---

## DataGrid sections registry

Complete reference of known DataGrid sections, their field codes, and parser details. Use this when implementing `--direct` for a new section.

### Publicaciones (`060.010.010.000`)

- **Records**: 33
- **Fields per record**: 5
- **Field order** (reverse token stream): fecha, nombrePublicacion, fuente, tipo, titulo
- **Backrefs**: `-25→""`, `-27→"Artículo científico"`, `-47→"Artículo científico"`

| Field code        | Field name        |
| ----------------- | ----------------- |
| `060.010.010.140` | fecha             |
| `060.010.010.210` | nombrePublicacion |
| `060.010.010.550` | fuente            |
| `060.010.010.010` | tipo              |
| `060.010.010.030` | titulo            |

### Congresos (`060.010.020.000`)

- **Records**: 25
- **Fields per record**: 4
- **Field order** (reverse token stream): nombreCongreso, entidadOrganizadora, titulo, fecha
- **Backrefs**: none (all direct string table references)

| Field code        | Field name          |
| ----------------- | ------------------- |
| `060.010.020.100` | nombreCongreso      |
| `060.010.020.110` | entidadOrganizadora |
| `060.010.020.030` | titulo              |
| `060.010.020.190` | fecha               |

### Divulgación (`060.010.040.000`)

- **Records**: 7
- **Fields per record**: 4
- **Field order** (reverse token stream): titulo, entidadOrganizadora, nombreEvento, fecha
- **Backrefs**: none (all direct string table references)

| Field code        | Field name          |
| ----------------- | ------------------- |
| `060.010.040.010` | titulo              |
| `060.010.040.090` | entidadOrganizadora |
| `060.010.040.080` | nombreEvento        |
| `060.010.040.170` | fecha               |

### Comités (`060.020.010.000`)

- **Records**: 0 (no data at time of writing — parser ready for future records)
- **Fields per record**: 4
- **Field order** (reverse token stream): ⚠️ provisional — adjust once data is available
- **Backrefs**: TBD

| Field code        | Field name        |
| ----------------- | ----------------- |
| `060.020.010.010` | titulo            |
| `060.020.010.090` | entidadAfiliacion |
| `060.020.010.080` | tipoEntidad       |
| `060.020.010.160` | fechaFin          |

### Índice H (`060.010.000.000`) — Producción científica

- **Records**: N (one row per source: GOOGLE SCHOLAR / SCOPUS / WOS / Otros)
- **Fields per record**: 3 (not 4–5 like the others)
- ⚠️ **Note the section code**: this is the *parent* `060.010.000.000` ("Producción científica"), NOT a `060.010.0XX.000` child like publicaciones/congresos. The Índice H grid is its own top-level DataGrid.
- **Writable via persistirBeans** — see the second example in the "Writing data" section below. The 3 bean types (CvnDoubleId / CvnDateMonthYearId / CvnStringId) are the canonical minimal set for any single-row section.

| Field code        | Field name        | Bean type           |
| ----------------- | ----------------- | ------------------- |
| `060.010.000.010` | valor (H number)  | `CvnDoubleId`       |
| `060.010.000.020` | fecha (MM/YYYY)   | `CvnDateMonthYearId`|
| `060.010.000.030` | fuente (label)    | `CvnStringId`       |

> The fuente field stores the **literal label** ("GOOGLE SCHOLAR"), not a vocabulary code. (A sibling `060.010.000.040` "Fuente… otros" is a free-text companion and is **optional** — omitting it saves fine.)

### Periodos de actividad (`060.030.070.000`)

- **Writable via `persistirBeans`** — direct insert implemented for
  `Quinquenio` and `Sexenio CNEAI`.
- **Captured examples**:
  - `captures/periodos_persistirBeans_1.txt` = Quinquenio with entidad
    acreditante.
  - `captures/periodos_persistirBeans_5.txt` = Sexenio CNEAI.
- **Read caveat**: at time of implementation, `--periodos --direct` returned
  `[]` and browser extraction could read the wrong grid. Treat the write
  captures as canonical until the reader/parser is fixed.

| Field code        | Field name                | Bean type / value kind              |
| ----------------- | ------------------------- | ----------------------------------- |
| `060.030.070.160` | Nombre de la actuacion    | `CvnStringId` code (`020`/`010`)    |
| `060.030.070.170` | Tipo de actividad         | `CvnStringId` code (`020`/`000`)    |
| `060.030.070.110` | Fecha de obtencion        | `CvnDateDayMonthYearId` (DD/MM/YYYY)|
| `060.030.070.190` | Año de inicio             | `CvnStringId` year                  |
| `060.030.070.200` | Año de finalizacion       | `CvnStringId` year                  |
| `060.030.070.250` | Internal blank title      | `CvnTitleIdBean` with NBSP          |
| `060.030.070.220` | Calificacion Obtenida     | `CvnStringId` label                 |
| `060.030.070.050` | Entidad acreditante       | `CvnEntityIdBean` label             |
| `060.030.070.230` | Tramo vivo                | `CvnBooleanId` (`1` = Sí)           |

Observed vocabulary values:

| Form value         | Stored code |
| ------------------ | ----------- |
| `Quinquenio`       | `020`       |
| `Sexenio CNEAI`    | `010`       |
| `Docencia`         | `020`       |
| `Investigación`    | `000`       |

> For Quinquenios, `Nombre de la actuacion = 020` and `Tipo de actividad =
> 020`. GWT dedups the string table, so the captured payload references the
> same string-table entry for both values instead of storing two separate
> `"020"` strings.

> Browser-mode gotcha: `Entidad acreditante` is a suggest field. Merely setting
> the input value does not persist the entity bean. The browser must select a
> suggestion. Once selected, the payload includes
> `CvnEntityIdBean/1392153460`, the label (e.g. `Universidad de Ejemplo`),
> and field code `060.030.070.050`.

### Template for adding a new DataGrid section

1. Run `node sweep.mjs` to find the section code and verify it has data
2. Capture a response: `node -e '...fetch...writeFileSync("/tmp/section_resp.txt", body)'`
3. Analyze the first HashMap to determine field order and field codes
4. Add parser to `gwt-rpc.js` following the `parseCongresosResponse` pattern (dynamic type tokens)
5. Add RPC function to `rpc-client.js`
6. Wire into `cli.js` and `*-cmd.js`

### Diagnostic script for new responses

When debugging a new GWT-RPC response, use this diagnostic script to determine the correct read direction and identify HashMap markers:

```js
import { readFileSync } from "node:fs";

const body = readFileSync("/tmp/cvn_resp_all.txt", "utf8");
const arr = JSON.parse(body.slice(4));
const stringTable = arr.at(-3);
const payload = arr.slice(0, -3);

console.log({ strings: stringTable.length, tokens: payload.length });

const typeToken = (name) => {
  const i = stringTable.findIndex(
    (s) => typeof s === "string" && s.startsWith(name),
  );
  return i < 0 ? null : i + 1;
};
const HASHMAP = typeToken("java.util.HashMap");
console.log("HashMap type token:", HASHMAP);

for (const dir of ["forward", "reverse"]) {
  const toks = dir === "forward" ? payload : [...payload].reverse();
  const hm = [];
  toks.forEach((t, i) => {
    if (t === HASHMAP) hm.push(i);
  });
  console.log(`\n${dir}: ${hm.length} HashMaps @`, hm.slice(0, 6));
  if (hm.length) {
    const s = hm[0];
    console.log(`  size-token after first marker = ${toks[s + 1]}`);
    console.log("  window:", toks.slice(s, s + 10));
  }
}
```

The direction that shows a **small sane size token** (like `5`) after each HashMap marker is the correct read order.

## Writing data: `persistirBeans`

The CVN editor uses `DataGridControlService.persistirBeans` to save records. The payload is a GWT-RPC request with a fixed string table and a serialized object graph in the data stream.

### Method signature

| Field       | Value                                                                            |
| ----------- | -------------------------------------------------------------------------------- |
| Service     | `es.fecyt.cvn.editor.presentacion.DataGridControl.client.DataGridControlService` |
| Method      | `persistirBeans`                                                                 |
| Strong-name | `GWT.STRONG_NAMES.DataGridControlService` (in `config.js`)                       |
| RPC URL     | `DataGridControlService.rpc`                                                     |
| Response    | `//OK[0,[],0,7]` on success (see note below)                                     |

> ⚠️ **The leading `0` in `//OK[0,[],0,7]` is NOT a row count.** It's the
> GWT collection/return marker. A persistirBeans that **successfully inserts**
> one or more rows still returns `//OK[0,...]` — do not treat the `0` as "0
> rows saved". (During the Índice H work this caused a false "nothing saved"
> conclusion; the rows were in fact created, confirmed by a follow-up
> `beansPorPagina`.) A real failure is either HTTP 500 (payload desync) or a
> `//EX[...]` with a Spanish server message (e.g.
> `"Falta el valor asociado al linkcode: …"` = a required field is missing).

> ⚠️ **No request can also mean validation failure.** In browser mode, some
> required-field failures are handled entirely by the GWT client. Clicking
> `Guardar` may emit **zero** `persistirBeans` requests, with no `//EX` to parse.
> This was confirmed while adding JCR impacto to publication item `100018`:
> the impacto sub-form was filled, but `Guardar` stayed silent until the parent
> publication fields `060.010.010.050` (Posición de firma),
> `060.010.010.380` (Nº total de autores), and `060.010.010.060`
> (Grado de contribución) were populated.

### String table layout (publicaciones)

The string table has a **fixed order** of 29 entries. Entries 1–8 are type signatures and structural constants; entries 9–25 are field codes and data values; entries 26–29 are autores field constants.

| #     | Value                             | Purpose                       |
| ----- | --------------------------------- | ----------------------------- |
| 1     | `CvnItemIdBean/947993022`         | Bean ID type                  |
| 2     | `AutoPersistantHashSet/194899502` | Bean set wrapper              |
| 3     | `CvnStringId/2799280168`          | String value wrapper type     |
| 4     | `{tipoCodigo}` (e.g. `"020"`)     | Publication type code         |
| 5     | `"060.010.010.010"`               | Param type (NOT a field code) |
| 6     | `java.lang.Boolean/476441737`     | Boolean type                  |
| 7     | `CvnDateMonthYearId/772010615`    | Date type                     |
| 8     | `java.lang.Integer/3438268394`    | Integer type                  |
| 9     | `"060.010.010.140"`               | Field code: Tipo              |
| 10    | `{titulo}`                        | Title value                   |
| 11    | `"060.010.010.030"`               | Field code: Título            |
| 12    | `{soporteCodigo}` (e.g. `"057"`)  | Support type code             |
| 13    | `"060.010.010.070"`               | Field code: Tipo de soporte   |
| 14    | `{nombrePublicacion}`             | Journal/book name             |
| 15    | `"060.010.010.210"`               | Field code: Nombre            |
| 16    | `{editorial}`                     | Publisher                     |
| 17    | `"060.010.010.100"`               | Field code: Editorial         |
| 18    | `CvnVolumeIdBean/2561627846`      | Volume bean type              |
| 19    | `""` (empty)                      | Empty string placeholder      |
| 20    | `{volumen}`                       | Volume number                 |
| 21    | `"060.010.010.080"`               | Field code: Páginas           |
| 22    | `CvnPageIdBean/3166404523`        | Page bean type                |
| 23    | `{pageStart}`                     | Start page                    |
| 24    | `"060.010.010.090"`               | Field code: Autores           |
| 25    | `"060.010.010.000"`               | Section code (publicaciones)  |
| 26–29 | `"1"`, `"2"`, `"3"`, `"4"`        | Autores bean field values     |

### Params section

After the string table: `1|5|5|0|` — one parameter, type indices both point to entry 5 (`"060.010.010.010"`).

### Data stream structure

The data stream after the params section consists of:

1. **Preamble** (7 tokens): Instantiates shared type objects used later by back-reference.

   ```
   6|-1|8|7|0|8|0
   ```

   - `6|-1` → Boolean type marker + back-reference
   - `8` → Integer type marker
   - `7|0|8|0` → CvnDateMonthYearId { null, Integer { null } }

2. **Field groups** (7 tokens each): One per field, encoding value + field code.

   ```
   VALUE|-1|0|NEXT|0|TITLE|0
   ```

   - `VALUE` = string table index of the field value (or type marker for complex beans)
   - `-1` = back-reference to the previous object
   - `0|NEXT|0|TITLE|0` = fixed separator pattern referencing the title (entry 10)

3. **Special fields**:
   - **Date**: Uses inline integer for year (e.g., `2026`) instead of a string table reference
   - **Volume** (`CvnVolumeIdBean`): `18|0|20|0|21|-1|0|10|0` — bean type + value + field code
   - **Pages** (`CvnPageIdBean`): Similar bean pattern
   - **Autores**: `CvnStringId` type + 4 nested integer field values ("1","2","3","4")

4. **Section trailer** (7 tokens): `0|0|25|0|0|10|0` — section code reference + closing

### Reference: Publication type codes

| Code  | Meaning                       |
| ----- | ----------------------------- |
| `020` | Artículo científico           |
| `004` | Capítulo de libro             |
| `032` | Libro o monografía científica |
| `018` | Informe científico-técnico    |
| `057` | Revista (support type)        |
| `032` | Libro (support type)          |
| `206` | Revisión bibliográfica        |
| `211` | Set de datos                  |

### Implementation

- **`buildPersistirBeansPayload(meta)`** in `src/rpc-client.js` constructs the full payload from DOI metadata (no authors)
- **`buildPersistirBeansPayloadWithAuthors(meta, autores)`** constructs the with-authors payload (see below)
- **`addPublicacionDirect({cvnNode, jsessionid}, meta)`** sends the RPC call, auto-detecting which builder to use
- Usage: `cvn-cli --publicaciones --add --doi <DOI> --direct` (~1s vs ~15-20s browser mode)

### With-authors format (publicaciones)

When the publication has one or more authors, a different payload structure is used. The string table grows to 34 + 3N entries (for N authors, all with signatures).

**String table additions** (entries 26+):

| #      | Value                            | Purpose                                |
| ------ | -------------------------------- | -------------------------------------- |
| 26     | `CvnAuthorIdBean/907127844`      | Author bean type                       |
| 27     | `CvnFamilyNameIdBean/3486228892` | Family name bean type                  |
| 28     | `{author[0].firstFamilyName}`    | First author's surname                 |
| 29     | `"060.010.010.040"`              | Shared field code (author name)        |
| 30     | `{author[0].givenName}`          | First author's first name              |
| 31     | `{author[0].signature}`          | First author's signature (firma)       |
| 32–34  | (repeat for author 2)            |                                        |
| …      | …                                |                                        |
| tail+1 | `CvnDoubleId/1593671761`         | CvnDoubleId type (Posición + Nº total) |
| tail+2 | `java.lang.Double/858496421`     | Double wrapper                         |
| tail+3 | `"060.010.010.050"`              | Field code: Posición de firma          |
| tail+4 | `"060.010.010.380"`              | Field code: Nº total de autores        |
| tail+5 | `gradoCodigo` (e.g. `"070"`)     | Grado de contribución value            |
| tail+6 | `"060.010.010.060"`              | Field code: Grado de contribución      |
| tail+7 | `"060.010.010.000"`              | Section code                           |

The shared field code `"060.010.010.040"` appears only once (after A1's firstFamilyName) and is reused via the same string-table index for all subsequent authors. Authors without a signature or secondFamilyName reuse the empty string at entry 19.

**Params section**: `1|2|3|4|1|5|5|0|` — 8 tokens instead of the 4-token no-authors params.

**Data stream preamble**: `6|-1|{size}|7|0|8|0` where `{size}` is the HashSet element count:

```
size = 8 (fixed metadata beans) + N (author beans) + 3 (Posición + Nº total + Grado) = N + 11
```

> ⚠️ **Important**: The third token (`{size}`) is a **collection size**, not a string-table reference. If it doesn't match the actual number of beans in the payload, the GWT-RPC deserializer reads the wrong number of elements and the stream desyncs → HTTP 500. This was the root cause of the "only 2 authors work" symptom: `P(7)` = 11 coincidentally matched N + 9 only when N = 2.

**Author block** (22 tokens per author):

```
CvnAuthorIdBean_TYPE | 0 | CvnFamilyNameIdBean_TYPE | 0 |
firstFamilyName | EMPTY_STRING | 0 | FIELD_CODE | 0 | 0 | BOOLEAN | 0 |
givenName | signature | INTEGER | signatureOrder | 0 |
FIELD_CODE | -1 | 0 | BOOLEAN | 0
```

**Field group ordering** (same for both formats):

```
preamble → date wrapper → date + tipo → titulo header → titulo value →
soporte → nombre → editorial → volumen (CvnVolumeIdBean) →
pages (CvnPageIdBean) → authors… → Posición → Nº total → Grado → section trailer
```

**After authors — 3 extra beans** (2026-06-24):

```
Posición de firma (CvnDoubleId, field 060.010.010.050):
  CVNDOUBLE_TYPE | 0 | DOUBLE_CLASS | {posicionFirma} | 0 | POSICION_FIELD | -1 | 0 | BOOLEAN | 0

Nº total de autores (CvnDoubleId, field 060.010.010.380):
  CVNDOUBLE_TYPE | 0 | DOUBLE_CLASS | {N} | 0 | NUMTOTAL_FIELD | -1 | 0 | BOOLEAN | 0

Grado de contribución (CvnStringId, field 060.010.010.060):
  CVNSTRING_TYPE | 0 | {gradoCodigo e.g. "070"} | 0 | GRADO_FIELD | -1 | 0 | BOOLEAN | 0

Section trailer:
  0 | 0 | SECTION_CODE | 0 | 0 | BOOLEAN | 0
```

> ⚠️ **Field code correction**: earlier docs mislabeled `060.010.010.380` as "Grado de contribución". It is actually **Nº total de autores** (a `CvnDoubleId` holding the author count). The real Grado de contribución is `060.010.010.060`, a `CvnStringId` whose value is a code (`"070"` = "Autor/a o coautor/a de artículo en revista con comité evaluador…"). Posición de firma is `060.010.010.050` (a `CvnDoubleId` with the 1-based signing position). The user's signing position is derived from the `APELLIDO` env var matched against each author's `apellido1`.

### Second example: Índice H (`060.010.000.000`) — a minimal 3-bean row

This is the simplest live persistirBeans case and cleanly shows the per-bean
serialization that the publicaciones example buries under many fields. One row =
an AutoPersistantHashSet of **3** beans (valor / fecha / fuente). String table is
17 entries (4 GWT built-in + 13).

**Per-bean serialization** (decoded from the publicaciones capture — this is the
reusable core for ANY section):

```
CvnDoubleId:        DoubleId_TYPE      | 0 | Double_CLASS    | <rawNum>  | 0
cvnDateMonthYearId: DateMonthYear_TYPE | 0 | Integer_CLASS   | <month>   | 0 | Integer_CLASS | <year> | 0
CvnStringId:        StringId_TYPE      | 0 | <strRef>                     | 0
```
each field block ends with `<fieldCode>|-1|0|Boolean|0`; the section trailer is
`0|0|<sectionCode>|0|0|Boolean|0`.

> ⚠️ **Numbers vs string-refs are visually ambiguous** in the stream — e.g. a
> month value of `6` looks just like a 1-based HashSet element ref. Always
> cross-check a hand-built payload against a real capture before trusting it;
> verify live with a test insert + a follow-up `beansPorPagina`.

**List parsing gotcha (HashMap field-code keys):** in a `beansPorPagina`
response, the HashMap field-code **keys** are inline (ST-class + ref, 2 tokens)
in the **first** row and **back-referenced** (`-N`, 1 token) in later rows; the
**values** stay inline (+ref) throughout. So entries are **variable-width** —
don't step by a fixed 4. Read objects alternately as key/value, collect values
positionally, and map them to fields via the first row that has inline keys
(all rows share the same field order). See `parseIndiceHResponse`.

### Extending to other sections

To add persistence for other CVN sections (congresos, divulgación, etc.), the approach is:

1. Use the Playwright browser mode to fill a form and click "Guardar"
2. Intercept the `persistirBeans` RPC request in the Network tab
3. Diff the empty-save payload vs the populated-save payload to identify field positions
4. Map field codes from the string table to human-readable names
5. Build a payload constructor following the `buildPersistirBeansPayload` pattern

⚠️ **Important**: The CVN page has multiple "Guardar" buttons (one per section toolbar). The correct one for the open form is inside `FIELDSET.captionPanelEditControl` and is always the first "Guardar" with `boundingBox.y > 0` below the section header. Clicking `text=Guardar.first()` in the DOM will hit the wrong button (often off-screen, belonging to a different section).

### Congresos insert (`060.010.020.000`)

`buildPersistirCongresoPayload()` is derived byte-for-byte from
`captures/congreso_persistirBeans_1.txt`; the matching successful response is
`captures/congreso_persistirBeans_response_1.txt` (`//OK[0,[],0,7]`). The
captured insert contains five beans:

| Field code | JSON field | Bean type |
| --- | --- | --- |
| `060.010.020.030` | `titulo` | `CvnStringId` |
| `060.010.020.190` | `fecha` | `CvnDateDayMonthYearId` |
| `060.010.020.100` | `nombreCongreso` | `CvnStringId` |
| `060.010.020.010` | `tipoEventoCodigo` | `CvnStringId` |
| `060.010.020.050` | `tipoParticipacionCodigo` | `CvnStringId` |

In the 20-entry captured string table, `CvnItemIdBean` is position 5,
`AutoPersistantHashSet` (the collection token) is position 6, `CvnStringId` is
position 7, `java.lang.Boolean` is position 10, `CvnDateDayMonthYearId` is
position 11, and `java.lang.Integer` is position 12 (all positions are
1-based). This request contains **no** `java.util.HashMap` token and **no**
`java.lang.String` token: those types belong to other GWT request/response
graphs, not this captured bean-set insert. Optional values are added to the
string table in first-use order with normal GWT de-duplication.

### Third example: Periodos (`060.030.070.000`) — Quinquenios and Sexenios

Direct insert is implemented for `cvn-cli --periodos --add --direct`. The
payload builder is `buildPersistirPeriodoPayload` in `src/rpc-client.js`, and is
validated byte-exact against:

- `captures/periodos_persistirBeans_1.txt` (Quinquenio with entity)
- `captures/periodos_persistirBeans_5.txt` (Sexenio CNEAI)

Successful direct replay returns `//OK[0,[],0,7]` for each row.

#### Quinquenio with entidad acreditante

Captured string table shape (positions 1–4 are the standard GWT/module/service
entries):

| #  | Value / meaning |
| -- | --------------- |
| 5  | `CvnItemIdBean/947993022` |
| 6  | `AutoPersistantHashSet/194899502` |
| 7  | `CvnStringId/2799280168` |
| 8  | `020` = Quinquenio **and** Docencia (deduped) |
| 9  | `060.030.070.160` Nombre de la actuacion |
| 10 | `java.lang.Boolean/476441737` |
| 11 | `060.030.070.170` Tipo de actividad |
| 12 | `CvnDateDayMonthYearId/845803270` |
| 13 | `java.lang.Integer/3438268394` |
| 14 | `060.030.070.110` Fecha de obtencion |
| 15 | `{anioInicio}` |
| 16 | `060.030.070.190` Año de inicio |
| 17 | `{anioFinalizacion}` |
| 18 | `060.030.070.200` Año de finalizacion |
| 19 | `CvnTitleIdBean/1458010096` |
| 20 | NBSP (`\u00a0`) |
| 21 | `060.030.070.250` internal blank title field |
| 22 | `{calificacion}` (e.g. `Aceptado`) |
| 23 | `060.030.070.220` Calificacion Obtenida |
| 24 | `CvnEntityIdBean/1392153460` |
| 25 | `{entidadAcreditante}` (e.g. `Universidad de Ejemplo`) |
| 26 | `060.030.070.050` Entidad acreditante |
| 27 | `060.030.070.000` section |

The insert contains 8 beans in the `AutoPersistantHashSet`:

```text
CvnStringId(action=020)                  → f160
CvnStringId(activity=020, same ref)       → f170
CvnDateDayMonthYearId(day,month,year)     → f110
CvnStringId(anioInicio)                   → f190
CvnStringId(anioFinalizacion)             → f200
CvnTitleIdBean(NBSP)                      → f250
CvnStringId(calificacion)                 → f220
CvnEntityIdBean(entidadAcreditante)       → f050
section trailer                           → f000
```

Field tails use the standard insert form:

```text
<fieldCode> | -1 | 0 | Boolean | 0
```

The section trailer is:

```text
0 | 0 | 060.030.070.000 | 0 | 0 | Boolean | 0
```

#### Sexenio CNEAI

Captured string table shape:

| #  | Value / meaning |
| -- | --------------- |
| 5  | `CvnItemIdBean/947993022` |
| 6  | `AutoPersistantHashSet/194899502` |
| 7  | `CvnStringId/2799280168` |
| 8  | `010` = Sexenio CNEAI |
| 9  | `060.030.070.160` Nombre de la actuacion |
| 10 | `java.lang.Boolean/476441737` |
| 11 | `000` = Investigación |
| 12 | `060.030.070.170` Tipo de actividad |
| 13 | `CvnDateDayMonthYearId/845803270` |
| 14 | `java.lang.Integer/3438268394` |
| 15 | `060.030.070.110` Fecha de obtencion |
| 16 | `CvnTitleIdBean/1458010096` |
| 17 | NBSP (`\u00a0`) |
| 18 | `060.030.070.250` internal blank title field |
| 19 | `CvnBooleanId/3774861023` |
| 20 | `060.030.070.230` Tramo vivo |
| 21 | `060.030.070.000` section |

The insert contains 5 beans:

```text
CvnStringId(action=010)                  → f160
CvnStringId(activity=000)                → f170
CvnDateDayMonthYearId(day,month,year)    → f110
CvnTitleIdBean(NBSP)                     → f250
CvnBooleanId(tramoVivo 1/0)              → f230
section trailer                          → f000
```

#### Date and backref gotcha

`Fecha de obtencion` uses `CvnDateDayMonthYearId`, not
`CvnDateMonthYearId`. The date bean shape is:

```text
CvnDateDayMonthYearId | 0 |
Integer | <day> | 0 |
Integer-or-backref | <month-if-not-backref> | 0 |
Integer | <year> | 0 |
fieldCode | -1 | 0 | Boolean | 0
```

When day and month are the same (e.g. `01/03/2022`), GWT may encode the month
Integer object as a backref (`-8`) instead of repeating `Integer|1`. The current
direct builder mirrors this for byte-exact equality with the Sexenio capture.

#### Periodo cubierto caveat

The browser filler could not find a `Periodo cubierto` widget
(`failed (no-widget)`), and the server accepted all saves without it. No field
code for this value appeared in the successful captures. Do not include it in
direct payloads until a real capture proves its field code and bean type.

### Editing existing records (merge mode)

The `persistirBeans` payloads above are all **INSERT** variants (new records): a
`0|0|<sectionCode>|0|0|Boolean|0` trailer, no per-bean IDs, no item ID.

**Editing** an existing record is a structurally different variant. It is what
the browser sends when you open a record, change a field (or add a sub-bean like
the JCR "Índice de impacto"), and click "Guardar": the whole record is re-sent
and re-saved, with the server-assigned per-bean IDs preserved. Reference
implementations in `src/rpc-client.js`:

- `buildPersistirImpactoPayload` — adds a JCR impact-factor row (single freshly-
  added collection) to a record whose supported publication fields can be
  reconstructed safely. Validated against
  `captures/impacto_persistirBeans_1.txt`. **This is not the general solution
  for a JCR row that already exists.**
- `buildPersistirCitasPayload` — preserves existing impacto (3-copy persisted)
  AND appends a new Citas row (2-copy fresh). The general/hard case. Validated
  byte-exact against `captures/citas_persistirBeans_1.txt`.
- `updateImpactoSnapshotPayload` — updates the five mutable values inside the
  six-bean JCR row of a complete browser-produced edit payload (source is
  preserved). This is the preferred path for an existing JCR or a publication
  with optional fields that the hand-built serializer cannot reconstruct
  completely.
- `impactoSnapshotMatchesDetail` — verifies that the complete payload snapshot
  still represents the record currently stored in CVN before it can be replayed.

Before capturing or replaying an edit save, ensure the parent publication record
itself is valid. Adding a sub-bean does not bypass parent validation. For
publications, records imported or created earlier can be missing these
publication-level fields:

| Field                 | Code              | Browser symptom if empty                         |
| --------------------- | ----------------- | ------------------------------------------------ |
| Posición de firma     | `060.010.010.050` | Guardar can be blocked before `persistirBeans`   |
| Nº total de autores   | `060.010.010.380` | Guardar can be blocked before `persistirBeans`   |
| Grado de contribución | `060.010.010.060` | Guardar can be blocked before `persistirBeans`   |

Live example: item `100018` would not emit any `persistirBeans` while adding
JCR impacto until those three fields were filled (`2`, `2`, and `"070"` for that
record). After that, the browser sent an edit `persistirBeans` targeting
`100018`, and the raw detail response contained `3.058` and
`HEALTH CARE SCIENCES & SERVICES`.

The differences from INSERT, all required:

**1. Scalar beans carry their `cvnId`.** Each scalar field ends with the cvnId
instead of a `0`:

```
INSERT:   <fieldCode> | -1 | 0          | Boolean | 0
EDIT:     <fieldCode> | -1 | Integer    | <cvnId> | Boolean | 0
```

The cvnIds are **not** something you invent — they are read from the detail
response (see "Detail responses also carry per-bean cvnIds" above) and replayed
verbatim. ~9-digit integers like `100052`.

**2. The trailer carries a `parentCvnId` + `itemId`.** A record edit must address
*which* record is being updated, so the trailer is extended:

```
EDIT trailer:
  <lastFieldCode> | -1 | 0 | Boolean | 0 |
  Integer | <parentCvnId> | SEP | <sectionCode> | 0 |
  Integer | <itemId> | Boolean | 0
```

- `parentCvnId` — a small integer (e.g. `100000`) read from the detail response.
- `itemId` — the record's item ID from the `beansPorPagina` list.

**3. The params section ends with `SEP`, not `0`.** The EDIT params trailer is
`1|2|3|4|1|5|5|SEP|` (INSERT uses `1|5|5|0|`).

**4. Sub-bean collections: persisted (3 copies) vs freshly-added (2 copies).**
This is the most important and most error-prone rule. When the edit involves a
multi-value sub-collection (e.g. the "Índice de impacto" or "Citas" DataGrid),
how that collection serializes depends on whether it was **loaded from the
server** (already exists, has cvnIds) or **freshly added** in this save:

- **Freshly-added collection** → serialized **twice**: once in the bean graph,
  once in a grid-cache copy. Both copies use the same graph-dependent parent
  back-reference (for example, `-68` in the original DOI-only capture) and
  carry **no cvnIds**. Inter-copy separator:
  `<fieldCode>|0|0|Boolean|0|SEP`. Preamble:
  `CvnCodeGroupId|0|0|HashSet|CvnCodeGroupId|0|0|HashSet|<parent-ref>|SEP`.
  (This is what `buildPersistirImpactoPayload` emits — validated against
  `captures/impacto_persistirBeans_1.txt`.)

- **Server-persisted collection** → serialized **three times**, each with a
  different separator and fill pattern, preceded by a different preamble:
  1. **persisted** copy: `-70` separator, **real cvnIds** after each field code
     (`<fieldCode>|-70|Integer|<cvnId>|Boolean|0`), values filled with `SEP`.
  2. **echo** copy: `-70` separator, `0` value fillers, **no cvnIds**
     (`<fieldCode>|-70|0|Boolean|0`).
  3. **grid-cache** copy: `-68` separator, `0` value fillers, no cvnIds.
  Preamble: `CvnCodeGroupId|0|0|HashSet|CvnCodeGroupId|0|0|HashSet|CvnCodeGroupId|SEP|SEP|java.util.HashSet/3273092938|SEP`.
  The `java.util.HashSet/3273092938` token tags the persisted inner set.
  Trailer after the 3 copies: `<f180>|...|Integer|<containerCvnId>|Boolean|0`
  (the containerCvnId is the sub-collection's own id, distinct from the
  per-bean cvnIds).

The numeric references shown above (`-70`, `-68`, etc.) are values from one
specific capture. They are **not protocol constants**: they depend on the whole
object graph serialized before the collection (present scalar beans, date
precision, authors, identifiers and other collections). Do not copy them into a
builder for a differently shaped publication.

> ⚠️ **Mixing both in one save** (a persisted collection AND a freshly-added one)
> is the hardest case — this is what `buildPersistirCitasPayload` does (preserves
> existing impacto as 3 copies, appends a new Citas row as 2 copies). A builder
> that applies the 2-copy "freshly added" template to a *persisted* collection
> loses the persisted + echo copies → ~88 tokens short → stream desync → HTTP 500.
> This was the root cause of the Citas direct-mode 500 (diagnosed by Claude Opus
> 4.8 via a zipped diagnostic bundle, 2026-06-29).

#### Existing JCR and complex publications: validated payload snapshots

For JCR year selection, the date stored in the CVN publication is authoritative.
CrossRef remains useful for resolving the title and ISSN, but its print/issue
year can be later than the online publication date recorded in CVN. The
`--add-impacto` flow therefore finds the CVN record first and passes its year as
the explicit `fetchJcrData(..., { year })` override.

The IJERI publication (`10.46661/ijeri.11036`) exposed a second failure mode.
Its parent publication contains optional scalar beans, second family names and
an already-persisted JCR collection. Rebuilding that record with the two-copy
fresh-impacto template returned HTTP 500 even when the missing scalar bean was
encoded with the correct Java type: the existing impacto graph also required
its container id, six per-bean cvnIds, persisted/echo/grid-cache copies and
capture-specific parent references.

The current direct-mode strategy for this class of record is therefore:

1. A successful browser-form save performed by the CLI stores its exact
   `persistirBeans` request in
   `~/.cvn-cli/persist-payloads/impacto-<itemId>_persistirBeans_1.txt`.
   These snapshots are local runtime data and are not written to the repository.
2. Before reuse, `impactoSnapshotMatchesDetail()` compares the snapshot with a
   fresh `getResultadosForEditControl` response. It checks the item and parent
   ids, persisted scalar ids, scalar values, exact date precision/components,
   title, DOI, Resultados relevantes and every author component.
   A bean sent as new (`field|-1|0|Boolean|0`) is allowed to have a fresh
   server-assigned cvnId in the following detail response, provided its field
   code and value match exactly. A different id for a bean that was already
   persisted still invalidates the snapshot.
3. If validation succeeds, `updateImpactoSnapshotPayload()` changes only the
   JCR values in every persisted copy: category (`240`), impact factor (`180`),
   position (`250`), category total (`260`) and the Q1 boolean (`330`). Source
   (`190`) is preserved from the validated snapshot (normally WOS/JCR, `000`).
   All unrelated tokens and cvnIds remain unchanged.
4. If the snapshot is absent or stale, direct mode refuses to replay it and
   automatically uses the complete browser form once. That successful save
   refreshes the snapshot, so subsequent updates can run entirely via direct
   RPC.

This is intentionally safer than attempting to infer unknown graph references.
A snapshot must never be treated as a blind cache: replaying one after a manual
edit could restore old values, which is why validation is mandatory.

`CvnTitleIdBean` deserves special care here. In the persisted copy, the JCR
category can appear as a free title, while the echo/grid-cache copies can also
carry a controlled-vocabulary code and normalized label (for IJERI, code
`001840` plus `Social Sciences Edition - EDUCATION & EDUCATIONAL RESEARCH`). A
complete snapshot preserves this metadata; reconstructing the category from the
visible free text alone does not.

#### Optional publication fields verified with IJERI

The merge-ready detail parser and direct serializer now recognize these
publication-level beans:

| Field                    | Code              | Bean type      | IJERI value |
| ------------------------ | ----------------- | -------------- | ----------- |
| Resultados relevantes    | `060.010.010.290` | `CvnStringId`  | Rich text   |
| Publicación relevante    | `060.010.010.300` | `CvnBooleanId` | Sí (`1`)    |
| Reseñas en revistas      | `060.010.010.340` | `CvnDoubleId`  | `10`        |
| Autor de correspondencia | `060.010.010.390` | `CvnBooleanId` | No (`0`)    |

On the READ side, booleans may appear as a negative shared-object back-reference
(often `-6`) rather than a literal `0` or `1`. Its meaning depends on the graph;
do not globally interpret `-6` as false. `parsePublicacionDetailForMerge()`
returns `null` for an ambiguous boolean, and direct mode requires a validated
full-record snapshot to preserve its actual write-side value. Top-level
`CvnBooleanId` scalar beans use their normal scalar-id tail; the two extra null
tokens described below apply to the nested impacto boolean row, not to every
`CvnBooleanId` in a publication.

Authors also require both family-name slots. In the author name occurrence the
layout is:

```text
field 040 | SEP | secondFamilyName | firstFamilyName | ...
```

The parser preserves `secondFamilyName` and the writer emits it instead of an
unconditional empty string. For IJERI this is required for `Muestra Segundo` and
`Ejemplo Segundo`. Author traversal order is not citation order; retain the
explicit signature-order integer and sort by it.

**5. The top-level HashSet size is an integer bean count.** The EDIT preamble is
`HashSet|-1|<beanCount>|...`. The token after `-1` is not a string-table
reference, even if its numeric value happens to equal one. Compute it from the
beans actually emitted: present scalar beans + date + authors + identifiers +
the impacto container. The original five-author capture happened to have 18
beans and string-table position 18 was `pageStart`; treating that coincidence as
a reference works only for that exact publication shape and produces HTTP 500
for other author/identifier counts.

**6. DOI and ISSN identifiers must be counted symmetrically.** Both are
`CvnExternalPKIdBean` objects, although they use different subtype/field pairs:

| Identifier | Subtype | Field code            |
| ---------- | ------- | --------------------- |
| DOI        | `040`   | `060.010.010.400`     |
| ISSN       | `010`   | `060.010.010.160`     |

Their write shape is:

```text
CvnExternalPKIdBean | 0 | EMPTY | <subtype> | <value> | 0 |
<fieldCode> | -1 | 0 | Boolean | 0
```

`EMPTY` is the string-table reference for `""`; a literal null token (`0`) in
that slot is not equivalent. More importantly, each identifier advances the GWT
object graph by **two slots**. For the **simple, freshly-added impacto builder
only**, the parent reference is currently calculated as:

```text
-(26 + 6 * authorCount + scalarBeanCount + 2 * identifierCount)
```

Thus the original capture with five authors, ten scalars and DOI only uses
`-68`; the same record with both DOI and ISSN uses `-70`. Counting ISSN as one
object yields `-69`, shifts every impacto parent reference by one and causes an
otherwise opaque HTTP 500. This was reproduced and fixed live on publication
`985441609` (DOI `10.0000/example.001`): after correcting the empty
parent slot and the identifier object count, `persistirBeans` returned OK while
preserving DOI, ISSN and all five authors.

Do not apply this formula to a persisted impacto or a complex snapshot-backed
record. Persisted collections contain additional objects and copies; preserve
their references from the validated complete payload.

> ⚠️ **Always validate a merge builder token-for-token against a real capture.** The
> GWT-RPC deserializer is positional: one wrong token count desyncs the stream
> and the server returns HTTP 500 with no diagnostic. The reliable workflow is:
> (a) capture a live edit `persistirBeans`, (b) parse the matching detail
> response for the cvnIds/parentCvnId, (c) build from that detail, (d) assert the
> build equals the capture token-for-token, (e) send → expect `//OK[0,[],0,7]`.

**Sharp gotchas hit during the impacto implementation** (all caused 500s):

- **`CvnBooleanId` beans are 12 tokens, not 10.** Every other impacto bean ends
  `<value>|0|<fieldCode>|<parent-ref>|0|Boolean|0` (10 tokens). The boolean bean
  (`060.010.010.330` "Revista dentro del 25%") has **two extra trailing nulls**:
  `Boolean|<0/1>|0|f330|<parent-ref>|0|Boolean|0|0|0`. Value is `0`=No /
  `1`=Sí.
- **The 12-token boolean rule is impacto-specific.** Publication-level booleans
  such as `Publicación relevante` (`300`) and `Autor de correspondencia` (`390`)
  use the ordinary scalar-bean form with their persisted cvnId.
- **Second family names are data, not padding.** The slot after the first family
  name cannot always be emitted as the shared empty string. Preserve it from the
  detail response or names such as `Muestra Segundo` are truncated.
- **Author givenNames must be deduped in the string table.** Two authors with the
  same initial (e.g. two `"R."`) share one string-table entry, exactly as GWT
  dedups. Adding a duplicate entry shifts every later position by one and the
  payload desyncs → 500.
- **Verify impacto persistence against raw detail.** The convenience
  `detail.impacto` parser is not reliable for every publication shape; it can be
  `null` even when the raw `getResultadosForEditControl` body contains the saved
  impacto values. For live verification, grep the raw response string for the
  distinctive values (for example `3.058` and `HEALTH CARE...`) before
  concluding the save failed.

**Two more gotchas hit during the Citas implementation** (the parser side):

- **Read-side and write-side separators differ.** The detail (`getResultadosForEditControl`,
  READ) response uses back-refs `-6`, `-2`, `-45`; the `persistirBeans` (WRITE)
  payload uses `-70`, `-68`, `-129`. There are **no `-70` tokens on the read side**
  — the 3-copy persisted structure is write-only. To extract persisted sub-beans,
  find each bean's value-copy (the `-45`-separated occurrence, not the `-2` null
  copy) and read the cvnId from 3 tokens before the field code. See
  `extractImpactoData` in `src/gwt-rpc.js`.
- **Sub-bean order is reversed read vs write.** The detail lists impacto beans in
  order `[180,260,330,240,250,190]`, but the write payload needs
  `[190,250,240,330,260,180]` (the reverse). The merge builder must sort the
  parsed beans by read position, then **reverse** before emitting. Also, the
  `dentro25` boolean is encoded as a back-ref (`-6`) on the read side, not a
  literal — infer `0`/`1` from the quartile (Q1 → 1, else 0).
