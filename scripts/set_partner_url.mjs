#!/usr/bin/env node
/**
 * Updates every localhost / 127.0.0.1 Partner Hospital Network reference across
 * PlateletFlow Central (HOCON, manifest, site-actions, UI, backend) to a deployed
 * public HTTPS partner URL and rebuilds all official Open Agentic Web artifacts.
 *
 * Usage:
 *   node scripts/set_partner_url.mjs https://your-partner-host.vercel.app/partner_hospital_network [--builder /path/to/build_network.mjs]
 */

import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const args = process.argv.slice(2);
const partnerUrlRaw = args.find((a) => !a.startsWith("--"));
const builderIdx = args.indexOf("--builder");
const builderPath =
  builderIdx >= 0 && args[builderIdx + 1]
    ? args[builderIdx + 1]
    : null;

if (!partnerUrlRaw) {
  console.error("Usage: node scripts/set_partner_url.mjs https://<partner-domain>/partner_hospital_network [--builder <path/to/build_network.mjs>]");
  process.exit(2);
}

let parsed;
try {
  parsed = new URL(partnerUrlRaw);
} catch {
  console.error(`Invalid URL: ${partnerUrlRaw}`);
  process.exit(2);
}

if (parsed.protocol !== "https:") {
  console.error(`Partner URL for public deployment MUST use https:// (got ${parsed.protocol})`);
  process.exit(2);
}

const partnerUrl = partnerUrlRaw.replace(/\/+$/, "");
const partnerOrigin = parsed.origin;
const partnerManifestUrl = `${partnerOrigin}/agent-manifest.json`;

async function replaceInFile(relPath, replacer) {
  const full = path.join(ROOT, relPath);
  const before = await readFile(full, "utf8");
  const after = replacer(before);
  if (after !== before) {
    await writeFile(full, after, "utf8");
    console.log(`Updated: ${relPath}`);
  } else {
    console.log(`Unchanged: ${relPath}`);
  }
}

// 1. Update plateletflow_central.hocon
await replaceInFile("frontend/public/plateletflow_central.hocon", (txt) =>
  txt.replace(/https?:\/\/[^"'\s]+\/partner_hospital_network/g, partnerUrl)
);

// 2. Update frontend/public/agent-manifest.json
await replaceInFile("frontend/public/agent-manifest.json", (txt) => {
  const obj = JSON.parse(txt);
  obj.allowed_peers = [partnerOrigin];
  return `${JSON.stringify(obj, null, 2)}\n`;
});

// 3. Update frontend/public/site-actions.js
await replaceInFile("frontend/public/site-actions.js", (txt) =>
  txt.replace(/https?:\/\/[^"'\s]+\/partner_hospital_network/g, partnerUrl)
);

// 4. Update frontend/src/pages/AgentControlCenterPage.jsx
await replaceInFile("frontend/src/pages/AgentControlCenterPage.jsx", (txt) =>
  txt
    .replace(/https?:\/\/[^"'\s]+\/agent-manifest\.json/g, partnerManifestUrl)
    .replace(/127\.0\.0\.1:5174\/partner_hospital_network/g, partnerUrl.replace(/^https?:\/\//, ""))
);

// 5. Update backend/agent_tools.py
await replaceInFile("backend/agent_tools.py", (txt) =>
  txt.replace(/https?:\/\/[^"'\s]+\/partner_hospital_network/g, partnerUrl)
);

// 6. Rebuild official Open Agentic Web files if builder path provided
if (builderPath) {
  const hocon = path.join(ROOT, "frontend/public/plateletflow_central.hocon");
  const manifest = path.join(ROOT, "frontend/public/agent-manifest.json");
  console.log("\nRunning official build_network.mjs...");
  execFileSync(process.execPath, [builderPath, hocon, "--manifest", manifest], { stdio: "inherit" });
  console.log("\nVerifying with build_network.mjs --check...");
  execFileSync(process.execPath, [builderPath, hocon, "--manifest", manifest, "--check"], { stdio: "inherit" });
}

console.log(`\nDone! Partner URL configured to ${partnerUrl} (allowed_peers: ${partnerOrigin}).`);
