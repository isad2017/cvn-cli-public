/**
 * Cross-platform CVN authentication cache.
 *
 * Chrome cookie access is handled by the companion extension. Its native
 * messaging host calls saveCookiesFromExtension(), avoiding direct access to
 * Chrome's private cookie database and OS-specific decryption APIs.
 */

import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "fs";
import { homedir } from "os";
import { join } from "path";

const CVN_CONFIG_DIR = join(homedir(), ".cvn-cli");
export const COOKIES_CACHE_FILE = join(CVN_CONFIG_DIR, "cookies.json");
export const AUTH_DEBUG_FILE = join(CVN_CONFIG_DIR, "auth-debug.json");
/** Clarivate (JCR) session cache, written by the same extension click. */
export const CLARIVATE_CACHE_FILE = join(CVN_CONFIG_DIR, "clarivate.json");
const REQUIRED_COOKIE_NAMES = ["CVN_NODE", "JSESSIONID"];
const FECYT_DOMAIN = "fecyt.es";
const CLARIVATE_DOMAIN = "clarivate.com";
/** Clarivate's session cookie, sent as the `x-1p-inc-sid` header for JCR. */
export const CLARIVATE_COOKIE_NAME = "PSSID";
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function ensureConfigDir() {
  if (!existsSync(CVN_CONFIG_DIR)) {
    mkdirSync(CVN_CONFIG_DIR, { recursive: true, mode: 0o700 });
  }
}

function isCvnDomain(domain) {
  const normalized = String(domain || "").replace(/^\./, "").toLowerCase();
  return normalized === FECYT_DOMAIN || normalized.endsWith(`.${FECYT_DOMAIN}`);
}

function isClarivateDomain(domain) {
  const normalized = String(domain || "").replace(/^\./, "").toLowerCase();
  return (
    normalized === CLARIVATE_DOMAIN ||
    normalized.endsWith(`.${CLARIVATE_DOMAIN}`)
  );
}

export function normalizeExtensionCookies(message) {
  if (message?.type !== "cvn-auth" || !Array.isArray(message.cookies)) {
    throw new Error("Invalid native-auth message.");
  }

  const cookies = [];
  const seen = new Set();
  for (const cookie of message.cookies) {
    if (!cookie || !COOKIE_NAME.test(cookie.name || "")) {
      throw new Error("Refusing a cookie with an invalid name.");
    }
    if (!isCvnDomain(cookie.domain)) {
      throw new Error(`Refusing cookie ${cookie.name} for an unexpected domain.`);
    }
    if (typeof cookie.value !== "string" || cookie.value.length === 0) {
      throw new Error(`Cookie ${cookie.name} has no value.`);
    }
    const identity = [
      cookie.name,
      cookie.value,
      cookie.domain,
      cookie.path || "/",
    ].join("\0");
    if (seen.has(identity)) continue;
    seen.add(identity);
    cookies.push({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path || "/",
      expires:
        Number.isFinite(cookie.expirationDate) && cookie.expirationDate > 0
          ? Math.floor(cookie.expirationDate * 1000)
          : null,
    });
  }

  const missing = REQUIRED_COOKIE_NAMES.filter(
    (name) => !cookies.some((cookie) => cookie.name === name),
  );
  if (missing.length > 0) {
    throw new Error(
      `${missing.join(" and ")} cookie not found. Log in to the CVN editor first.`,
    );
  }
  return cookies;
}

/** Reproduce the cookie header Chrome sends to the CVN editor path. */
export function getSessionFromExtension(message) {
  const cookies = normalizeExtensionCookies(message).sort(
    (left, right) => right.path.length - left.path.length,
  );
  return {
    cvnNode: cookies.find((cookie) => cookie.name === "CVN_NODE").value,
    jsessionid: cookies.find((cookie) => cookie.name === "JSESSIONID").value,
    cookieHeader: cookies
      .map((cookie) => `${cookie.name}=${cookie.value}`)
      .join("; "),
    cookies,
  };
}

/** Save a validated cookie selection received from the extension. */
export function saveCookieSelection({
  cvnNode,
  jsessionid,
  cookieHeader,
  cookies,
}) {
  const cache = {
    extractedAt: new Date().toISOString(),
    source: "chrome-extension",
    cvnNode,
    jsessionid,
    cookieHeader,
    cookies,
  };

  ensureConfigDir();
  const temporaryFile = `${COOKIES_CACHE_FILE}.${process.pid}.tmp`;
  writeFileSync(temporaryFile, JSON.stringify(cache, null, 2), { mode: 0o600 });
  renameSync(temporaryFile, COOKIES_CACHE_FILE);
  chmodSync(COOKIES_CACHE_FILE, 0o600);
  return cache;
}

/** Save failed validation details for local, short-lived debugging. */
export function saveAuthDebug(details) {
  ensureConfigDir();
  const temporaryFile = `${AUTH_DEBUG_FILE}.${process.pid}.tmp`;
  writeFileSync(
    temporaryFile,
    JSON.stringify({ capturedAt: new Date().toISOString(), ...details }, null, 2),
    { mode: 0o600 },
  );
  renameSync(temporaryFile, AUTH_DEBUG_FILE);
  chmodSync(AUTH_DEBUG_FILE, 0o600);
  return AUTH_DEBUG_FILE;
}

/** Parse and save an extension message (used by isolated host tests). */
export function saveCookiesFromExtension(message) {
  return saveCookieSelection(getSessionFromExtension(message));
}

/**
 * Clarivate's `PSSID` is an RFC-6265 quoted-string. Chrome may hand it back with
 * or without the surrounding quotes depending on how it was stored, and the JCR
 * API expects the quoted form (it is sent verbatim as `x-1p-inc-sid`). Normalize
 * to exactly one leading/trailing quote pair.
 *
 * @param {string} value
 * @returns {string} The quoted cookie value, or "" when there is nothing to send.
 */
export function normalizePssid(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (
    trimmed.length > 1 &&
    trimmed.startsWith('"') &&
    trimmed.endsWith('"')
  ) {
    return trimmed;
  }
  return `"${trimmed.replace(/"/g, "")}"`;
}

/**
 * Extract the Clarivate session (`PSSID`) from an extension message.
 * Returns null when the click carried no Clarivate cookie (the user is not
 * logged in there yet) — that is not an error, just a missing source.
 *
 * @param {object} message - Native-auth message from the extension.
 * @returns {{pssid:string, domain:string, expires:number|null}|null}
 */
export function normalizeClarivateCookies(message) {
  const raw = Array.isArray(message?.clarivateCookies)
    ? message.clarivateCookies
    : [];
  const cookie = raw.find((entry) => entry?.name === CLARIVATE_COOKIE_NAME);
  if (!cookie) return null;
  if (typeof cookie.value !== "string" || cookie.value.trim() === "") {
    return null;
  }
  if (!isClarivateDomain(cookie.domain)) {
    throw new Error(
      `Refusing ${CLARIVATE_COOKIE_NAME} for an unexpected domain (${cookie.domain}).`,
    );
  }
  return {
    pssid: normalizePssid(cookie.value),
    domain: cookie.domain,
    expires:
      Number.isFinite(cookie.expirationDate) && cookie.expirationDate > 0
        ? Math.floor(cookie.expirationDate * 1000)
        : null,
  };
}

/** Save a Clarivate session received from the extension. */
export function saveClarivateSelection({ pssid, domain, expires }) {
  const cache = {
    extractedAt: new Date().toISOString(),
    source: "chrome-extension",
    pssid,
    domain: domain || null,
    expires: expires ?? null,
  };

  ensureConfigDir();
  const temporaryFile = `${CLARIVATE_CACHE_FILE}.${process.pid}.tmp`;
  writeFileSync(temporaryFile, JSON.stringify(cache, null, 2), { mode: 0o600 });
  renameSync(temporaryFile, CLARIVATE_CACHE_FILE);
  chmodSync(CLARIVATE_CACHE_FILE, 0o600);
  return cache;
}

/** Read the cached Clarivate session, if the extension has saved one. */
export function loadClarivateCache() {
  if (!existsSync(CLARIVATE_CACHE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(CLARIVATE_CACHE_FILE, "utf8"));
  } catch {
    return null;
  }
}

export function loadCookieCache() {
  if (!existsSync(COOKIES_CACHE_FILE)) return null;
  try {
    return JSON.parse(readFileSync(COOKIES_CACHE_FILE, "utf8"));
  } catch {
    return null;
  }
}

export function checkCookieExpiry(cache) {
  if (!cache?.cookies) {
    return { expired: true, warnings: ["No cached cookies found."] };
  }
  const now = Date.now();
  const warnings = [];
  for (const cookie of cache.cookies) {
    if (!cookie.expires) {
      warnings.push(`${cookie.name}: session cookie`);
    } else if (cookie.expires <= now) {
      warnings.push(`${cookie.name}: EXPIRED`);
    }
  }
  return {
    expired: warnings.some((warning) => warning.includes("EXPIRED")),
    warnings,
  };
}

export function requireExtensionAuth() {
  throw new Error(
    "No CVN session cookies found. Log in at https://editor.cvn.fecyt.es " +
      "and click the CVN CLI Authentication Chrome extension, or set " +
      "CVN_NODE and CVN_JSESSIONID environment variables.",
  );
}

/** Wait for a fresh cache write made by the extension. */
export async function waitForExtensionAuth({
  timeoutMs = 120_000,
  pollIntervalMs = 250,
} = {}) {
  const startedAt = Date.now();
  console.log("Waiting for the CVN CLI Authentication extension…");
  console.log("Log in to https://editor.cvn.fecyt.es and click the extension button.");

  while (Date.now() - startedAt < timeoutMs) {
    const cache = loadCookieCache();
    const extractedAt = Date.parse(cache?.extractedAt || "");
    if (cache?.cvnNode && Number.isFinite(extractedAt) && extractedAt >= startedAt) {
      console.log(`✅ Session cache refreshed in ${COOKIES_CACHE_FILE}`);
      return cache;
    }
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
  }
  throw new Error(
    "Timed out waiting for the extension. You can click it without running " +
      "--auth; a successful click refreshes the cache immediately.",
  );
}
