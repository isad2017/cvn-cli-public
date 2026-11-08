import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "child_process";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { pathToFileURL } from "url";
import { getSessionFromExtension, normalizePssid } from "../auth.js";

function frame(message) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

/** Run a snippet in a child process whose HOME points at the temp cache dir. */
function runNode(home, code) {
  return new Promise((resolveOutput, reject) => {
    const env = { ...process.env, HOME: home };
    delete env.JCR_PSSID;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
      cwd: resolve("."),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code_) => {
      if (code_ !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8")));
        return;
      }
      resolveOutput(Buffer.concat(stdout).toString("utf8"));
    });
  });
}

function runNativeHost(home, message) {
  return new Promise((resolveResponse, reject) => {
    const child = spawn(process.execPath, [resolve("native-host/cvn-cli-native-host.js")], {
      cwd: resolve("."),
      env: { ...process.env, HOME: home, CVN_NATIVE_HOST_TEST: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8")));
        return;
      }
      const output = Buffer.concat(stdout);
      const length = output.readUInt32LE(0);
      resolveResponse(JSON.parse(output.subarray(4, length + 4).toString("utf8")));
    });
    child.stdin.end(frame(message));
  });
}

test("native host writes the extension cookies in the existing cache format", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    const response = await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [
        {
          name: "CVN_NODE",
          value: "node-secret",
          domain: ".cvn.fecyt.es",
          expirationDate: 2_000_000_000,
        },
        {
          name: "JSESSIONID",
          value: "session-secret",
          domain: "editor.cvn.fecyt.es",
        },
      ],
    });
    assert.equal(response.ok, true);

    const cache = JSON.parse(
      readFileSync(join(home, ".cvn-cli", "cookies.json"), "utf8"),
    );
    assert.equal(cache.source, "chrome-extension");
    assert.equal(cache.cvnNode, "node-secret");
    assert.equal(cache.jsessionid, "session-secret");
    assert.match(cache.cookieHeader, /CVN_NODE=node-secret/);
    assert.match(cache.cookieHeader, /JSESSIONID=session-secret/);
    assert.equal(cache.cookies[0].expires, 2_000_000_000_000);
    assert.equal(cache.cookies[1].expires, null);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("native host rejects a CVN cookie attributed to another domain", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    const response = await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [
        { name: "CVN_NODE", value: "secret", domain: ".example.com" },
      ],
    });
    assert.equal(response.ok, false);
    assert.match(response.error, /unexpected domain/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("native host accepts CVN_NODE from the parent FECYT cookie domain", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    const response = await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [
        { name: "CVN_NODE", value: "secret", domain: ".fecyt.es" },
        {
          name: "JSESSIONID",
          value: "session",
          domain: "editor.cvn.fecyt.es",
        },
      ],
    });
    assert.equal(response.ok, true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("preserves Chrome's complete editor cookie header", () => {
  const session = getSessionFromExtension({
    type: "cvn-auth",
    cookies: [
      { name: "CVN_NODE", value: "node", domain: ".fecyt.es", path: "/" },
      {
        name: "JSESSIONID",
        value: "session",
        domain: "editor.cvn.fecyt.es",
        path: "/editor",
      },
      {
        name: "AUTH_TOKEN",
        value: "additional",
        domain: "editor.cvn.fecyt.es",
        path: "/editor",
      },
    ],
  });
  assert.match(session.cookieHeader, /AUTH_TOKEN=additional/);
  assert.equal(session.cookies.length, 3);
});

test("extension requests CVN + Clarivate cookie access", () => {
  const manifest = JSON.parse(
    readFileSync(resolve("chrome-extension/manifest.json"), "utf8"),
  );
  assert.deepEqual(manifest.permissions, ["cookies", "nativeMessaging"]);
  assert.deepEqual(manifest.host_permissions, [
    "https://editor.cvn.fecyt.es/*",
    "https://*.clarivate.com/*",
  ]);
  const serviceWorker = readFileSync(
    resolve("chrome-extension/service-worker.js"),
    "utf8",
  );
  assert.match(serviceWorker, /editor\/cvn\.html\?locale=spa/);
  // It must read the Clarivate session and warn about whichever login is missing.
  assert.match(serviceWorker, /https:\/\/jcr\.clarivate\.com\//);
  assert.match(serviceWorker, /PSSID/);
});

test("native host saves the Clarivate PSSID next to the CVN cookies", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    const response = await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [
        {
          name: "CVN_NODE",
          value: "node-secret",
          domain: ".cvn.fecyt.es",
          expirationDate: 2_000_000_000,
        },
        { name: "JSESSIONID", value: "session-secret", domain: "editor.cvn.fecyt.es" },
      ],
      clarivateCookies: [
        { name: "PSSID", value: "clarivate-secret", domain: ".clarivate.com" },
      ],
    });
    assert.equal(response.ok, true);
    assert.deepEqual(response.saved, { cvn: true, clarivate: true });

    const clarivate = JSON.parse(
      readFileSync(join(home, ".cvn-cli", "clarivate.json"), "utf8"),
    );
    assert.equal(clarivate.source, "chrome-extension");
    // Quoted-string form: the JCR API receives the value verbatim.
    assert.equal(clarivate.pssid, '"clarivate-secret"');
    assert.equal(clarivate.domain, ".clarivate.com");
    assert.match(clarivate.extractedAt, /^\d{4}-/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("native host keeps the PSSID quoting Chrome already applied", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [],
      clarivateCookies: [
        { name: "PSSID", value: '"quoted-secret"', domain: "jcr.clarivate.com" },
      ],
    });
    const clarivate = JSON.parse(
      readFileSync(join(home, ".cvn-cli", "clarivate.json"), "utf8"),
    );
    assert.equal(clarivate.pssid, '"quoted-secret"');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("native host saves a Clarivate-only click (user is on jcr.clarivate.com)", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    const response = await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [],
      clarivateCookies: [
        { name: "PSSID", value: '"only-clarivate"', domain: ".clarivate.com" },
      ],
    });
    assert.equal(response.ok, true);
    assert.deepEqual(response.saved, { cvn: false, clarivate: true });
    assert.equal(
      JSON.parse(readFileSync(join(home, ".cvn-cli", "clarivate.json"), "utf8"))
        .pssid,
      '"only-clarivate"',
    );
    // No CVN cache was written for a CVN-less click.
    assert.throws(() =>
      readFileSync(join(home, ".cvn-cli", "cookies.json"), "utf8"),
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("native host refuses a PSSID attributed to another domain", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    const response = await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [],
      clarivateCookies: [
        { name: "PSSID", value: "secret", domain: ".example.com" },
      ],
    });
    assert.equal(response.ok, false);
    assert.match(response.error, /unexpected domain/);
    assert.deepEqual(response.saved, { cvn: false, clarivate: false });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("resolvePssid falls back to the Clarivate cache written by the extension", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    await runNativeHost(home, {
      type: "cvn-auth",
      cookies: [],
      clarivateCookies: [
        { name: "PSSID", value: "cached-secret", domain: ".clarivate.com" },
      ],
    });

    const jcrUrl = pathToFileURL(resolve("src/jcr.js")).href;
    const output = await runNode(
      home,
      `const { resolvePssid } = await import(${JSON.stringify(jcrUrl)});` +
        `process.stdout.write(await resolvePssid());`,
    );
    assert.equal(output, '"cached-secret"');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("resolvePssid explains both ways to authenticate when nothing is cached", async () => {
  const home = mkdtempSync(join(tmpdir(), "cvn-cli-auth-"));
  try {
    const jcrUrl = pathToFileURL(resolve("src/jcr.js")).href;
    await assert.rejects(
      runNode(
        home,
        `const { resolvePssid } = await import(${JSON.stringify(jcrUrl)});` +
          `try { await resolvePssid(); } catch (error) {` +
          `process.stderr.write(error.message); process.exit(1); }`,
      ),
      /jcr\.clarivate\.com.*extension.*JCR_PSSID/s,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("normalizePssid always yields a single quoted-string pair", () => {
  assert.equal(normalizePssid("abc"), '"abc"');
  assert.equal(normalizePssid('"abc"'), '"abc"');
  assert.equal(normalizePssid('  "abc"  '), '"abc"');
  assert.equal(normalizePssid('"abc'), '"abc"');
  assert.equal(normalizePssid(""), "");
  assert.equal(normalizePssid(undefined), "");
});
