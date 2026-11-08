# Autores field — Investigation Results

## ✅ RESOLVED (2026-06-24): One-token serialization bug

**Root cause**: The preamble's HashSet collection size was hardcoded to `P(7)` = 11 instead of computed as `N + 9` (8 fixed metadata beans + N authors + 1 contribution bean). The value 11 only matched `N + 9` for N=2 — hence the "only 2 authors" symptom.

**Fix**: `ds.push(P(2), -1, collectionSize, P(3), 0, P(4), 0)` where `collectionSize = 8 + N + 1`.

**Result**: All author counts (0-10+) now work in direct RPC mode. The pad-to-2/truncate-to-2 workaround has been removed.

---

## Summary of findings (2026-06-23)

### 1. `CvnAuthorIdBean` type signatures (from GWT permutation file)

```
CvnAuthorIdBean:     es.fecyt.cvn.codes.idBeans.beans.CvnAuthorIdBean/907127844
CvnFamilyNameIdBean: es.fecyt.cvn.codes.idBeans.beans.CvnFamilyNameIdBean/3486228892
```

**Fields of `CvnAuthorIdBean`** (from `equals_0` and `hashCode_0`):

- `code_0` (String) — author code
- `givenName` (String) — first name
- `signature` (String) — signature/firma
- `signatureOrder` (Integer) — position
- `cvnFamilyNameIdBean` (CvnFamilyNameIdBean) — nested family name bean
- `identifier` (Integer) — from parent CvnIdBean

**Serialization order** (from `serialize_37`):

1. `server-enhanced-data-2` (string, usually empty)
2. `cvnFamilyNameIdBean` (nested object)
3. `givenName` (string)
4. `signature` (string)
5. `signatureOrder` (Integer object)
6. Parent `CvnIdBean` fields: `server-enhanced-data-1`, `code_0`, `cvnItemIdBean`, `identifier`, `isTrunc`

**`CvnFamilyNameIdBean` fields**:

- `firstFamilyName` (String)
- `secondFamilyName` (String)
- Plus parent CvnIdBean fields

### 2. `persistirBeans` format — INITIAL THEORY (DISPROVEN)

~~**String table**: Must have EXACTLY 29 entries. Adding even 1 extra entry → HTTP 500.~~

~~**String table values at [26-29]**: Must be EXACTLY `"1"`, `"2"`, `"3"`, `"4"`.~~

~~**Data stream**: Must have EXACTLY the original token sequence.~~

> **CORRECTION (2026-06-24):** The above was wrong because we were _appending_ entries to the 29-entry format rather than _replacing_ the placeholders at [26-29] with author types. The server accepts two distinct formats:
>
> - **Format 1 (no authors)**: 29 entries (25 base + 4 placeholders `"1","2","3","4"`)
> - **Format 2 (with authors)**: 34+3N entries (30 base + N×3 author fields + 4 trailing)
>   See the [BREAKTHROUGH section](#update-2026-06-23-breakthrough--real-payload-captured) and [DEBUGGING INSIGHTS](#debugging-insights-2026-06-24) below.

**Data values CAN change**: titulo, editorial, volumen, pageStart values can be modified freely — the server accepts different data values as long as the structure is preserved.

### 3. `persistirBeans` for publicaciones — INITIALLY THOUGHT IMPOSSIBLE

~~The endpoint has a hardcoded format that only handles metadata fields...~~

> **CORRECTION:** Authors ARE supported via a separate payload format (40 entries for 2 authors). The earlier conclusion was based on the flawed approach of appending to the 29-entry format. Author data is carried in `CvnAuthorIdBean` + `CvnFamilyNameIdBean` objects serialized in the data stream.

### 4. Author save mechanism

**Local storage**: Authors are stored in an `AuthorDB` (in-memory list) via `$insertarAutor()`.

**`dataPersist()` method**: When the form is saved, `CvnAuthorsControl.dataPersist()` copies authors from the local `AuthorDB` to the main bean's `cvnIdBeans` collection:

```javascript
_.dataPersist = function dataPersist() {
  // Remove old authors
  if (!!this.idBeans && this.idBeans.array.length > 0) {
    for (bean of this.idBeans) {
      this.bean.cvnIdBeans.remove_2(bean);
    }
  }
  // Add current authors from local DB
  for (author of this.db.listaAutores) {
    this.bean.cvnIdBeans.add_0(author);
  }
};
```

**Browser flow**:

1. Fill author input fields (Nombre, Apellido1, Apellido2, Firma)
2. Click the author section's **"Añadir"** button (`img/anadir.png` or `.linkLabel` text "Añadir")
   → This calls `AniadirAuthorClickHandler.onClick()` which creates a `CvnAuthorIdBean` and adds it to `AuthorDB`
3. Click **"Guardar"** (form-level)
   → This triggers `dataPersist()` which copies authors to the main bean
   → Then `persistirBeans` saves the main bean (which NOW includes `CvnAuthorIdBean` objects)

**The captured browser payload had 29 entries** — same as direct RPC. This means either:

- `dataPersist()` wasn't called before `persistirBeans`
- OR the authors weren't in the local DB when `dataPersist()` ran

### 5. Resolution: Direct RPC with authors (IMPLEMENTED ✅)

The hybrid approach is no longer needed. See [RESOLUTION](#resolution-2026-06-23) below for the working implementation.

---

## DEBUGGING INSIGHTS (2026-06-24)

These are the detailed findings from the implementation session that transformed the captured payload into working code.

### A. Capture script: what was needed to make it work

The initial capture scripts (`capture-authors.mjs`) failed because:

1. **Author "Añadir" button wasn't clicked** — Filling input fields is NOT enough. Authors are only added to the `AuthorDB` when clicking the section's "Añadir" button (`img/anadir.png`, title="Añadir").
2. **"Nº total de autores" mismatched** — The "Más campos" section's "Nº total de autores" field must match the number of authors actually added, or validation fails.
3. **"Final" page field unfilled** — Form validation rejects incomplete page ranges.
4. **Wrong Guardar button** — There are 3 Guardar buttons on the page (section toolbar, form-level, bottom-of-page). Only the form-level one within the publication form works.
5. **GWT `$getValueOrThrow` timing** — TextBox widgets need a `blur` or `change` event after filling for the GWT framework to register the value.

### B. Why earlier direct-RPC tests failed (summary)

| Test                      | What we tried                                | Why it failed                                                         |
| ------------------------- | -------------------------------------------- | --------------------------------------------------------------------- |
| Append entries after 29   | Added CvnAuthorIdBean types after entry [29] | Kept placeholders "1","2","3","4" → server saw mixed format           |
| Modify placeholder values | Changed "1","2","3","4" to author names      | Placeholders use `CvnStringId`, not `CvnAuthorIdBean` → type mismatch |
| Extend string table       | Any change to strCount from 29               | Didn't replace placeholders with proper type markers                  |
| Missing soporte field     | Skipped the soporte field group              | All subsequent field references shifted by 1 group                    |
| Wrong params              | Used `1\|5\|5\|0` with author types          | With-authors format requires `1\|2\|3\|4\|1\|5\|5\|0`                 |
| tailBase off-by-one       | A1 signature not accounted for               | All trailing positions (CvnDoubleId, section) wrong by 1              |

### C. Full data stream structure (before authors)

The captured 2-author payload has this exact DS structure (86 tokens before the first author):

```
Preamble:       6|-1|11|7|0|8|0|
Date wrapper:   9|-1|0|10|0|11|0|
Date+tipo:      12|6|0|12|2026|0|13|
Titulo header:  -1|0|10|0|7|0|
Titulo value:   14|0|15|-1|0|10|0|
Soporte:        7|0|16|0|17|-1|0|10|0|
Nombre:         7|0|18|0|19|-1|0|10|0|
Editorial:      7|0|20|0|21|-1|0|10|0|
Volumen:        22|0|23|24|0|25|-1|0|10|0|
Pages:          26|0|23|27|0|28|-1|0|10|0|
```

Where positions 1-40 map to:

- 1-4: built-in (MODULE_BASE, STRONG_NAME, SERVICE, METHOD)
- 5: CvnItemIdBean, 6: AutoPersistantHashSet, 7: CvnStringId
- 8: tipoCodigo, 9: param type, 10: Boolean, 11: CvnDateMonthYearId, 12: Integer
- 13: field tipo, 14: titulo, 15: field titulo, 16: soporte, 17: field soporte
- 18: nombre, 19: field nombre, 20: editorial, 21: field editorial
- 22: CvnVolumeIdBean, 23: "" (shared empty), 24: volumen, 25: field volumen
- 26: CvnPageIdBean, 27: pageStart, 28: field pages/autores
- 29: CvnAuthorIdBean, 30: CvnFamilyNameIdBean
- 31-36: author data, 37: CvnDoubleId, 38: Double, 39: field contrib, 40: section

### D. Author block structure (22 tokens per author)

```
AUTHOR_TYPE|0|FAMILY_TYPE|0|firstFamilyName|EMPTY|0|FIELD_CODE|0|0|BOOLEAN|0|
  givenName|signature|INTEGER|signatureOrder|0|FIELD_CODE|-1|0|BOOLEAN|0|
```

Each author: CvnAuthorIdBean → CvnFamilyNameIdBean (nested) → firstFamilyName, secondFamilyName(=empty), field code, Boolean → givenName, signature, Integer(signatureOrder), field code, backref, Boolean.

### E. Three bugs found during implementation

#### Bug 1: Missing `soporte` field group

The initial field groups after `titulo` skipped `soporte` and went directly to `nombre`, shifting all subsequent field references by one group. The correct order after titulo is: **soporte, nombre, editorial, volumen, pages, authors**.

#### Bug 2: `tailBase` off-by-one with A1 signature

```javascript
// BEFORE (buggy — advances by 1 for givenName but forgets signature):
let tb = 29;
if (af[0].signature)
  tb++; // only advances for givenName
else tb++;

// AFTER (fixed — separately advance for givenName AND signature):
let tb = 29;
tb++; // consume A1 givenName (always present)
if (af[0].signature) tb++; // consume A1 signature if present
```

The buggy version gave the same result for both branches (`tb` always became 30), never accounting for the signature at st[30]. This caused all trailing positions (CvnDoubleId, Double, contrib field, section) to be off by 1 when A1 had a non-empty signature.

#### Bug 3: Params section differs between formats

| Format       | Params                              |
| ------------ | ----------------------------------- |
| No authors   | `1\|5\|5\|0` (4 tokens)             |
| With authors | `1\|2\|3\|4\|1\|5\|5\|0` (8 tokens) |

The with-authors format requires 4 extra tokens in the params section. Using the no-authors params with a with-authors string table causes HTTP 500. The extra `1|2|3|4` prefix was confirmed by removing them from the captured payload → immediate HTTP 500.

### F. The "only 2 author slots" symptom — ROOT CAUSE FOUND (2026-06-24)

~~**Hypothesis**: Server validates for exactly 0 or 2 CvnAuthorIdBean instances.~~

**Actual cause**: The preamble's HashSet collection size token was hardcoded to `P(7)` = 11 instead of computed as `N + 9`. The GWT-RPC collection format is `<type> <size> <element>…`. The `cvnIdBeans` set always contains 8 fixed metadata beans + N author beans + 1 contribution bean = N + 9 total.

```javascript
// BEFORE (bug — hardcoded 11, only matches N=2):
ds.push(P(2), -1, P(7), P(3), 0, P(4), 0);

// AFTER (fix — computed from author count):
const collectionSize = 8 + N + 1; // N + 9
ds.push(P(2), -1, collectionSize, P(3), 0, P(4), 0);
```

| N   | Expected size         | Old (bug) | Result                                          |
| --- | --------------------- | --------- | ----------------------------------------------- |
| 0   | N/A (separate format) | 11        | ✅ separate 29-entry builder                    |
| 1   | 10                    | 11        | ❌ reader looks for 11th element → desync → 500 |
| 2   | 11                    | 11        | ✅ pure coincidence                             |
| 3   | 12                    | 11        | ❌ reader stops at 11 → leftover tokens → 500   |
| 5   | 14                    | 11        | ❌ same as N=3                                  |

The coincidence was camouflaged because `P(7)` = 11 appears on the _next_ line as a legitimate type reference (CvnDateMonthYearId is at position 11). So the same number 11 was correct in one place and wrong in the other.

**The pad-to-2 / truncate-to-2 workaround has been removed.** All author counts now work directly.

### G. String table index mapping

The string table in the pipe-delimited payload starts at token index 3 (after `7|0|strCount`). The first 4 entries (positions 1-4) are the built-in strings. All `st` indices from our code map to full positions via `stIdx + 4`.

Example for the captured 2-author payload:

```
Position  1: MODULE_BASE       (built-in)
Position  2: STRONG_NAME       (built-in)
Position  3: SERVICE           (built-in)
Position  4: persistirBeans    (built-in)
Position  5: CvnItemIdBean     (st[1])
Position  6: AutoPersistantHashSet (st[2])
...
Position 23: ""                (st[19], shared empty)
Position 31: "Demo"          (st[27], A1 firstFamilyName)
Position 32: "060.010.010.040" (st[28], shared field code)
Position 37: CvnDoubleId       (st[33])
Position 40: "060.010.010.000" (st[36], section code)
```

### H. Empty strings shared across authors

When an author has no `secondFamilyName` or an empty `signature`, no string table entry is created — instead the token references position 23 (the shared empty string `""` from the `volumen` section at st[19]). This deduplication is critical: adding an empty-string entry for each missing field inflates the string table count and shifts all subsequent positions.

### I. UI element details for browser automation

_(For reference if browser-based capture is needed in the future)_

**Author section "Añadir" button**: `img` with `src="img/anadir.png"` and `title="Añadir"`, located to the right of the author input fields.

**Form-level "Guardar" button**: Inside the publication form fieldset, below "Autor de correspondencia" dropdown. NOT the section toolbar Guardar or the bottom-of-page Guardar (which belongs to another section).

**"Final" page field**: Next to "Inicial" in the "Página inicial-final" group.

| Type                  | Hash       | Serializer                                   |
| --------------------- | ---------- | -------------------------------------------- |
| CvnAuthorIdBean       | 907127844  | instantiate_85, deserialize_88, serialize_37 |
| CvnFamilyNameIdBean   | 3486228892 | instantiate_96, deserialize_99, serialize_48 |
| CvnStringId           | 2799280168 | —                                            |
| CvnItemIdBean         | 947993022  | —                                            |
| CvnVolumeIdBean       | 2561627846 | —                                            |
| CvnPageIdBean         | 3166404523 | —                                            |
| AutoPersistantHashSet | 194899502  | —                                            |
| CvnDateMonthYearId    | 772010615  | —                                            |

---

## CAPTURED PAYLOAD ANALYSIS (2026-06-23)

### Key discovery: Server accepts TWO payload formats

**Format 1 — No authors (29 entries):**

- Entries [26-29] = `"1"`, `"2"`, `"3"`, `"4"` (CvnStringId placeholders)
- Data stream autores tokens: `26 | 0 | 23 | 27 | 0 | 28 | -1 | 0 | 10 | 0`

**Format 2 — With authors (40 entries for 2 authors):**

Entries (positions in full string table, 1-indexed):
| # | Value | Purpose |
|---|-------|---------|
| 1-4 | MODULE_BASE, STRONG_NAME, SERVICE, persistirBeans | Built-in |
| 5-7 | CvnItemIdBean, AutoPersistantHashSet, CvnStringId | Core types |
| 8-12 | tipoCodigo, param, Boolean, CvnDateMonthYearId, Integer | Field types |
| 13-21 | Field codes + values | tipo, titulo, soporte, nombre, editorial |
| 22-25 | CvnVolumeIdBean, "", volumen, field code | Volumen |
| 26-28 | CvnPageIdBean, pageStart, "060.010.010.090" | Pages / autores field code |
| 29 | CvnAuthorIdBean/907127844 | **Replaces "1"** |
| 30 | CvnFamilyNameIdBean/3486228892 | **Replaces "2"** |
| 31 | "Demo" | A1 firstFamilyName |
| 32 | "060.010.010.040" | Shared field code |
| 33 | "Autor" | A1 givenName |
| 34 | "Demo, A.K." | A1 signature |
| 35 | "Prueba" | A2 firstFamilyName |
| 36 | "Autora" | A2 givenName |
| 37 | CvnDoubleId/1593671761 | Contribution degree type |
| 38 | java.lang.Double/858496421 | Double wrapper |
| 39 | "060.010.010.380" | Contribution field code |
| 40 | "060.010.010.000" | Section code |

### Data stream analysis (2 authors: Autor Demo + Autora Prueba)

**String table (40 entries):**

```
[1-8]:   Standard types (CvnItemIdBean, AutoPersistantHashSet, CvnStringId, tipoCodigo, param, Boolean, CvnDateMonthYearId, Integer)
[9-21]:  Field codes and values (tipo, titulo, soporte, nombre, editorial)
[22-25]: CvnVolumeIdBean + volumen value + field code
[26]:    CvnPageIdBean/3166404523
[27]:    "100" (pageStart)
[28]:    "060.010.010.090" (autores field code)
[29]:    CvnAuthorIdBean/907127844 ← KEY: replaces "1"
[30]:    CvnFamilyNameIdBean/3486228892 ← KEY: replaces "2"
[31]:    "Demo" (firstFamilyName, author 1)
[32]:    "060.010.010.040" (field code)
[33]:    "Autor" (givenName, author 1)
[34]:    "Demo, A.K." (signature, author 1)
[35]:    "Prueba" (firstFamilyName, author 2)
[36]:    "Autora" (givenName, author 2)
[37]:    CvnDoubleId/1593671761 (contribution degree type)
[38]:    java.lang.Double/858496421
[39]:    "060.010.010.380" (contribution degree field code)
[40]:    "060.010.010.000" (section code)
```

**Data stream autores section (tokens 86-146):**

Author 1 (Autor Demo):

```
29 → CvnAuthorIdBean type
0  → null (server-enhanced-data-2)
30 → CvnFamilyNameIdBean type
0  → null (server-enhanced-data-2 for FamilyName)
31 → "Demo" (firstFamilyName)
23 → "" (secondFamilyName — empty string at st[23])
0  → null
32 → "060.010.010.040" (field code)
0  → null
0  → null
10 → Boolean type (isTrunc)
0  → false
-- End CvnFamilyNameIdBean --
33 → "Autor" (givenName)
34 → "Demo, A.K." (signature)
12 → Integer type
1  → signatureOrder = 1
0  → null
32 → "060.010.010.040" (field code)
-1 → back-reference
0  → null
10 → Boolean type (isTrunc)
0  → false
-- End CvnAuthorIdBean --
```

Author 2 (Autora Prueba) — same structure with tokens [108-129]:

```
29 → CvnAuthorIdBean type
0  → null
30 → CvnFamilyNameIdBean type
0  → null
35 → "Prueba" (firstFamilyName)
23 → "" (secondFamilyName)
0  → null
32 → field code
0  → null
0  → null
10 → Boolean
0  → false
-- End CvnFamilyNameIdBean --
36 → "Autora" (givenName)
23 → "" (signature — empty!)
12 → Integer type
2  → signatureOrder = 2
0  → null
32 → field code
-1 → back-reference
0  → null
10 → Boolean
0  → false
-- End CvnAuthorIdBean --
```

After authors (contribution degree + section trailer):

```
37 → CvnDoubleId type
0  → null
38 → Double type
2  → null (empty contribution degree)
0  → null
39 → "060.010.010.380" (field code)
-1 → back-reference
0  → null
10 → Boolean
0  → false
0  → null (close)
0  → null
40 → "060.010.010.000" (section code)
0  → null
0  → null
10 → Boolean
0  → false
```

## RESOLUTION (2026-06-23)

### Direct RPC with authors: IMPLEMENTED ✅

The `buildPersistirBeansPayloadWithAuthors()` function in `src/rpc-client.js` now constructs valid payloads with `CvnAuthorIdBean` type markers and proper serialization.

### How it works

**Two payload formats:**
| Format | strCount | Authors | Description |
|--------|----------|---------|-------------|
| No authors | 29 entries (4+25) | 0 | 4 placeholder values at [26-29] |
| With authors | 34+3N entries | any N | CvnAuthorIdBean + CvnFamilyNameIdBean types |

**Key findings:**

1. **The server accepts extended string tables** — the earlier tests failed because we appended entries after the placeholder format. The correct approach is to REPLACE entries [26-29] with type signatures.

2. **Collection size must be computed, not hardcoded** — The preamble's third token is a HashSet element count: `N + 9` (8 fixed metadata beans + N author beans + 1 contribution bean). Hardcoding it to `P(7)` = 11 only worked for N = 2 by coincidence. See [section F](#f-the-only-2-author-slots-symptom--root-cause-found-2026-06-24) for the full explanation.

3. **Shared empty string at [19]=""** — Authors without secondFamilyName or signature reuse this entry.

4. **Field code "060.010.010.040" appears once** between author 1's firstFamilyName and givenName, shared by all authors.

5. **Params section: `1|2|3|4|1|5|5|0`** — Different from no-authors format (`1|5|5|0`).

### Implementation state

- `buildPersistirBeansPayloadWithAuthors()` — constructs valid GWT-RPC payload with any number of authors
- `buildPersistirBeansPayload()` — handles the no-authors case (29-entry format)
- `addPublicacionDirect()` — auto-detects which builder to use
- Works at ~1s (vs ~15s browser mode)
- All existing tests pass (`npm test`)
- Tested and confirmed: 0, 1, 2, 3, 5 authors all save successfully

### Lessons learned

- **GWT-RPC numbers can be collection sizes, not just string-table indices** — `P(7)` looked like a valid position reference but was actually a literal collection size that only matched by coincidence. Always verify whether a token is an index or a literal value.
- **The `P()` helper for string-table positions can be misleading** — it adds 4 to convert st-indices to full positions, but using it for non-index values (like collection sizes) produces bugs that are invisible for specific test cases.
- **Payload comparison via `diff` on tokenized output** was essential for debugging
- **Field group ordering matters**: missing `soporte` shifted all subsequent field references by one group
- **`tailBase` off-by-one**: A1 signature wasn't being counted, shifting all trailing positions by 1
- **GWT-RPC server validation is extremely strict** — modifying even 1 token in the data stream or string table causes HTTP 500 with no specific error message
- **The `persistirBeans` endpoint validates exact author count**: 0 or 2 slots only for publicaciones
- **Payload comparison via `diff` on tokenized output** was essential for debugging
- **Changing even one string table value in the captured payload breaks it** — the server appears to validate against the form's expected structure
- **Field ordering is critical** — missing the `soporte` field group caused shifted field references
