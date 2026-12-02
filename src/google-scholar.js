/**
 * Google Scholar profile scraper using Playwright.
 *
 * Fetches the user's Google Scholar profile (URL from $GOOGLE_SCHOLAR_URL)
 * and parses citation statistics (H-Index, i10-Index, total citations)
 * from the server-rendered HTML.
 */

import { chromium } from "playwright";

/**
 * Fetch and parse a Google Scholar profile page.
 *
 * @param {object} opts
 * @param {string} opts.url - Google Scholar profile URL (from .env GOOGLE_SCHOLAR_URL)
 * @param {boolean} [opts.headless=true]
 * @param {number} [opts.slowMo=0]
 * @param {boolean} [opts.allPapers=true] - Click "Show more" to load every paper
 *   (default true). Set false to scrape only the first page (~20 most-cited).
 * @param {number}  [opts.maxPages=20] - Safety cap on "Show more" clicks.
 * @returns {Promise<{hIndex: number, hIndex5y: number, i10Index: number, i10Index5y: number, citations: number, citations5y: number, name: string, affiliation: string, papers: Array<{title:string, citations:number, year:number|null}>}>}
 */
export async function fetchGoogleScholarProfile(opts) {
  const {
    url,
    headless = true,
    slowMo = 0,
    allPapers = true,
    maxPages = 20,
  } = opts;

  if (!url) {
    throw new Error(
      "GOOGLE_SCHOLAR_URL is not set. Add it to your .env file.",
    );
  }

  const browser = await chromium.launch({ headless, slowMo });

  try {
    const context = await browser.newContext({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();

    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    if (
      response?.status() === 429 || new URL(page.url()).pathname.startsWith("/sorry/")
    ) {
      throw new Error(
        "Google Scholar blocked the profile request (unusual traffic or HTTP 429).",
      );
    }
    if (response && !response.ok()) {
      throw new Error(`Google Scholar profile request failed (HTTP ${response.status()}).`);
    }
    await page.waitForTimeout(2000);

    // Dismiss Google consent banner if present
    try {
      const acceptBtn = page.locator("button:has-text('Accept all')").first();
      await acceptBtn.click({ timeout: 3000 });
      await page.waitForTimeout(1000);
    } catch {
      // No consent banner — continue
    }

    // Load all papers by clicking "Show more" until the button is gone/disabled
    // or the row count stops growing. The default profile page lists ~20
    // most-cited papers; older/newer ones are appended via this pager.
    if (allPapers) {
      for (let i = 0; i < maxPages; i++) {
        const moreBtn = page.locator("#gsc_bpf_more").last();
        const visible = await moreBtn.isVisible().catch(() => false);
        if (!visible) break;
        const rowsBefore = await page
          .locator("#gsc_a_b tr.gsc_a_tr")
          .count();
        await moreBtn.click({ timeout: 5000 }).catch(() => {});
        // Wait for either new rows or the button to vanish.
        await page.waitForTimeout(1500);
        const rowsAfter = await page
          .locator("#gsc_a_b tr.gsc_a_tr")
          .count();
        if (rowsAfter <= rowsBefore) break; // no growth → done
      }
    }

    // Extract profile data from the server-rendered HTML
    const data = await page.evaluate(() => {
      const result = {
        name: "",
        affiliation: "",
        citations: 0,
        citations5y: 0,
        hIndex: null,
        hIndex5y: 0,
        i10Index: 0,
        i10Index5y: 0,
      };

      // Profile name & affiliation
      const nameEl = document.querySelector("#gsc_prf_in");
      if (nameEl) result.name = nameEl.textContent.trim();

      const affEl = document.querySelector(".gsc_prf_il");
      if (affEl) result.affiliation = affEl.textContent.trim();

      // Citation stats table (#gsc_rsb_st)
      // Rows: Citations, h-index, i10-index
      // Columns: [label, All, Since Year]
      const table = document.querySelector("#gsc_rsb_st");
      if (table) {
        const rows = table.querySelectorAll("tr");
        for (const row of rows) {
          const cells = row.querySelectorAll("td, th");
          if (cells.length < 3) continue;

          const label = (cells[0].textContent || "").trim().toLowerCase();
          const allText = cells[1].textContent.trim();
          const all = parseInt(allText, 10) || 0;
          const fiveY = parseInt(cells[2]?.textContent?.trim() || "0", 10) || 0;

          if (label.includes("citation")) {
            result.citations = all;
            result.citations5y = fiveY;
          } else if (label.includes("h-index")) {
            result.hIndex = /^\d+$/.test(allText) ? Number(allText) : null;
            result.hIndex5y = fiveY;
          } else if (label.includes("i10-index")) {
            result.i10Index = all;
            result.i10Index5y = fiveY;
          }
        }
      }

      // Papers table (#gsc_a_b): each row tr.gsc_a_tr has
      //   .gsc_a_at  → title (anchor)
      //   .gsc_a_ac  → citation count (anchor, or "—" when 0)
      //   .gsc_a_h   → year
      result.papers = [];
      const rows = document.querySelectorAll("#gsc_a_b tr.gsc_a_tr");
      for (const row of rows) {
        const titleEl = row.querySelector(".gsc_a_at");
        const citeEl = row.querySelector(".gsc_a_ac");
        const yearEl = row.querySelector(".gsc_a_h");
        if (!titleEl) continue;
        const title = (titleEl.textContent || "").trim();
        if (!title) continue;
        const citeText = (citeEl?.textContent || "").trim();
        const citations = /^\d+$/.test(citeText) ? parseInt(citeText, 10) : 0;
        const yearText = (yearEl?.textContent || "").trim();
        const year = /^\d{4}$/.test(yearText) ? parseInt(yearText, 10) : null;
        result.papers.push({ title, citations, year });
      }

      return result;
    });

    if (!data.name || data.hIndex === null) {
      throw new Error("Google Scholar did not return a readable profile with an h-index.");
    }
    return data;
  } finally {
    await browser.close();
  }
}

/**
 * Normalize a string for fuzzy title matching: lowercase, fold accents, collapse
 * non-alphanumerics. Scholar titles and CrossRef titles differ in punctuation,
 * case, and accents, so this normalization makes a substring match robust.
 * @param {string} s
 * @returns {string}
 */
function normTitle(s) {
  return (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // fold accents
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Find the citation count for a paper by matching its title against the profile's
 * paper list. Returns the best match (case-insensitive, accent-folded) or null
 * if nothing matches.
 *
 * Matching strategy (most-selective first):
 *   1. Full normalized substring either way (handles trailing subtitles).
 *   2. Token overlap: candidate wins if ≥60% of the target's significant tokens
 *      (≥4 chars) appear in its title, ordered by overlap count. Handles minor
 *      rewording, dropped articles, and subtitle differences.
 *
 * @param {object} profile - Output of fetchGoogleScholarProfile (must have .papers)
 * @param {string} title - The paper title to find (e.g. from CrossRef)
 * @returns {{title:string, citations:number, year:number|null}|null}
 */
export function findPaperCitations(profile, title) {
  if (!profile?.papers?.length || !title) return null;
  const want = normTitle(title);
  if (!want) return null;

  // 1. Full-substring match (either direction).
  const direct = profile.papers.find((p) => {
    const t = normTitle(p.title);
    return t.includes(want) || want.includes(t);
  });
  if (direct) return direct;

  // 2. Token-overlap match: count significant shared tokens (≥4 chars).
  const wantTokens = new Set(
    want.split(" ").filter((w) => w.replace(/[^a-z0-9]/g, "").length >= 4),
  );
  if (!wantTokens.size) return null;
  const threshold = Math.ceil(wantTokens.size * 0.6);
  let best = null;
  let bestOverlap = 0;
  for (const p of profile.papers) {
    const candTokens = new Set(
      normTitle(p.title)
        .split(" ")
        .filter((w) => w.replace(/[^a-z0-9]/g, "").length >= 4),
    );
    let overlap = 0;
    for (const t of wantTokens) if (candTokens.has(t)) overlap++;
    if (overlap >= threshold && overlap > bestOverlap) {
      bestOverlap = overlap;
      best = p;
    }
  }
  return best ?? null;
}
