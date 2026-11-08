# CVN CLI — Debugging Guide

Tips and lessons learned from debugging the CVN editor's GWT-RPC protocol and browser automation.

---

## 1. Slow-Motion Scripting with `readline` Pause

When debugging the CVN editor browser automation, the most effective approach is a **slow-motion script** that pauses at each key step, letting you inspect the browser state before proceeding.

### Pattern

```js
import { createInterface } from "readline";
const rl = createInterface({ input: process.stdin, output: process.stdout });
function pause(msg = "Press ENTER to continue...") {
  return new Promise((resolve) =>
    rl.question(`\n⏸️  ${msg}\n`, () => resolve()),
  );
}
```

### Why it works

- CVN is a **GWT app** that loads asynchronously. Fixed `waitForTimeout()` calls are unreliable — sometimes 8s is enough, sometimes it needs 15s.
- The browser automation involves **multiple fragile steps**: navigation, form filling, clicking specific buttons. Pausing lets you verify each step succeeded before the next one runs.
- You can **take screenshots** at any pause point and send them for analysis.
- When a step fails (wrong button clicked, field not found), you can see exactly what happened instead of the script blindly continuing.

### Key pause points for publication automation

```
1. After GWT app loads           → Verify user menu is visible
2. After navigating to section   → Verify the section loaded
3. After clicking Añadir         → Verify the form opened
4. After filling main form       → Scroll down, check all fields
5. After filling author fields   → Verify inputs have values
6. Before clicking author Añadir → Verify you're targeting the right button
7. After adding authors          → Verify authors appear in the table
8. Before clicking Guardar       → Verify no validation errors
9. After saving                  → Check capture results
```

### Don't close the browser automatically

```js
// At the end of the script:
await page.waitForTimeout(10000); // Keep browser open for inspection
await browser.close();
```

This lets you see the final state (validation errors, success messages, etc.) before the browser closes.

---

## 2. The Multiple "Guardar" Buttons Problem

The CVN editor page has **many "Guardar" buttons** — one per section toolbar AND one per open form. The exact count depends on how many sections are visible and how many forms are open.

### How many Guardar buttons are there?

For the "Actividad científica → Publicaciones" page with a form open, there are typically **at least 3-4 Guardar buttons**:

| Button                 | Location                                                      | What it does                                                              |
| ---------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Toolbar Guardar #1     | Top of page, section toolbar                                  | Saves the entire section                                                  |
| **Form-level Guardar** | Inside the publication form, below "Autor de correspondencia" | **This is the one you want** — saves the publication via `persistirBeans` |
| Toolbar Guardar #2     | Below "Más campos" / "Resultados relevantes"                  | Belongs to the next subsection's toolbar                                  |
| Toolbar Guardar #3+    | Bottom of page or further down                                | Belongs to other sections                                                 |

**⚠️ The exact number varies** depending on which sections are expanded and which forms are open. Never assume a fixed count.

### How to target the correct Guardar

**Strategy: Find the Guardar closest to "Autor de correspondencia"**

```js
const gr = await page.evaluate(() => {
  // Find "Autor de correspondencia" label position
  const labels = document.querySelectorAll(".gwt-Label, .label-titulo");
  let autorY = null;
  for (const l of labels) {
    if (l.textContent?.trim() === "Autor de correspondencia") {
      autorY = l.getBoundingClientRect().y;
      break;
    }
  }

  // Find Guardar buttons within 300px below it
  const btns = Array.from(document.querySelectorAll("button, a"));
  const guardarBtns = [];
  for (const b of btns) {
    if (b.textContent?.trim() === "Guardar") {
      const r = b.getBoundingClientRect();
      if (
        r.width > 0 &&
        r.height > 0 &&
        r.y > 0 &&
        autorY !== null &&
        r.y > autorY - 100 &&
        r.y < autorY + 300
      ) {
        guardarBtns.push({ el: b, y: r.y });
      }
    }
  }

  // Pick the FIRST one (closest to "Autor de correspondencia")
  guardarBtns.sort((a, b) => a.y - b.y);
  if (guardarBtns.length > 0) {
    guardarBtns[0].el.scrollIntoView({ block: "center" });
    guardarBtns[0].el.click();
    return { clicked: true, y: Math.round(guardarBtns[0].y) };
  }
  return { clicked: false };
});
```

### Alternative strategy: Find Guardar within the form's fieldset

If the "Autor de correspondencia" approach is unreliable, find the Guardar that is a descendant of the same container as the form fields:

```js
const gr = await page.evaluate(() => {
  // Find the fieldset or container that holds the publication form
  const forms = document.querySelectorAll('fieldset, [class*="captionPanel"]');
  for (const form of forms) {
    const guardar = form.querySelector("button, a");
    // Check if any child has "Guardar" text
    const btns = form.querySelectorAll("button, a");
    for (const b of btns) {
      if (b.textContent?.trim() === "Guardar") {
        const r = b.getBoundingClientRect();
        if (r.width > 0 && r.y > 0) {
          b.scrollIntoView({ block: "center" });
          b.click();
          return { clicked: true };
        }
      }
    }
  }
  return { clicked: false };
});
```

### Wrong strategies that fail

- **"Pick the lowest Guardar"** → May belong to a section far below the current one
- **"Pick the first Guardar in DOM"** → May be the toolbar button (off-screen)
- **`text=Guardar.first()`** → Hits the toolbar button
- **Any Guardar with `y < 0`** → Off-screen, belongs to another section
- **"Pick Guardar #N"** → The index changes depending on page state

---

## 3. Headless Playwright Cannot Load GWT App

**Problem**: `chromium.launch({ headless: true })` fails to load the CVN GWT app. The selector `text=Actividad científica y tecnológica` times out after 15-30s.

**Root cause**: The GWT app requires a full browser environment. Headless Chromium may be missing certain APIs or the GWT bootstrap detects headless mode and behaves differently.

**Workarounds**:

1. **Use `headless: false`** — Always works, but opens a visible browser window
2. **Use MCP Playwright browser tools** — These work even in headless mode (they use a different browser instance)
3. **Use direct RPC mode** — Bypasses the browser entirely for read operations

**For debugging**: Always use `headless: false` with `slowMo: 100` so you can see what's happening.

---

## 4. Author Section "Añadir" Button

The CVN author section has its own **"Añadir" button** that is DIFFERENT from the main "Añadir" button that opens a new publication form.

### What it looks like

- **`img` element** with `src="img/anadir.png"` and `title="Añadir"`
- Located to the **right of the author input fields** (x > 800)
- Also has a **`.linkLabel`** element with text "Añadir" next to it

### How to find the correct one

The page has MANY `anadir.png` images (one per row in existing publication tables, one per section). The author section's button is the one **closest in Y to the visible "Nombre" input field**:

```js
const clickResult = await page.evaluate(() => {
  // Find the Y position of the visible "Nombre" input in the author section
  const inputs = Array.from(
    document.querySelectorAll(
      'input.gwt-TextBox, input.longTextBox, input[type="text"]',
    ),
  );
  let authorInputY = null;
  for (const inp of inputs) {
    if (!inp.offsetParent) continue;
    const r = inp.getBoundingClientRect();
    if (r.y < 50 || r.y > window.innerHeight - 50) continue; // must be visible
    let parent = inp.parentElement;
    for (let i = 0; i < 10 && parent; i++) {
      for (const l of parent.querySelectorAll(".gwt-Label")) {
        if (l.textContent?.trim() === "Nombre") {
          authorInputY = r.y;
          break;
        }
      }
      if (authorInputY !== null) break;
      parent = parent.parentElement;
    }
    if (authorInputY !== null) break;
  }
  if (authorInputY === null)
    return { clicked: false, error: "inputs not visible" };

  // Find closest anadir.png to the right of the inputs
  const imgs = Array.from(document.querySelectorAll("img"));
  let bestImg = null,
    bestDist = Infinity;
  for (const img of imgs) {
    if (!(img.src || "").includes("anadir.png")) continue;
    const r = img.getBoundingClientRect();
    if (r.width === 0 || r.y < 0 || r.y > window.innerHeight) continue;
    const dist = Math.abs(r.y - authorInputY);
    if (r.x > 800 && dist < bestDist) {
      bestDist = dist;
      bestImg = img;
    }
  }
  if (bestImg) {
    bestImg.click();
    return { clicked: true };
  }
  return { clicked: false };
});
```

### Critical: Scroll to the author section first

The author input fields may be **off-screen** (negative Y coordinates) if the form is long. Always scroll to the "Autores/as (p. o. de firma)" label before filling fields or clicking Añadir:

```js
await page.evaluate((text) => {
  const labels = document.querySelectorAll(".gwt-Label, .label-titulo, legend");
  for (const l of labels) {
    if (l.textContent?.trim() === text) {
      l.scrollIntoView({ block: "center" });
      return true;
    }
  }
  return false;
}, "Autores/as (p. o. de firma)");
await page.waitForTimeout(1000);
```

### Wait longer after filling GWT TextBox fields

The GWT TextBox widgets process `change` events asynchronously. After filling a field, wait **at least 500ms** before clicking the Añadir button. Otherwise `$getValueOrThrow()` in the Añadir handler may read stale values.

---

## 5. "Nº total de autores" Validation

The publication form has a hidden field **"Nº total de autores"** under "Más campos". If this field's value doesn't match the actual number of authors in the table, the form shows a validation error:

> "Error: Se han introducido menos autores/as que el valor de autores en 'Nº total de autores'."

### Fix

Always click "Más campos" first to reveal this field, then set it to match the number of authors you'll add:

```js
// Expand additional fields
await page.locator("text=Más campos").first().click({ timeout: 3000 });
await page.waitForTimeout(2000);

// Set total author count
await fill("Nº total de autores", String(numAuthors));
```

### Silent validation block: Guardar does not fire `persistirBeans`

For edit-mode publication saves, the CVN editor can block `Guardar` entirely on
the client side. In that case **no `persistirBeans` request is sent at all**:
there may be no dialog, no visible field-level error, and no `//EX` response to
inspect.

This happened live for `--publicaciones --add-impacto` on publication item
`100018` ("Synthetic publication example"). The impacto add-form fields were all
filled correctly, including the Categoría SuggestBox, but `Guardar` emitted zero
RPCs because three parent publication fields under "Más campos" were empty:

| Field                 | Required value source                                      |
| --------------------- | ---------------------------------------------------------- |
| Posición de firma     | 1-based order of the CV owner in the publication authors   |
| Nº total de autores   | Number of authors in the publication author table          |
| Grado de contribución | CVN participation code, commonly `"070"` for journal paper |

After filling `Posición de firma=2`, `Nº total de autores=2`, and
`Grado de contribución=070`, the same Guardar click emitted `persistirBeans`
targeting itemId `100018` and the raw detail response contained the impacto
values (`3.058`, `HEALTH CARE...`).

### Debug checklist for this failure mode

1. Attach a request listener before clicking Guardar and count `persistirBeans`.
2. If count is `0`, expand "Más campos" and dump visible label/widget pairs.
3. Check the parent publication fields above before blaming the impacto sub-form.
4. Verify persistence with the raw detail response string, not only the parsed
   `detail.impacto` field, because that parser is not reliable for every record.

---

## 6. String Table Validation — Two Valid Formats

The `persistirBeans` endpoint for publicaciones accepts **two different payload formats**:

### Format 1: No authors (29 entries)

- Entries [26-29] = `"1"`, `"2"`, `"3"`, `"4"` (CvnStringId placeholders)
- Data stream autores tokens: `26 | 0 | 23 | 27 | 0 | 28 | -1 | 0 | 10 | 0`

### Format 2: With authors (40 entries for 2 authors)

- Entry [29] = `CvnAuthorIdBean/907127844` (replaces old `"1"`)
- Entry [30] = `CvnFamilyNameIdBean/3486228892` (replaces old `"2"`)
- Entries [31+] = Author data strings

**Critical**: You cannot mix the two formats. If [26-29] contain `"1","2","3","4"`, the server expects exactly 29 entries. If [29] contains a type signature, the server expects the extended format.

**Why earlier tests failed**: We appended entries after position 29 while keeping `"1","2","3","4"` at [26-29]. The server saw the simple format markers but found extra entries → HTTP 500.

---

## 7. Network Capture Techniques

### Intercepting GWT-RPC requests

```js
page.on("request", (req) => {
  const body = req.postData() || "";
  if (body.includes("persistirBeans")) {
    console.log(
      `Captured! ${body.length} chars, ${body.split("|").length} tokens`,
    );
    writeFileSync("./captures/payload.txt", body);
  }
});
page.on("response", async (res) => {
  const body = res.request().postData() || "";
  if (body.includes("persistirBeans")) {
    const resp = await res.text();
    console.log(`Response: ${resp}`);
    writeFileSync("./captures/response.txt", resp);
  }
});
```

### Attaching listeners BEFORE navigation

The listener must be attached **before** `page.goto()` to avoid missing requests that fire during page load.

### Using XHR override for in-page capture

If `page.on('request')` doesn't work (e.g., for requests that fire before the listener is attached), inject an XHR override:

```js
await page.addInitScript(() => {
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (body) {
    if (body?.includes("persistirBeans")) {
      window.__captured = body;
    }
    return origSend.call(this, body);
  };
});
```

---

## 8. GWT App Loading Detection

Don't use fixed timeouts. Instead, wait for specific elements:

```js
// Wait for user menu (reliable indicator that GWT is loaded)
await page.waitForSelector("text=Persona de Ejemplo", { timeout: 45000 });

// Alternative: wait for the menubar
await page.waitForSelector("[role='menubar']", { timeout: 30000 });
```

If both fail, dump the page for debugging:

```js
writeFileSync("./captures/page_dump.html", await page.content());
```

---

## 9. Field Filling — GWT TextBox Event Requirements

GWT TextBox widgets require **native DOM events** to register value changes. Just setting `.value` is not enough.

### Required event sequence

```js
const el = inputElement;
const proto = Object.getPrototypeOf(el);
const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

// Set value using prototype setter (bypasses GWT's read-only wrapper)
if (setter) setter.call(el, String(value));
else el.value = String(value);

// Fire events in order
el.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
el.dispatchEvent(new Event("change", { bubbles: true, cancelable: true }));
el.blur();
el.dispatchEvent(new Event("blur", { bubbles: true, cancelable: true }));
```

### Label-to-widget pairing

GWT lays out forms as tables where labels (`.gwt-Label`) appear in document order immediately before their widgets. Pair them by walking the DOM in order:

```js
const nodes = document.querySelectorAll(
  '.gwt-Label, .label-titulo, legend, input.gwt-TextBox, input.longTextBox, input[type="text"]',
);
const pairs = [];
let lastLabel = null;
for (const n of nodes) {
  if (n.matches(".gwt-Label, .label-titulo, legend")) {
    const t = n.textContent?.trim();
    if (t) lastLabel = t;
  } else if (n.offsetParent && !n.disabled) {
    pairs.push({ label: lastLabel, el: n });
  }
}
// Now find by label: pairs.find(p => p.label === 'Nombre')
```

### "Final" page field issue

The "Final" field in the "Página inicial-final" group may not be found by the standard label pairing because the legend text "Página inicial-final" appears before BOTH "Inicial" and "Final" inputs. Use partial/broader label matching as fallback:

```js
// Fallback: match by last word of label
if (exactMatch.length === 0) {
  const kw = labelText.toLowerCase().split(" ").pop(); // "final"
  matches = pairs.filter((p) => p.label?.toLowerCase().includes(kw));
}
```

---

## 10. Cookie Management

### Extraction

```bash
node src/cli.js --auth
```

Extracts cookies from Chrome's SQLite database (macOS Keychain for decryption). Cached to `~/.cvn-cli/cookies.json`.

### Session expiry

- **JSESSIONID**: Session cookie, expires when browser closes or server invalidates it
- **CVN_NODE**: Persistent cookie with long expiry (sticky session for load balancer)
- If direct RPC returns HTTP 403, run `--auth` again to refresh

### Injecting into Playwright

```js
await context.addCookies([
  {
    name: "CVN_NODE",
    value: cvnNode,
    domain: "editor.cvn.fecyt.es",
    path: "/",
    secure: true,
    sameSite: "Lax",
  },
  {
    name: "JSESSIONID",
    value: jsessionid,
    domain: "editor.cvn.fecyt.es",
    path: "/editor/",
    secure: true,
    httpOnly: true,
    sameSite: "Lax",
  },
]);
```

### MCP Playwright cookie injection

The MCP browser is a separate instance. Set cookies via `document.cookie`:

```js
await browser_evaluate(`
  document.cookie = "CVN_NODE=xxx; path=/; domain=.fecyt.es";
  document.cookie = "JSESSIONID=yyy; path=/; domain=.fecyt.es";
`);
```

---

## 11. DOI Lookup for Test Data

Use a real DOI to get valid metadata:

```bash
node src/cli.js --publicaciones --add --doi "10.3390/su16083098"
```

This fetches metadata from Crossref and fills the form automatically.

---

## 12. Quick Reference: CVN Section Codes

| Section             | Code              |
| ------------------- | ----------------- |
| Publicaciones       | `060.010.010.000` |
| Congresos           | `060.010.020.000` |
| Identificación      | `000.010.000.000` |
| Comités científicos | `060.020.010.000` |
| Organización I+D+i  | `060.020.030.000` |

### Publication field codes

| Field                 | Code                              | Bean type    |
| --------------------- | --------------------------------- | ------------ |
| Tipo                  | `060.010.010.140`                 | CvnStringId  |
| Título                | `060.010.010.030`                 | CvnStringId  |
| Tipo de soporte       | `060.010.010.070`                 | CvnStringId  |
| Nombre                | `060.010.010.210`                 | CvnStringId  |
| Editorial             | `060.010.010.100`                 | CvnStringId  |
| Volumen               | `060.010.010.080`                 | CvnVolumeId |
| Páginas               | `060.010.010.090`                 | CvnPageId    |
| Autores               | `060.010.010.090`                 | CvnAuthorIdBean |
| Posición de firma     | `060.010.010.050`                 | CvnDoubleId  |
| Nº total de autores   | `060.010.010.380`                 | CvnDoubleId  |
| Grado de contribución | `060.010.010.060`                 | CvnStringId  |

> **Correction (2026-06-24):** earlier docs mislabeled `060.010.010.380` as
> "Grado de contribución". It is actually **Nº total de autores**. The real
> Grado de contribución is `060.010.010.060` (a `CvnStringId` whose value is a
> code, e.g. `"070"` = first option). Posición de firma is `060.010.010.050`
> (a `CvnDoubleId` holding the 1-based signing position).

---

## 13. GWT Type Signatures Reference

| Type                  | Strong-name Hash |
| --------------------- | ---------------- |
| CvnAuthorIdBean       | `907127844`      |
| CvnFamilyNameIdBean   | `3486228892`     |
| CvnStringId           | `2799280168`     |
| CvnItemIdBean         | `947993022`      |
| CvnVolumeIdBean       | `2561627846`     |
| CvnPageIdBean         | `3166404523`     |
| CvnDateMonthYearId    | `772010615`      |
| CvnDoubleId           | `1593671761`     |
| AutoPersistantHashSet | `194899502`      |
| java.lang.Integer     | `3438268394`     |
| java.lang.Boolean     | `476441737`      |
| java.lang.Double      | `858496421`      |

To find a new type hash: download `https://editor.cvn.fecyt.es/editor/gwtappbase/51944CA4CC9DFBB76FE6AF3C497256EE.cache.js` and search for the class name with `/`.
