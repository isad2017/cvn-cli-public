#!/usr/bin/env node

import { mkdirSync, writeFileSync } from "fs";
import { homedir, platform } from "os";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const root = resolve(scriptDir, "..");
const hostName = "es.fecyt.cvn_cli";
const extensionId = "jckgglcpmcimpejcehjcookalildoeag";

if (platform() === "win32") {
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      join(scriptDir, "install-native-host.ps1"),
      "-RepoRoot",
      root,
    ],
    { stdio: "inherit" },
  );
  process.exit(result.status ?? 1);
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", `'"'"'`)}'`;
}

const hostInstallDir = join(homedir(), ".cvn-cli", "native-host");
mkdirSync(hostInstallDir, { recursive: true, mode: 0o700 });
const launcher = join(hostInstallDir, "cvn-cli-native-host");
const hostScript = join(root, "native-host", "cvn-cli-native-host.js");
writeFileSync(
  launcher,
  `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(hostScript)} "$@"\n`,
  { mode: 0o700 },
);
const manifestDir =
  platform() === "darwin"
    ? join(homedir(), "Library/Application Support/Google/Chrome/NativeMessagingHosts")
    : join(homedir(), ".config/google-chrome/NativeMessagingHosts");
mkdirSync(manifestDir, { recursive: true, mode: 0o700 });
const manifestPath = join(manifestDir, `${hostName}.json`);
writeFileSync(
  manifestPath,
  JSON.stringify(
    {
      name: hostName,
      description: "CVN CLI authentication bridge",
      path: launcher,
      type: "stdio",
      allowed_origins: [`chrome-extension://${extensionId}/`],
    },
    null,
    2,
  ),
  { mode: 0o600 },
);
console.log(`Installed native messaging host: ${manifestPath}`);
console.log(`Load the unpacked extension from: ${join(root, "chrome-extension")}`);
