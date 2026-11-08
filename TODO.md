# CVN CLI — TODO

## High Priority


### 2. Direct GWT-RPC calls (replace Playwright) ✅

Currently every command launches a headless browser (~2-3s overhead). Direct HTTP calls are ~0.6s (9x faster).

- [x] Reverse-engineer the full GWT-RPC response format for `getResultadosForIdentifyControl`
  - [x] Capture the full response (8469 bytes)
  - [x] Map string table positions to field names (bidirectional heuristic)
  - [x] Document the response format: //OK[data, [stringTable], version, flags]
- [x] Implement a GWT-RPC response parser in `src/gwt-rpc.js`
  - [x] Parse `//OK[...stringTable...]` format and extract string table
  - [x] Handle string references, type signatures, and field codes
  - [x] Extract identification field values from string table adjacency
- [x] Capture all RPC service strong-name hashes (they change per GWT deployment)
  - `LoginService`: `CBE9B3048C5FA9C4C4EB01562FD49499` ✅
  - `EditControlService`: `D0C552E0CC6DA7B4B5A359EC42C6C364` ✅
  - `MenuControlService`: `7D6B9761433978940A36CF208320A160` ✅
  - `DataGridControlService`: need to capture
- [x] Capture the GWT permutation hash (changes per deployment)
  - Current: `51944CA4CC9DFBB76FE6AF3C497256EE`
  - Add auto-detection: fetch `gwtappbase.nocache.js` and extract the permutation
- [x] Direct `fetch()` calls via `src/rpc-client.js` using exact captured payload templates
- [x] Keep Playwright as fallback (omit `--direct` flag to use browser mode)

`fechaNacimiento` is decoded from its serialized `CvnDateDayMonthYearId`
payload and returned in `dd/mm/yyyy` format in direct mode.

- Handle string references, null values, and nested objects
- [ ] Capture all RPC service strong-name hashes (they change per GWT deployment)
  - `LoginService`: `CBE9B3048C5FA9C4C4EB01562FD49499` ✅
  - `EditControlService`: `D0C552E0CC6DA7B4B5A359EC42C6C364` ✅
  - `MenuControlService`: `7D6B9761433978940A36CF208320A160` ✅
  - `DataGridControlService`: need to capture
- [ ] Capture the GWT permutation hash (changes per deployment)
  - Current: `51944CA4CC9DFBB76FE6AF3C497256EE`
  - Add auto-detection: fetch `gwtappbase.nocache.js` and extract the permutation
- [ ] Replace Playwright scraper with direct `fetch()` calls in `src/rpc-client.js`
- [ ] Keep Playwright as fallback (`--browser` flag) for when GWT-RPC format changes

### 3. `--fill` command: populate CVN from a data file

- [ ] Define a YAML/JSON schema for CVN data (`cvn-data.yml`)
- [ ] Implement `cvn-cli --fill cvn-data.yml` that:
  - Launches browser with cookies
  - Navigates to each section
  - Fills form fields via Playwright `page.fill()` / `page.selectOption()`
  - Clicks "Guardar" button
  - Handles validation errors
- [ ] Support incremental fill: only update sections that changed
- [ ] Template: generate a sample `cvn-data.yml` from current CVN data (`cvn-cli --export > cvn-data.yml`)

## Medium Priority

### 4. Multi-section data extraction

Identification and professional situation are implemented. Add commands for the remaining CVN sections:

- [x] `cvn-cli --situacion --direct` — Situación profesional (summary, current position, previous positions)
- [x] `cvn-cli --formacion --direct` — Selected degrees, doctorates, languages, and teacher-training courses
- [x] `cvn-cli --docente --direct` — Selected teaching activity, publications, projects, and merits
- [x] `cvn-cli --experiencia-cientifica --direct` — Populated scientific and technological experience sections
- [ ] `cvn-cli --cientifica` — Actividad científica y tecnológica (publications, projects, patents)
- [ ] `cvn-cli --all` — Export all sections as JSON

### 5. DataGrid scraping for tabular data

Many CVN sections use GWT DataGrid (tables with pagination). Need a generic scraper:

- [ ] Understand `DataGridControlService.beansPorPagina` RPC call
- [ ] Implement pagination: click "next page", wait for load, scrape rows
- [ ] Handle sortable/filterable columns
- [ ] Export as CSV or JSON array

### 6. Configuration management

- [x] Support `.env` file loading (use `dotenv` package)
- [x] Support `~/.cvn-cli/cookies.json` for persistent cookie caching
- [ ] Add `cvn-cli --config` command to view/edit settings
- [ ] Support multiple profiles (personal + institutional CVN accounts)

### 7. Session management

- [x] Detect expired sessions and provide clear error messages (via `checkCookieExpiry()`)
- [ ] Auto-detect when `JSESSIONID` has changed (server restart) vs `CVN_NODE` (load balancer rebalance)
- [ ] Session keep-alive: periodically ping `LoginService.getRol` to prevent timeout

## Low Priority

### 8. Export formats

- [ ] `cvn-cli --export --format pdf` — Generate a PDF CV from the data
- [ ] `cvn-cli --export --format markdown` — Markdown CV
- [ ] `cvn-cli --export --format html` — HTML CV (styled)
- [ ] `cvn-cli --diff` — Compare current CVN with local data file, show changes

### 9. Testing

- [ ] Unit tests for GWT-RPC serializer/parser
- [ ] Integration tests with mock CVN server
- [ ] E2E tests with Playwright (require valid cookies — use CI secrets)
- [ ] Test DOM extraction against different CVN editor versions

### 10. Distribution

- [ ] Publish to npm as `cvn-cli` (or similar)
- [ ] Add `npx cvn-cli --profile` support
- [ ] Homebrew formula for macOS
- [ ] CI/CD: GitHub Actions for testing and publishing

### 11. GWT-RPC format changes detector

- [ ] On each run, compare the GWT permutation hash with the cached one
- [ ] If changed, warn the user that strong-name hashes may be outdated
- [ ] Auto-update strong-name hashes by parsing `gwtappbase.nocache.js`

## Research Notes

### GWT-RPC response format (partial understanding)

```
//OK[valueCount, typeRef1, typeRef2, ..., serializedValues...]
```

- `valueCount`: total number of serialized values
- Type refs: integers referencing the type signature table
- `-1` = null reference
- Negative numbers = string references (indexed from the end)
- Positive numbers = inline values (ints, booleans)
- Strings are stored in a separate string table within the response

### CVN editor URL structure

- Base: `https://editor.cvn.fecyt.es/editor/cvn.html?locale=spa`
- Sections are URL hash fragments: `#IDENTIFICACION`, `#SITUACION_PROFESIONAL`, etc.
- GWT app base: `https://editor.cvn.fecyt.es/editor/gwtappbase/`
- RPC endpoints: `{service}.rpc` under the app base

### Known GWT type signatures (from captured traffic)

- `java.lang.String/2004016611`
- `java.lang.Boolean/476441737`
- `es.fecyt.cvn.editor.presentacion.menuControl.shared.CapituladoPagina/312049866`
- `es.fecyt.cvn.editor.presentacion.autentificacion.shared.MessagesAuthenticationType/727774853`
