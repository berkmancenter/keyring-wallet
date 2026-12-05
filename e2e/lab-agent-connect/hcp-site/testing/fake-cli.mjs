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
 * With `--await-vta --label <name> --mediator-did <did>` (one scan, fork.11): it shows one code first, then the phone's
 * answer, by FAKE_VTA_ANSWER=yes (default) | no | none, after FAKE_VTA_ANSWER_MS (default 50). yes goes on as above,
 * with `link-shown` carrying no link; no exits 3; none exits 4.
 *
 * FAKE_QR_SPLIT_MS=<ms> writes the one-scan drawing in two parts, that long apart, as a long code's drawing reaches the
 * site in more than one read.
 *
 * FAKE_QR_SPLIT_BYTE_MS=<ms> writes the drawing's second part as bytes, its first byte alone and the rest that long
 * later: the split falls inside a block character (3 bytes in UTF-8), as a read of the real CLI's output can.
 *
 * @module e2e/lab-agent-connect/hcp-site/testing/fake-cli
 */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";

const args = process.argv.slice(2);
const awaitVta = args.includes("--await-vta");
const okArgs = awaitVta
  ? args.includes("--label") && args.includes("--mediator-did") && !args.includes("--vta-did")
  : args.includes("--vta-did");
if (args[0] !== "hcp" || args[1] !== "connect" || !okArgs) {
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

// A made-up drawing in the CLI's characters (not a real QR): square like a QR code, 48 wide and 24 lines (two rows of
// squares per line), light border. Its top half alone is 12 whole, equal lines: only its shape says it is not done.
const art = [
  "████████████████████████████████████████████████",
  "██ ▄▄ █ ▀▀  ▀▀ █ ▄▄ ██ ▄▄ █ ▀▀  ▀▀ █ ▄▄ ██ ▄▄ ██",
  "██ ██ █▄ ▄  ▄ ▄█ ██ ██ ██ █▄ ▄  ▄ ▄█ ██ ██ ██ ██",
  "██▄▄▄▄█ ▀▄  ▄▀ █▄▄▄▄██▄▄▄▄█ ▀▄  ▄▀ █▄▄▄▄██▄▄▄▄██",
  "███ ▀ ▄▄█ ▀▀ █▄▄ ▀ ████ ▀ ▄▄█ ▀▀ █▄▄ ▀ ████ ▀ ▄█",
  "██▀▄ ▀ ▄ ▄  ▄ ▄ ▀ ▄▀██▀▄ ▀ ▄ ▄  ▄ ▄ ▀ ▄▀██▀▄ ▀ █",
  "██ ▄▄ █ ▀▀▄▄▀▀ █ ▄▄ ██ ▄▄ █ ▀▀▄▄▀▀ █ ▄▄ ██ ▄▄ ██",
  "██ ██ █▄▄ ▀▀ ▄▄█ ██ ██ ██ █▄▄ ▀▀ ▄▄█ ██ ██ ██ ██",
  "██▄▄▄▄█ ▀ ▄▄ ▀ █▄▄▄▄██▄▄▄▄█ ▀ ▄▄ ▀ █▄▄▄▄██▄▄▄▄██",
  "███▀▄▀ ▄▀▄  ▄▀▄ ▀▄▀████▀▄▀ ▄▀▄  ▄▀▄ ▀▄▀████▀▄▀ █",
  "██▄ ▀▄▀▄ ▀▄▄▀ ▄▀▄▀ ▄██▄ ▀▄▀▄ ▀▄▄▀ ▄▀▄▀ ▄██▄ ▀▄▀█",
  "██ ▄▄ █ ▀▀  ▀▀ █ ▄▄ ██ ▄▄ █ ▀▀  ▀▀ █ ▄▄ ██ ▄▄ ██",
  "██ ██ █▄ ▄  ▄ ▄█ ██ ██ ██ █▄ ▄  ▄ ▄█ ██ ██ ██ ██",
  "██▄▄▄▄█ ▀▄  ▄▀ █▄▄▄▄██▄▄▄▄█ ▀▄  ▄▀ █▄▄▄▄██▄▄▄▄██",
  "███ ▀ ▄▄█ ▀▀ █▄▄ ▀ ████ ▀ ▄▄█ ▀▀ █▄▄ ▀ ████ ▀ ▄█",
  "██▀▄ ▀ ▄ ▄  ▄ ▄ ▀ ▄▀██▀▄ ▀ ▄ ▄  ▄ ▄ ▀ ▄▀██▀▄ ▀ █",
  "██ ▄▄ █ ▀▀▄▄▀▀ █ ▄▄ ██ ▄▄ █ ▀▀▄▄▀▀ █ ▄▄ ██ ▄▄ ██",
  "██ ██ █▄▄ ▀▀ ▄▄█ ██ ██ ██ █▄▄ ▀▀ ▄▄█ ██ ██ ██ ██",
  "██▄▄▄▄█ ▀ ▄▄ ▀ █▄▄▄▄██▄▄▄▄█ ▀ ▄▄ ▀ █▄▄▄▄██▄▄▄▄██",
  "███▀▄▀ ▄▀▄  ▄▀▄ ▀▄▀████▀▄▀ ▄▀▄  ▄▀▄ ▀▄▀████▀▄▀ █",
  "██▄ ▀▄▀▄ ▀▄▄▀ ▄▀▄▀ ▄██▄ ▀▄▀▄ ▀▄▄▀ ▄▀▄▀ ▄██▄ ▀▄▀█",
  "██ ▄▄ █ ▀▀  ▀▀ █ ▄▄ ██ ▄▄ █ ▀▀  ▀▀ █ ▄▄ ██ ▄▄ ██",
  "██ ██ █▄ ▄  ▄ ▄█ ██ ██ ██ █▄ ▄  ▄ ▄█ ██ ██ ██ ██",
  "████████████████████████████████████████████████",
];

/** The rest of a connect, once the VTA is known: the number, then approval as FAKE_HCP_MODE says. */
function connect({ withLink }) {
  event("connected", { mediator: "did:example:test-mediator" });
  if (withLink) {
    process.stderr.write("Scan this with your phone (AI agents, Connect):\n\n" + art.join("\n") + "\n\n");
    process.stderr.write(`  link          ${link}\n`);
  }
  process.stderr.write("Type this number on your phone:\n\n    1234\n\nWaiting for your approval on the phone…\n");
  // One scan writes no link: the phone already has it from the code.
  event(
    "link-shown",
    withLink ? { link, matchNumber: "1234", threadId: thread } : { matchNumber: "1234", threadId: thread },
  );
  event("held", { attempt: 1, retryAfter: 5, threadId: thread });
  approval();
}

if (awaitVta) {
  const askLink =
    "https://link.example.invalid/t#_from=did:peer:2.Ez6LSfake.Vz6Mkfake&_id=00000000-0000-4000-8000-000000000001&_agent=did:key:z6MkFakeAgent&_exp=1&_label=Example&_type=/vti/flow/vta-ask/0.1";
  // The drawing's top half, then (FAKE_QR_SPLIT_MS later, when set) the rest and the link.
  process.stderr.write(
    "Scan this with your phone (AI agents, Connect) to say which VTA to ask:\n\n" + art.slice(0, 12).join("\n") + "\n",
  );
  const restText = `${art.slice(12).join("\n")}\n  link          ${askLink}\n  agent         did:key:z6MkFakeAgent\n\nWaiting for your phone to answer…\n`;
  const splitByte = Number(process.env.FAKE_QR_SPLIT_BYTE_MS || 0);
  const rest = () => {
    if (!splitByte) return process.stderr.write(restText);
    // The part starts with a block character: one of its three bytes now, the other two (and the rest) later.
    const bytes = Buffer.from(restText, "utf8");
    process.stderr.write(bytes.subarray(0, 1));
    setTimeout(() => process.stderr.write(bytes.subarray(1)), splitByte);
  };
  const split = Number(process.env.FAKE_QR_SPLIT_MS || 0);
  if (split) setTimeout(rest, split);
  else rest();
  const answer = process.env.FAKE_VTA_ANSWER || "yes";
  setTimeout(
    () => {
      if (answer === "no") {
        process.stderr.write("Your phone said no. Nothing was asked.\n");
        process.exit(3);
      }
      if (answer === "none") {
        process.stderr.write("No answer came from your phone before the code expired.\n");
        process.exit(4);
      }
      process.stderr.write("Your phone named the VTA did:example:lab-vta.\n");
      connect({ withLink: false });
    },
    Number(process.env.FAKE_VTA_ANSWER_MS || 50),
  );
} else {
  connect({ withLink: true });
}

function approval() {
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
}
