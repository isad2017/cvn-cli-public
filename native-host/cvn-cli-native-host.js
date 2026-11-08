#!/usr/bin/env node

import {
  getSessionFromExtension,
  normalizeClarivateCookies,
  saveAuthDebug,
  saveClarivateSelection,
  saveCookieSelection,
} from "../src/auth.js";
import { validateCvnSession } from "../src/rpc-client.js";

const EXPECTED_ORIGIN =
  "chrome-extension://jckgglcpmcimpejcehjcookalildoeag/";
const callerOrigin = process.argv[2];

function send(message) {
  const payload = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length, 0);
  process.stdout.write(header);
  process.stdout.write(payload);
}

if (
  process.env.CVN_NATIVE_HOST_TEST !== "1" &&
  callerOrigin !== EXPECTED_ORIGIN
) {
  send({ ok: false, error: "Native message came from an unexpected extension." });
  process.exit(1);
}

let pending = Buffer.alloc(0);

async function handleMessage(body) {
  // Saved sources are reported even when the CVN half fails, so the extension
  // can tell the user exactly which login still has to be refreshed.
  const saved = { cvn: false, clarivate: false };
  try {
    const message = JSON.parse(body.toString("utf8"));

    // Clarivate (JCR) first: this half is independent of the CVN session, so a
    // CVN problem must not discard a PSSID the user just captured.
    const clarivate = normalizeClarivateCookies(message);
    const clarivateCache = clarivate ? saveClarivateSelection(clarivate) : null;
    if (clarivateCache) saved.clarivate = true;

    // The click may carry only Clarivate cookies (the user is on jcr.clarivate.com).
    const hasCvnCookies =
      Array.isArray(message.cookies) && message.cookies.length > 0;
    if (!hasCvnCookies) {
      if (!saved.clarivate) {
        send({ ok: false, error: "No session cookies were provided.", saved });
        return;
      }
      send({
        ok: true,
        extractedAt: clarivateCache.extractedAt,
        saved,
      });
      return;
    }

    const session = getSessionFromExtension(message);

    if (process.env.CVN_NATIVE_HOST_TEST !== "1") {
      const validation = await validateCvnSession(session);
      if (!validation.valid) {
        const debugFile = saveAuthDebug({ message, session, validation });
        throw new Error(
          `Chrome's CVN cookies could not access the editor RPC. ` +
            `Diagnostics: ${debugFile}`,
        );
      }
    }

    const cache = saveCookieSelection(session);
    saved.cvn = true;
    send({
      ok: true,
      extractedAt: cache.extractedAt,
      saved,
    });
  } catch (error) {
    send({ ok: false, error: error.message, saved });
  }
}

process.stdin.on("data", (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  while (pending.length >= 4) {
    const messageLength = pending.readUInt32LE(0);
    if (messageLength > 64 * 1024 * 1024) {
      send({ ok: false, error: "Native message is too large." });
      process.exit(1);
    }
    if (pending.length < messageLength + 4) return;
    const body = pending.subarray(4, messageLength + 4);
    pending = pending.subarray(messageLength + 4);
    void handleMessage(body);
  }
});
