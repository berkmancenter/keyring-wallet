#!/usr/bin/env node
// lab/unseal.mjs: unseal the lab VTA, so its offline CLI can change state (K23-0's did:key holder).
//
//   node lab/unseal.mjs <vta binary> <the lab VTA's directory> <its admin-seed.hex> <its admin DID>
//
// The VTA seals itself after setup: offline CLI commands that change state are refused until an administrator
// unseals it. `vta unseal` asks for the administrator's DID, prints a challenge, and asks for the challenge signed
// with that administrator's Ed25519 key, in hex (vta-service `main.rs`, `auth_sign_challenge`). This answers both
// prompts with the lab administrator, the same key the rung signs in with. The daemon must be stopped first.
//
// It prints the CLI's own lines, never the seed or the signature. Re-seal when done:
//   (cd <the lab VTA's directory> && <vta binary> bootstrap-admin --config config.toml --did <its admin DID>)
// LAB ONLY: never point it at a VTA that is not the rung's own `lab/vta.sh` VTA.

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";

const [bin, dir, seedFile, adminDid] = process.argv.slice(2);
if (!bin || !dir || !seedFile || !adminDid?.startsWith("did:key:")) {
  console.error("usage: node lab/unseal.mjs <vta binary> <lab VTA directory> <admin-seed.hex> <admin did:key>");
  process.exit(2);
}
const seed = Uint8Array.from(Buffer.from(readFileSync(seedFile, "utf8").trim(), "hex"));
const child = spawn(bin, ["unseal", "--config", "config.toml"], { cwd: dir, env: { ...process.env, VTA_ALLOW_PRIVATE_ENDPOINTS: "1", RUST_MIN_STACK: "33554432" } });
let seen = "";
const answered = { did: false, sig: false };
const onData = (chunk) => {
  const text = chunk.toString();
  seen += text;
  process.stdout.write(text.replace(/\x1b\[[0-9;]*m/g, ""));
  const m = seen.match(/\b([0-9a-f]{64})\b/i);
  // The prompts come in order: the admin DID, then the signature.
  if (m && !answered.did && /Admin DID:\s*$/.test(seen)) {
    answered.did = true;
    child.stdin.write(`${adminDid}\n`);
    process.stdout.write("\n[driver: admin DID answered]\n");
  } else if (m && answered.did && !answered.sig && /(Signature[^\n]*:|signature[^\n]*:)\s*$/.test(seen)) {
    answered.sig = true;
    const signature = Buffer.from(ed25519.sign(Buffer.from(m[1], "hex"), seed)).toString("hex");
    child.stdin.write(`${signature}\n`);
    process.stdout.write("\n[driver: challenge signed and answered]\n");
  }
};
child.stdout.on("data", onData);
child.stderr.on("data", onData);
const timer = setTimeout(() => {
  process.stdout.write("\n[driver: timed out]\n");
  child.kill();
}, 60000);
child.on("exit", (code) => {
  clearTimeout(timer);
  process.stdout.write(`\n[driver: unseal exited ${code}]\n`);
  process.exit(code ?? 1);
});
