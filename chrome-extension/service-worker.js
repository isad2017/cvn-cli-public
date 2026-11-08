/**
 * CVN CLI Authentication — refreshes the local cvn-cli session caches.
 *
 * One click captures both sessions the CLI needs:
 *   - CVN editor:  CVN_NODE + JSESSIONID  → ~/.cvn-cli/cookies.json
 *   - Clarivate:   PSSID (for JCR)        → ~/.cvn-cli/clarivate.json
 *
 * The two logins are independent, so a click reports exactly which one is still
 * missing (badge "!" + tooltip) and saves whichever half is available.
 */

const CVN_URL = "https://editor.cvn.fecyt.es/editor/cvn.html?locale=spa";
const CVN_ORIGIN = "https://editor.cvn.fecyt.es";
const CLARIVATE_URL = "https://jcr.clarivate.com/";
const NATIVE_HOST = "es.fecyt.cvn_cli";

const CVN_REQUIRED = ["CVN_NODE", "JSESSIONID"];
const CLARIVATE_COOKIE = "PSSID";

async function showStatus(text, color, title) {
  await Promise.all([
    chrome.action.setBadgeBackgroundColor({ color }),
    chrome.action.setBadgeText({ text }),
    chrome.action.setTitle({ title }),
  ]);
  if (text === "OK" || text === "!") {
    setTimeout(() => chrome.action.setBadgeText({ text: "" }), 5000);
  }
}

/** Cookies Chrome would send to a URL, or [] when access is denied. */
async function cookiesFor(url) {
  try {
    return await chrome.cookies.getAll({ url });
  } catch (error) {
    console.warn(`Could not read cookies for ${url}`, error);
    return [];
  }
}

async function refreshSession() {
  await showStatus("…", "#5f6368", "Refreshing cvn-cli sessions…");

  const [cvnCookies, clarivateCookies] = await Promise.all([
    cookiesFor(CVN_URL),
    cookiesFor(CLARIVATE_URL).then((cookies) =>
      cookies.filter((cookie) => cookie.name === CLARIVATE_COOKIE),
    ),
  ]);

  const missingCvn = CVN_REQUIRED.filter(
    (name) => !cvnCookies.some((cookie) => cookie.name === name),
  );
  const missing = [];
  if (missingCvn.length > 0) missing.push(`CVN (${CVN_ORIGIN})`);
  if (clarivateCookies.length === 0) {
    missing.push("Clarivate JCR (https://jcr.clarivate.com)");
  }

  const loginHint = (sources) =>
    `Log in at ${sources.join(" and ")}, then click this extension again.`;

  if (missing.length === 2) {
    await showStatus(
      "!",
      "#d93025",
      `cvn-cli needs both sessions. ${loginHint(missing)}`,
    );
    return;
  }

  try {
    const response = await chrome.runtime.sendNativeMessage(NATIVE_HOST, {
      type: "cvn-auth",
      // Send the CVN half only when it is complete: the native host rejects a
      // partial CVN set, and that rejection would drop the Clarivate cookie too.
      cookies: missingCvn.length === 0 ? cvnCookies : [],
      clarivateCookies,
    });

    const saved = [];
    if (response?.saved?.cvn) saved.push("CVN");
    if (response?.saved?.clarivate) saved.push("Clarivate");
    if (!response?.ok) {
      throw new Error(response?.error || "The native host rejected the session.");
    }
    if (saved.length === 0) {
      throw new Error("The native host saved nothing.");
    }

    if (missing.length > 0) {
      const reason =
        missingCvn.length > 0
          ? `CVN cookie ${missingCvn.join(" + ")} not found`
          : "Clarivate PSSID not found";
      await showStatus(
        "!",
        "#f9ab00",
        `cvn-cli saved: ${saved.join(" + ")}. Missing ${reason}. ` +
          loginHint(missing),
      );
      return;
    }

    await showStatus(
      "OK",
      "#188038",
      `cvn-cli sessions refreshed at ${response.extractedAt} (${saved.join(" + ")})`,
    );
  } catch (error) {
    console.error("Could not refresh cvn-cli sessions", error);
    const missingNote =
      missing.length > 0 ? ` Missing: ${missing.join(" and ")}.` : "";
    await showStatus(
      "!",
      "#d93025",
      `cvn-cli authentication failed: ${error.message}${missingNote}`,
    );
  }
}

chrome.action.onClicked.addListener(refreshSession);
