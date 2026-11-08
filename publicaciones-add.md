# Implementing `--publicaciones --add --doi <DOI>`

## Context

This document describes the state of implementing a new feature for **cvn-cli**, a Node.js CLI that automates the [FECYT CVN Editor](https://editor.cvn.fecyt.es) — a Spanish academic CV platform.

The CVN editor is a **GWT (Google Web Toolkit)** application. It uses a custom binary serialization protocol called **GWT-RPC** (not REST/JSON). The project already has a working `--direct` mode that sends GWT-RPC payloads via `fetch()` and parses responses by reading the token stream in reverse order. It also has a **browser mode** using Playwright for sections that are harder to reverse-engineer.

The codebase lives in `/opt/cvn-cli`. Key files:
- `src/cli.js` — CLI entry point (commander.js)
- `src/rpc-client.js` — Direct GWT-RPC client
- `src/gwt-rpc.js` — GWT-RPC response parsers
- `src/config.js` — Service URLs, strong-name hashes, constants
- `src/publicaciones-cmd.js` — Publications command handler
- `src/publicaciones-add.js` — Playwright-based form auto-filler (incomplete)
- `src/doi-lookup.js` — CrossRef DOI metadata lookup (complete)
- `gwt-rpc.md` — Full developer guide for GWT-RPC protocol

## Goal

Add a new CLI feature:

```bash
cvn-cli --publicaciones --add --doi 10.0000/example.001
```

This should:
1. **Look up DOI metadata** from CrossRef API
2. **Navigate** to the Publicaciones section in the CVN editor
3. **Click "Añadir"** to open the publication form
4. **Auto-fill** the form fields from the DOI metadata
5. **Save** the new publication

## What's Already Done ✅

### 1. DOI Lookup (src/doi-lookup.js) — COMPLETE

Fetches metadata from `https://api.crossref.org/works/{doi}` and maps it to CVN fields. Works perfectly:

```
DOI: 10.0000/example.001
Title: Synthetic publication 01
Journal: Example journal 01
Type: Artículo científico (code 020)
Support: Revista (code 057)
Date: 09/2026
Volume: 35
Pages: 102834
Publisher: Elsevier BV
Authors: 5 → Ficticio, D.; Ejemplo-Compuesto, J.M.; Ejemplo, J.; Modelo, R.; Muestra, R.
```

Type mapping (CrossRef → CVN):
| CrossRef type | CVN code | CVN name | Support code | Support name |
|---|---|---|---|---|
| journal-article | 020 | Artículo científico | 057 | Revista |
| book-chapter | 004 | Capítulo de libro | 032 | Libro |
| book | 032 | Libro o monografía científica | 032 | Libro |
| proceedings-article | 020 | Artículo científico | 057 | Revista |
| report | 018 | Informe científico-técnico | 018 | Documento o Informe |
| dataset | 211 | Set de datos | 057 | Revista |
| review | 206 | Revisión bibliográfica | 057 | Revista |

### 2. CLI Wiring — COMPLETE

- `--add` and `--doi <doi>` options added to `cli.js`
- Handler in `publicaciones-cmd.js` calls `fetchDoiMetadata()` then `addPublicacion()`
- Shows metadata for confirmation before proceeding

### 3. Form Field Codes — IDENTIFIED

Section code: `060.010.010.000`
RPC method: `EditControlService.getResultadosForEditControl`

Field codes discovered from the response string table:

| Field Code | Label | Type |
|---|---|---|
| `060.010.010.010` | Tipo de producción | Dropdown (CVN_PUBLICATION_A) |
| `060.010.010.020` | Fecha de publicación | Date |
| `060.010.010.140` | Fuente | Dropdown (CVN_SOURCE_DATO) |
| `060.010.010.030` | Título de la publicación | Text |
| `060.010.010.070` | Tipo de soporte | Dropdown (CVN_SUPPORT_B) |
| `060.010.010.210` | Nombre de la publicación | Text |
| `060.010.010.100` | Volumen | Text (CvnVolumeBean) |
| `060.010.010.080` | Página inicial-final | Text (CvnPageBean) |
| `060.010.010.090` | Autores | Table (CvnAuthorBean) |
| `060.010.010.160` | ISBN/ISSN | `CvnExternalPKIdBean` subtype `010` |
| `060.010.010.400` | Identificador digital (DOI) | `CvnExternalPKIdBean` subtype `040` |
| `060.010.010.100` | Editorial | Text |

### 4. Reference Tables — IDENTIFIED

| Table | Values |
|---|---|
| CVN_PUBLICATION_A | 020=Artículo científico, 004=Capítulo de libro, 032=Libro, 018=Informe, 206=Revisión, 211=Set de datos, 075=OTHERS, Otros |
| CVN_SUPPORT_B | 057=Revista, 032=Libro, 006=Catálogo, 018=Documento |
| CVN_SOURCE_DATO | 140=ORCID, 150=SCOPUS, 160=WOS, 170=PUBMED, 180=RECOLECTA, 190=EPO |
| CVN_AGENCY_B | 000=WOS (JCR), 010=SCOPUS (SJR), 020=INRECS, OTHERS=Otros |
| CVN_SOURCE_A | 000=WOS, 010=SCOPUS, 020=PUBMED, 030=IN-RECS, OTHERS=Otros |

Reference table RPC: `BeansControlsService.getReferenceTableItems` with table name as param.

### 5. Save RPC — PARTIALLY IDENTIFIED

Method: `DataGridControlService.persistirBeans`

Empty save payload (no data):
```
7|0|8|{base}|{DataGrid strong-name}|{DataGrid service}|persistirBeans|
es.fecyt.cvn.codes.idBeans.beans.CvnItemIdBean/947993022|
es.fecyt.cvn.codes.idBeans.beans.AutoPersistantHashSet/194899502|
060.010.000.000|java.lang.Boolean/476441737|
1|2|3|4|1|5|5|0|6|-1|0|0|0|7|0|0|8|0|
```

Response: `//OK[0,[],0,7]` (empty = success, no records returned)

After save: `beansPorPagina` reloads the grid, `actualizarContadoresCapitulado` updates counters.

**Problem**: The empty save uses section `060.010.000.000` (parent "Producción científica"), not `060.010.010.000` (publicaciones). When tried with the publicaciones section code, it also returns `//OK[0,[],0,7]` — unclear if it creates an empty record or is a no-op.

**The GWT serialization for `CvnPublicationBean` with actual field values is NOT reverse-engineered.** The payload contains nested Java objects (CvnItemIdBean, AutoPersistantHashSet, CvnPublicationBean, CvnVolumeBean, CvnPageBean, CvnAuthorBean, CvnExternalPKBean) with complex serialization that would require extensive reverse-engineering.

## What's Been Tried for Form Filling

### Approach 1: Direct RPC (persistirBeans with data)

**Status**: Abandoned. The GWT serialization format for populated beans is too complex to reverse-engineer without capturing a real save with data.

### Approach 2: Playwright — Click "Añadir" and fill form

**Status**: Form filling works visually but data doesn't persist on save.

### Approach 3: Playwright keyboard simulation

**Status**: All fields fill correctly (all ✅) but GWT doesn't commit values to its internal Java state. Publication appears empty after saving.

#### ✅ SOLVED: Finding the correct "Añadir" button

The CVN "Actividad científica" page renders ALL sections at once in a very tall page. Each section has its own "Añadir" button in its toolbar, all at x≈1151 but different Y positions.

**Working approach** (in `clickPublicacionesAnadir()`):
1. `page.locator("text=Publicaciones, documentos científicos y técnicos").first().scrollIntoViewIfNeeded()`
2. `page.locator("text=Añadir").all()` to get all buttons
3. Click the first one with `box.x > 800` and `box.y > headerBox.y` (lowest Y wins)
4. Fallback: first button with `box.x > 800` regardless of Y

#### ✅ SOLVED: Field selection by label (scoring-based)

The form has the following visible widgets (captured via `capture-form-dom.mjs`):

**Select dropdowns** (class `editableElement`):
- `i=3`: Tipo de producción — 17 options (Artículo científico, Capítulo de libro, etc.)
- `i=4`: Fuente — 7 options (EPO, ORCID, PUBMED, RECOLECTA, SCOPUS, WOS)
- `i=5`: Tipo de soporte — 5 options (Catálogo, Documento o Informe, Libro, Revista)

**Text inputs** (visible in the form):
- `i=3` (gwt-TextBox): Fecha de publicación
- `i=4` (longTextBox): Título de la publicación
- `i=5` (longTextBox): Nombre de la publicación
- `i=6` (longTextBox): Editorial
- `i=7` (shortNumberTextBox): Volumen
- `i=8` (shortNumberTextBox): Número
- `i=9` (shortNumberTextBox): Inicial (página)
- `i=10` (shortNumberTextBox): Final (página)
- `i=11` (gwt-TextBox): Identificador publicación (DOI) — appears after "Más campos"

**Key insight**: GWT places labels and widgets in a nested div layout (NOT in `<tr>/<td>` tables as initially assumed). Labels are text nodes within `<div>` elements, and inputs/selects are in sibling/ancestor containers.

**Working approach** (in `fillOneField()`):
1. Search all `<td>`, `<div>`, `<label>`, `<span>`, `<th>` for matching text
2. Score matches: exact=3, startsWith=2, includes=1
3. Walk up from the matched element (up to 15 levels) to find the nearest `select.editableElement` or text input
4. Return the element's screen coordinates for mouse click
5. For selects: click → type first chars → Enter (GWT dropdowns support type-to-select)
6. For text: click → Meta+A (select all) → Backspace → keyboard.type(value)

**Failed approaches:**
- ❌ `page.locator('input[name=""]')` / `page.locator('select#')` — empty id/name
- ❌ Sibling traversal (`nextElementSibling`) — GWT uses deep nested containers
- ❌ `page.locator(...).nth(index)` — Playwright's nth() counts all inputs (including hidden), while our filtering only counts visible ones — indices don't match
- ❌ `page.fill()` / `page.selectOption()` — works for some fields but fails on invisible/buried inputs (e.g., fecha field)
- ❌ `elementFromPoint()` + `selectOption()` by index — indices mismatch between JS and Playwright

## What's Left to Do 🔴

### RESOLVED: GWT value persistence ✅

**The root cause was clicking the WRONG "Guardar" button**, not GWT state management.

The CVN editor renders ALL sections on one very tall page. Each section has its own toolbar with a "Guardar" button. The page has 4 "Guardar" buttons:

| # | Y position | Parent FIELDSET | Section |
|---|---|---|---|
| 0 | y≈-63 (off-screen) | `requiredCaptionPanel` | Unrelated section |
| **1** | **y≈482** | **`captionPanelEditControl`** | **Publication form ← CORRECT** |
| 2 | y≈1301 | `optionalCaptionPanel` | Another section |
| 3 | y≈4137 | `requiredCaptionPanel` | Another section |

The old code used `page.locator("text=Guardar").first()` which always clicked button #0 (off-screen, wrong section). The fix selects the "Guardar" button that's **below the "Añadir" header Y position**:

```js
const guardarBtns = await page.locator("text=Guardar").all();
let targetBtn = null;
for (const btn of guardarBtns) {
  const box = await btn.boundingBox();
  if (box && box.y > hb.y && box.y > 0) { targetBtn = btn; break; }
}
```

### Additional fixes applied:

1. **Label/widget pairing via `.gwt-Label` document order** — instead of walking up the DOM tree, the code walks labels and widgets in document order and pairs each widget with its preceding label. This handles GWT's table-based form layout correctly.

2. **Native `setter.call(el, value)` for GWT compatibility** — uses `Object.getOwnPropertyDescriptor(proto, 'value').set` to set values through GWT's property accessor, then dispatches `input` + `change` + `blur` events.

3. **Select by CVN code** — dropdowns are filled by matching the option `value` attribute (e.g., `"020"` = Artículo científico) rather than text, which is more robust.

4. **DOI field label** — the "Identificador publicación" field uses a `<LEGEND>` element inside `<FIELDSET class="cvnBeanControl">`, not a `.gwt-Label`. Added `legend` to the label selector.

5. **Author filling** — first author's name, apellido1, apellido2 are filled automatically from DOI metadata.

### Known limitation: DOI field

The "Identificador publicación" (DOI) field uses a `elementoStringMultiple` pattern — it's a dynamic table where you click "Añadir" to add a new row, then type the DOI in the row's input. This is NOT a simple text input like the other fields. The publication saves correctly without the DOI; it can be added manually afterwards.

### Test result:
```bash
cvn-cli --publicaciones --add --doi 10.0000/example.001
```
Successfully created publication "Synthetic publication 01" in Example journal 01, 09/2026. Total publications: 33 → 34. ✅

## Key Code Snippets

### DOI Lookup (working)
```js
import { fetchDoiMetadata } from "./doi-lookup.js";
const meta = await fetchDoiMetadata("10.0000/example.001");
// Returns: { titulo, nombrePublicacion, tipo, tipoCodigo, soporte, soporteCodigo, fecha, volumen, paginas, doi, editorial, autores: [{nombre, apellido1, apellido2}] }
```

### Form Opening (working)
```js
// In publicaciones-add.js, clickPublicacionesAnadir():
const header = page.locator("text=Publicaciones, documentos científicos y técnicos").first();
await header.scrollIntoViewIfNeeded({ timeout: 10000 });
await page.waitForTimeout(2000);
const hb = await header.boundingBox();
const allBtns = await page.locator("text=Añadir").all();
// Find first with box.x > 800 and box.y > hb.y (lowest Y wins)
let bestBtn = null, bestY = Infinity;
for (const btn of allBtns) {
  const box = await btn.boundingBox();
  if (box && box.x > 800 && box.y > hb.y && box.y < bestY) { bestY = box.y; bestBtn = btn; }
}
await bestBtn.click({ force: true, timeout: 3000 });
```

### Field Selection by Label (working — scoring-based)
```js
// Find label element, walk up to ancestor, get input coordinates
const info = await page.evaluate(({ labelText, kind }) => {
  const candidates = [];
  for (const el of document.querySelectorAll("td, div, label, span, th")) {
    const text = (el.textContent || "").trim().replace(/\s+/g, " ");
    let score = 0;
    if (text === labelText) score = 3;          // exact match
    else if (text.startsWith(labelText)) score = 2;  // starts with
    else if (text.includes(labelText)) score = 1;    // contains
    if (score === 0) continue;

    // Walk up to find nearest input/select
    let ancestor = el, target = null;
    for (let i = 0; i < 15 && ancestor; i++) {
      target = kind === "select"
        ? ancestor.querySelector("select.editableElement")
        : ancestor.querySelector('input[type="text"], input:not([type])');
      if (target && target.offsetParent) break;
      ancestor = ancestor.parentElement;
    }
    if (target && target.offsetParent) {
      const r = target.getBoundingClientRect();
      candidates.push({ score, x: r.x + r.width/2, y: r.y + r.height/2 });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}, { labelText: label, kind });
```

### Field Filling (visual only — data doesn't persist)
```js
// For text fields:
await page.mouse.click(info.x, info.y);
await page.keyboard.press("Meta+a");   // select all
await page.keyboard.press("Backspace"); // delete
await page.keyboard.type(value, { delay: 5 });

// For select dropdowns:
await page.mouse.click(info.x, info.y);
await page.keyboard.type(value.slice(0, 10), { delay: 30 });
await page.keyboard.press("Enter");
```

### "Más campos" click (working)
```js
await page.locator("text=Más campos").first().click({ timeout: 3000 });
await page.waitForTimeout(2000);
// Now "Identificador publicación" (DOI) field is visible
```

### Guardar click (working)
```js
await page.locator("text=Guardar").first().click({ force: true, timeout: 5000 });
await page.waitForTimeout(5000);
```

### Field Codes (for reference)
```
Section: 060.010.010.000
RPC: EditControlService.getResultadosForEditControl
Payload: 7|0|8|{base}|{EditControl strong-name}|{EditControl service}|getResultadosForEditControl|java.lang.String/2004016611|java.lang.Integer/3438268394|spa|060.010.010.000|1|2|3|4|3|5|5|6|7|8|0|
```

### Save RPC (empty, needs data format)
```
Method: DataGridControlService.persistirBeans
Section in payload: 060.010.000.000 (parent) — unclear if should be 060.010.010.000
```

## Files Created/Modified

| File | Status | Description |
|---|---|---|
| `src/doi-lookup.js` | ✅ Complete | CrossRef API lookup + field mapping |
| `src/publicaciones-add.js` | ✅ Working | Playwright form filler — saves correctly with correct "Guardar" button |
| `src/publicaciones-cmd.js` | ✅ Modified | Added `--add --doi` handler |
| `src/cli.js` | ✅ Modified | Added `--add` and `--doi` options |
| `capture-add.mjs` | 🗑️ Temp | RPC capture script (can be deleted) |
| `capture-add2.mjs` | 🗑️ Temp | RPC capture script (can be deleted) |
| `capture-add3.mjs` | 🗑️ Temp | RPC capture script (can be deleted) |
| `capture-add-save.mjs` | 🗑️ Temp | RPC capture script (can be deleted) |
| `capture-add-fill.mjs` | 🗑️ Temp | RPC capture script (can be deleted) |
| `capture-form.mjs` | 🗑️ Temp | DOM debug script (can be deleted) |
| `capture-add-pub.mjs` | 🗑️ Temp | RPC capture script (can be deleted) |
| `capture-form-dom.mjs` | 🗑️ Temp | Form DOM capture (can be deleted) |
| `debug-page.mjs` | 🗑️ Temp | Page debug script (can be deleted) |
| `debug-labels.mjs` | 🗑️ Temp | Label mapping debug (can be deleted) |
| `src/indicadores-generales-cmd.js` | ✅ Complete | Generic free-text section via `GenericService` |
