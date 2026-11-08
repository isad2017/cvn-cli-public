/**
 * Reusable Playwright helpers for CVN capture scripts.
 *
 * Uses a PERSISTENT browser context (launchPersistentContext) so that the CVN
 * login session survives across runs. The first run opens a login page where
 * you log in manually; subsequent runs reuse the saved profile and cookies —
 * no more extracting/refreshing cookies for every capture.
 *
 * Usage in a capture script:
 *
 *   import {
 *     launchCaptureSession,
 *     fillOneField,
 *     prompt,
 *   } from "./src/capture-helpers.js";
 *
 *   const { context, page } = await launchCaptureSession({ headless: false });
 *   try {
 *     // ... navigate, fill, capture ...
 *     await prompt("done");
 *   } finally {
 *     await context.close();
 *   }
 */

import { chromium } from "playwright";
import {
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  closeSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { join } from "path";
import * as readline from "readline";

const CVN_EDITOR_URL = "https://editor.cvn.fecyt.es/editor/";

/** Persistent profile directory — login state lives here across runs. */
export const PROFILE_DIR = join(homedir(), ".cvn-cli", "playwright-profile");

/**
 * Wait for the user to press ENTER in the terminal. Used to pause interactive
 * capture scripts between steps so the user can watch / intervene.
 */
export function prompt(msg) {
  console.log("\n⏸️  " + msg);
  const buf = Buffer.alloc(1);
  try {
    const fd = openSync("/dev/tty", "r");
    readSync(fd, buf, 0, 1, null);
    closeSync(fd);
  } catch {
    // Fallback if /dev/tty not available
  }
}

/**
 * Fill a single CVN form field by label text.
 *
 * The CVN form is a table where each field's .gwt-Label appears immediately
 * before its widget. We pair them in document order and dispatch native
 * input/change/blur events so GWT commits the value to its bound bean.
 *
 * @param {import("playwright").Page} page
 * @param {object} opts
 * @param {string} opts.labelText - Label text to match (substring, case-insensitive)
 * @param {string} [opts.val] - Value to set / option text to match
 * @param {string} [opts.code] - For selects: match by <option value>
 * @param {"text"|"select"} [opts.kind="text"]
 * @param {number} [opts.occurrence=0] - Which matching widget to pick (0-based)
 * @returns {Promise<object>} { ok, ... } result
 */
export async function fillOneField(
  page,
  { labelText, val, code, kind = "text", occurrence = 0 },
) {
  return page.evaluate(
    ({ labelText, val, code, kind, occurrence }) => {
      const norm = (s) => (s || "").trim().replace(/\s+/g, " ");
      const LABEL_SEL = ".gwt-Label, .label-titulo, legend";
      const WIDGET_SEL =
        "select.editableElement, select.gwt-ListBox, input.gwt-TextBox, input.longTextBox, input.shortNumberTextBox, input.suggestTextBox, input[type='text']";
      const nodes = Array.from(
        document.querySelectorAll(`${LABEL_SEL}, ${WIDGET_SEL}`),
      );
      const pairs = [];
      let lastLabel = null;
      for (const n of nodes) {
        if (n.matches(LABEL_SEL)) {
          const t = norm(n.textContent);
          if (t) lastLabel = t;
        } else if (n.offsetParent && !n.disabled) {
          pairs.push({ label: lastLabel, el: n });
        }
      }
      const wantSelect = kind === "select";
      const matches = pairs.filter(
        (p) =>
          p.label &&
          p.label.toLowerCase().includes(labelText.toLowerCase()) &&
          (wantSelect ? p.el.tagName === "SELECT" : p.el.tagName === "INPUT"),
      );
      const picked = matches[occurrence] || matches[0];
      if (!picked)
        return { ok: false, reason: "no-widget", matches: matches.length };
      const el = picked.el;
      const fire = (type) =>
        el.dispatchEvent(new Event(type, { bubbles: true }));
      el.focus();
      fire("focus");
      if (kind === "select") {
        const opts = Array.from(el.options);
        const lc = (val || "").toLowerCase();
        let idx = -1;
        if (code) idx = opts.findIndex((o) => o.value === code);
        if (idx < 0 && val)
          idx = opts.findIndex((o) =>
            norm(o.textContent).toLowerCase().includes(lc),
          );
        if (idx < 0)
          return {
            ok: false,
            reason: "no-option",
            opts: opts.map((o) => o.value + "=" + o.textContent.slice(0, 40)),
          };
        el.selectedIndex = idx;
        el.value = opts[idx].value;
        fire("input");
        fire("change");
        el.blur();
        fire("blur");
        return {
          ok: true,
          chosen: norm(opts[idx].textContent),
          chosenValue: opts[idx].value,
        };
      } else {
        const proto = Object.getPrototypeOf(el);
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, String(val));
        else el.value = String(val);
        fire("input");
        fire("change");
        el.blur();
        fire("blur");
        return { ok: true, set: el.value };
      }
    },
    { labelText, val, code, kind, occurrence },
  );
}

/**
 * Check whether the current page is logged into CVN (GWT app loaded to a
 * known section hash). When logged out, CVN redirects to a FECYT login page
 * and there's no hash like #HOME / #ENTRADA / #IDMAIN.
 *
 * @param {import("playwright").Page} page
 * @returns {Promise<boolean>}
 */
async function isLoggedIn(page) {
  const hash = await page.evaluate(() => location.hash).catch(() => "");
  return /#(HOME|ENTRADA|IDMAIN)/.test(hash);
}

/**
 * Launch a PERSISTENT browser context for CVN capture scripts.
 *
 * - On first run: navigates to the editor, detects the logged-out state,
 *   and waits for you to complete the FECYT login manually (the browser is
 *   visible). The session is then saved in PROFILE_DIR.
 * - On subsequent runs: reuses the saved profile, so you're already logged in.
 *
 * @param {object} [opts]
 * @param {boolean} [opts.headless=false] - Keep false so login is possible.
 * @param {number} [opts.slowMo=0]
 * @param {string} [opts.profileDir=PROFILE_DIR] - Override the profile dir.
 * @returns {Promise<{context: import("playwright").BrowserContext, page: import("playwright").Page}>}
 */
export async function launchCaptureSession(opts = {}) {
  const { headless = false, slowMo = 0, profileDir = PROFILE_DIR } = opts;

  if (!existsSync(profileDir)) mkdirSync(profileDir, { recursive: true });

  console.log(`🔑 Using persistent profile: ${profileDir}`);

  const context = await chromium.launchPersistentContext(profileDir, {
    headless,
    slowMo,
    viewport: { width: 1400, height: 1000 },
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
  });

  const page = context.pages()[0] || (await context.newPage());

  console.log("🌐 Loading CVN editor...");
  await page.goto(CVN_EDITOR_URL);
  await page.waitForTimeout(5000);

  // Accept cookie banner if present
  try {
    await page.locator("#onetrust-accept-btn-handler").click({ timeout: 3000 });
    await page.waitForTimeout(1000);
  } catch {}

  // Give the GWT app time to load
  await page
    .waitForFunction(() => location.hash.length > 0, { timeout: 20000 })
    .catch(() => {});

  if (await isLoggedIn(page)) {
    console.log(
      "✅ Already logged in (hash: " +
        (await page.evaluate(() => location.hash)) +
        ")",
    );
  } else {
    console.log(
      "🔒 Not logged in. Please complete the FECYT login in the browser window.",
    );
    console.log("   Waiting for login to complete (GWT app to load)...");
    // Wait until the GWT app loads a known section hash (login done)
    await page
      .waitForFunction(
        () => /#(HOME|ENTRADA|IDMAIN)/.test(location.hash),
        { timeout: 600000 }, // 10 min to log in manually
      )
      .catch(() => {});
    await page.waitForTimeout(3000);
    if (await isLoggedIn(page)) {
      console.log("✅ Login successful — session saved for future runs.");
    } else {
      console.warn(
        "⚠️ Could not confirm login. Proceeding anyway (you may need to log in manually).",
      );
    }
  }

  return { context, page };
}

/**
 * Attach a request/response logger that saves every persistirBeans RPC to
 * ./captures/persistirBeans_<prefix>_<n>.txt and returns the captured payloads.
 *
 * @param {import("playwright").Page} page
 * @param {string} [prefix="capture"]
 * @returns {{ captured: string[], ensureDir: () => void }}
 */
export function attachPersistirBeansCapture(
  page,
  prefix = "capture",
  capturesDir = "./captures",
) {
  if (!existsSync(capturesDir)) mkdirSync(capturesDir, { recursive: true });
  const captured = [];
  const requestNumbers = new Map();

  page.on("request", (req) => {
    const body = req.postData() || "";
    if (body.includes("persistirBeans")) {
      captured.push(body);
      requestNumbers.set(req, captured.length);
      const file = `${capturesDir}/${prefix}_persistirBeans_${captured.length}.txt`;
      writeFileSync(file, body);
      console.log(
        `  💾 CAPTURED persistirBeans #${captured.length} (${body.split("|").length} tokens)`,
      );
    }
  });
  page.on("response", async (res) => {
    const body = res.request().postData() || "";
    if (body.includes("persistirBeans")) {
      try {
        const t = await res.text();
        const number = requestNumbers.get(res.request());
        if (number > 0) {
          writeFileSync(
            `${capturesDir}/${prefix}_persistirBeans_response_${number}.txt`,
            t,
          );
        }
        console.log("  📥 persistirBeans response: " + t.slice(0, 80));
      } catch {}
    }
  });

  return { captured };
}

/**
 * Read a single line from stdin (the terminal). Used by clickWithFallback to
 * let the user paste a CSS selector when an auto-located click fails.
 *
 * @param {string} question - Prompt text shown to the user.
 * @returns {Promise<string>} The trimmed line the user entered ("" on EOF/empty).
 */
export function askQuestion(question) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(question, (answer) => {
      rl.close();
      resolve((answer || "").trim());
    });
  });
}

/**
 * Click an element, with an interactive fallback if the click didn't have the
 * expected effect.
 *
 * Flow:
 *   1. Try clicking via `primarySelector`.
 *   2. Run `verify(page)` — if it returns truthy, the click succeeded (done).
 *   3. If it returns falsy, pause and ask the user (via stdin) to paste the
 *      correct CSS selector. Empty input = skip.
 *   4. Retry the click with the user's selector, then re-verify. Repeat until
 *      verify() passes or the user skips.
 *
 * @param {import("playwright").Page} page
 * @param {object} opts
 * @param {string} opts.primarySelector - The auto-located CSS selector to try first.
 * @param {string} opts.label - Human-readable name of what we're clicking (for logging).
 * @param {(page: import("playwright").Page) => Promise<any>} [opts.verify] - Async check; truthy = success.
 * @param {number} [opts.waitAfterClick=2000] - ms to wait after each click before verifying.
 * @param {number} [opts.maxRetries=3] - How many times to ask for a new selector.
 * @returns {Promise<boolean>} true if the click eventually verified (or no verify given)
 */
export async function clickWithFallback(page, opts) {
  const {
    primarySelector,
    label,
    verify,
    waitAfterClick = 2000,
    maxRetries = 3,
  } = opts;

  let currentSelector = primarySelector;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    // Try the click
    try {
      await page
        .locator(currentSelector)
        .first()
        .scrollIntoViewIfNeeded()
        .catch(() => {});
      await page.waitForTimeout(150);
      await page.locator(currentSelector).first().click({ timeout: 10000 });
      console.log(`   ✅ Clicked ${label} (selector attempt ${attempt + 1})`);
    } catch (err) {
      console.log(
        `   ❌ Click failed (${label}, attempt ${attempt + 1}): ${err.message.split("\n")[0]}`,
      );
      if (attempt >= maxRetries) return false;
    }

    await page.waitForTimeout(waitAfterClick);

    // If no verify function, assume success
    if (!verify) return true;

    const result = await verify(page).catch(() => null);
    if (result) {
      if (attempt > 0) {
        console.log(`   ✅ ${label}: verified after manual selector fix.`);
      }
      return true;
    }

    // Verify failed — ask the user for the correct selector
    if (attempt >= maxRetries) {
      console.log(`   ⚠️ ${label}: gave up after ${maxRetries} retries.`);
      return false;
    }

    console.log(
      `   ⚠️ ${label}: click didn't produce the expected result. Look at the browser,`,
    );
    console.log(
      `      right-click the correct element → Copy → CSS selector, and paste it below.`,
    );
    const userSelector = await askQuestion(
      `   Paste CSS selector for "${label}" (or press Enter to skip): `,
    );
    if (!userSelector) {
      console.log(`   ⏭️ Skipped — proceeding without verifying ${label}.`);
      return false;
    }
    currentSelector = userSelector;
    console.log(`   ↩️ Retrying click with your selector...`);
  }

  return false;
}

/**
 * Convenience verifier builder: checks whether a count of elements matching
 * `selector` on the page is >= `expectedCount`. Useful for "did clicking Añadir
 * actually add a row?" checks.
 *
 * @param {string} selector - CSS selector to count.
 * @param {number} [expectedCount=1] - Minimum count considered "success".
 * @returns {(page: import("playwright").Page) => Promise<boolean>}
 */
export function verifyCount(selector, expectedCount = 1) {
  return async (page) => {
    const count = await page
      .locator(selector)
      .count()
      .catch(() => 0);
    return count >= expectedCount;
  };
}
