# CVN CLI — Copilot Instructions

This is a Node.js CLI that automates the FECYT CVN Editor (a Spanish academic CV platform at `https://editor.cvn.fecyt.es`). The CVN editor is a **GWT (Google Web Toolkit)** application with a custom binary serialization protocol called **GWT-RPC** — there is no REST API.

## Build & Test

```bash
npm install          # install dependencies
node src/cli.js ...  # run (ESM, no build step)
npm test             # run tests (node --test src/__tests__/*.test.js)
```

Node ≥18 required. All source is ESM (`"type": "module"` in package.json). No TypeScript, no transpilation.

## Architecture

```
src/
├── cli.js              # CLI entry point (commander.js)
├── config.js           # GWT strong-name hashes, service URLs, permutation hash
├── auth.js             # Chrome cookie auto-extraction (SQLite + macOS Keychain)
├── gwt-rpc.js          # GWT-RPC response parsers (reverse-order token stream)
├── rpc-client.js       # Direct RPC client (fetch() without browser)
├── scraper.js          # Playwright browser fallback for DOM scraping
├── profile.js          # --profile command
├── publicaciones.js    # --publicaciones browser scraper
├── publicaciones-cmd.js# --publicaciones command (routes direct/browser)
├── congresos.js        # --congresos browser scraper
└── congresos-cmd.js    # --congresos command (routes direct/browser)
```

**Two modes of operation:**

| Mode           | Flag        | Speed | How                                                                                                                                            |
| -------------- | ----------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| **Direct RPC** | `--direct`  | ~0.5s | `fetch()` with exact GWT-RPC pipe-delimited payloads. Parses the serialized token stream in **reverse order** to extract Java HashMap records. |
| **Browser**    | _(default)_ | ~5s   | Playwright launches headless Chromium, injects session cookies, navigates CVN sections, scrapes DOM tables.                                    |

When adding a new feature, **always implement both modes**: direct RPC first (fast path), then browser fallback (slow path).

## GWT-RPC Protocol (critical for `--direct` mode)

All direct-mode commands need these things done in this exact order. Details in [`gwt-rpc.md`](gwt-rpc.md).

### Request format

Pipe-delimited payload: `VERSION|FLAGS|STR_COUNT|MODULE_BASE|STRONG_NAME|SERVICE|METHOD|...strings...|PARAM_COUNT|TYPE_IDX...|VALUES...|`

Template in `src/rpc-client.js` using constants from `src/config.js`:

```js
`7|0|8|${GWT.MODULE_BASE}|${GWT.STRONG_NAMES.XService}|${GWT.SERVICES.XService}|methodName|...|${GWT.PAGE_SIZE_ALL}|`;
```

### Response format

`//OK[token, token, ..., ["string1","string2",...], version, flags]`

**⚠️ The serialized token stream must be read in REVERSE order.** Tokens are 1-based references into the string table. Negative tokens are back-references to previously seen objects. Zero means null. The parser finds HashMap type tokens (positive, pointing to `java.util.HashMap/...` in the string table) and extracts entries.

### Adding a new CVN section (`--direct`)

Pattern to follow (see `src/rpc-client.js` → `getCongresos()` / `getPublicaciones()` / `getProfile()`):

1. **Find the section code**: run `node sweep.mjs` to sweep candidate codes via `DataGridControlService.beansPorPagina`. The root label is at `stringTable[length - 2]` (second-to-last entry; the last entry is always the section code itself).
2. **Identify field codes**: the response string table contains field descriptors with codes like `060.010.020.100`. Map these to human-readable field names by looking at adjacent descriptor labels.
3. **Find HashMap type token dynamically**: `java.util.HashMap/...` may be at a different string table index in each section. Search for it: `const HASHMAP = st.findIndex(s => s.startsWith("java.util.HashMap")) + 1;`
4. **Add a parser** in `src/gwt-rpc.js`: export a `parseXResponse(body)` function. Parse backward, extract HashMap entries, map field codes to values.
5. **Add payload + public function** in `src/rpc-client.js`: `getXPayload()` and `getX({cvnNode, jsessionid})`.
6. **Wire into CLI** in `src/cli.js`: add commander option and action handler.

### Adding a browser-mode fallback

Use Playwright `page.$$eval("table tr")` to scrape the DataGrid. Accept cookies if a cookie banner appears (`#onetrust-accept-btn-handler`). See `src/congresos.js` for the cleanest recent example.

## Authentication

Cookies are auto-extracted from Chrome's local SQLite database via `--auth`. The two required cookies: `CVN_NODE` (load balancer sticky-session) and `JSESSIONID` (Java session). Cached to `~/.cvn-cli/cookies.json`.

Commands resolve cookies in this order: env vars (`CVN_NODE`/`CVN_JSESSIONID`) → cached file → auto-extraction from Chrome.

## Code Conventions

- **ESM only**: `import`/`export`, no `require()`. File extension `.js`.
- **Async/await** everywhere for I/O.
- **No classes** — plain functions and modules.
- **Parsers return arrays of plain objects**: `[{field1, field2, ...}, ...]`.
- **CLI output**: Use `cli-table3`-style formatting with box-drawing chars for terminal display. JSON with `--json` flag.
- **Error handling**: Check `resp.ok` and `resp.status` on fetch. 403 = session expired. GWT errors come as `//EX[...]` with HTTP 200.
- **No .env files needed** — cookie extraction is automatic on macOS via Chrome + Keychain.

## Known Sections

| Section             | Code              | Records | Direct RPC                | CLI Flag                   |
| ------------------- | ----------------- | ------- | ------------------------- | -------------------------- |
| Identificación      | `000.010.000.000` | 1       | ✅ EditControlService     | `--profile --direct`       |
| Publicaciones       | `060.010.010.000` | 33      | ✅ DataGridControlService | `--publicaciones --direct` |
| Congresos           | `060.010.020.000` | 25      | ✅ Read and add            | `--congresos --direct` / `--add` |
| Comités científicos | `060.020.010.000` | ?       | ❌                        | —                          |
| Organización I+D+i  | `060.020.030.000` | ?       | ❌                        | —                          |
| All other sections  | various           | ?       | ❌                        | —                          |

## Key Constraints

- **Never commit cookies, tokens, or session data.** The `~/.cvn-cli/cookies.json` file is gitignored.
- **Strong-name hashes change on CVN redeployment.** They live in `src/config.js` under `GWT.STRONG_NAMES`. When they break, recapture from browser traffic or `gwtappbase.nocache.js`.
- **Page size `-1` means "all records"** in `DataGridControlService.beansPorPagina`. Always use it.
- **The string table is deduplicated** — never scan it sequentially for records. Always parse the token stream.
- **`java.util.HashMap` presence in the string table = data rows present.** If absent, the response is descriptor-only (no records).
- **Direct RPC testing requires an active CVN session in Chrome.** Run `cvn-cli --auth` first if you get 403s.
