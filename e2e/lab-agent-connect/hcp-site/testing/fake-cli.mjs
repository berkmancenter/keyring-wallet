#!/usr/bin/env node
/**
 * A stand-in for `vta-agent-memory hcp connect`, for the test site's tests: the same outputs, in the same places, with
 * made-up values only (no real DID, host or link). It touches nothing but $HOME, which the tests make in a temporary
 * folder, and it never uses the network.
 *
 *   FAKE_HCP_MODE=approve (default) | expire
 *   FAKE_HCP_APPROVE_MS / FAKE_HCP_EXPIRE_MS   how long before it approves / gives up (default 50 / 50)
 *   FAKE_HCP_REVOKE_AFTER=<n>                  revoke after n answers (default: never)
 *
 * @module e2e/lab-agent-connect/hcp-site/testing/fake-cli
 */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";

const args = process.argv.slice(2);
if (args[0] !== "hcp" || args[1] !== "connect" || !args.includes("--vta-did")) {
  process.stderr.write(`fake-cli: unexpected arguments ${JSON.stringify(args)}\n`);
  process.exit(64);
}
const dir = path.join(process.env.HOME, ".config", "vta-agent-memory");
mkdirSync(dir, { recursive: true });
let seq = 0;
const event = (kind, detail) =>
  appendFileSync(
    path.join(dir, "hcp-events.jsonl"),
    `${JSON.stringify({ seq: ++seq, at: new Date().toISOString(), kind, detail })}\n`,
  );
const thread = "urn:uuid:00000000-0000-4000-8000-000000000001";
const link =
  "https://link.example.invalid/t#_from=did:example:test-client&_id=00000000-0000-4000-8000-000000000001&_type=/vti/flow/hcp-connect/0.1";

// A made-up drawing in the CLI's characters (not a real QR): 12 lines, 12 wide, light border.
const art = [
  "████████████",
  "█ ▄▄ █ ▀▀ ██",
  "█ ██ █▄ ▄ ██",
  "█▄▄▄▄█ ▀▄ ██",
  "██ ▀ ▄▄█ ▀██",
  "█▀▄ ▀ ▄ ▄ ██",
  "█ ▄▄ █ ▀▀▄██",
  "█ ██ █▄▄ ▀██",
  "█▄▄▄▄█ ▀ ▄██",
  "██▀▄▀ ▄▀▄ ██",
  "█▄ ▀▄▀▄ ▀▄██",
  "████████████",
];

event("connected", { mediator: "did:example:test-mediator" });
process.stderr.write("Scan this with your phone (AI agents, Connect):\n\n" + art.join("\n") + "\n\n");
process.stderr.write(
  `  link          ${link}\nType this number on your phone:\n\n    1234\n\nWaiting for your approval on the phone…\n`,
);
event("link-shown", { link, matchNumber: "1234", threadId: thread });
event("held", { attempt: 1, retryAfter: 5, threadId: thread });

const mode = process.env.FAKE_HCP_MODE || "approve";
if (mode === "expire") {
  setTimeout(
    () => {
      process.stderr.write("Not approved (permissionDenied): permission denied\n");
      process.exit(1);
    },
    Number(process.env.FAKE_HCP_EXPIRE_MS || 50),
  );
} else {
  const revokeAfter = Number(process.env.FAKE_HCP_REVOKE_AFTER || 0);
  let approved = false;
  let answered = 0;
  const grantId = "urn:uuid:00000000-0000-4000-8000-0000000000aa";
  const until = new Date(Date.now() + 4 * 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  setTimeout(
    () => {
      approved = true;
      event("consent-granted", { threadId: thread });
      event("granted", { expiresAt: until, grantId, threadId: thread });
      process.stderr.write(`Approved. Grant ${grantId} until ${until}.\n`);
    },
    Number(process.env.FAKE_HCP_APPROVE_MS || 50),
  );
  const rl = readline.createInterface({ input: process.stdin });
  rl.on("line", (question) => {
    if (!approved) return;
    const useUntil = new Date(Date.now() + 3600 * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
    process.stdout.write(
      `${JSON.stringify({ question, result: { entries: [{ categories: ["general_preferences"], text: "Prefers a window seat", useUntil }], isError: false } })}\n`,
    );
    event("asked", { entries: 1, grantId, isError: false });
    answered++;
    if (revokeAfter && answered >= revokeAfter) {
      event("revoked", { grantId });
      process.stdout.write(`${JSON.stringify({ grantId, stopped: "revoked" })}\n`);
      process.exit(0);
    }
  });
}
