#!/usr/bin/env node
/**
 * The student runner's ACL, read from `pnm acl list --json` (its output, pnm's own lines and colour included), for the
 * classroom leg's shell (e2e/gate/legs/classroom.sh). Node built-ins only.
 *
 * The student phone stays linked between runs (README, "Why the student phone keeps its link"): its own admin key is
 * the one entry the leg never removes. Everything else made since the leg's start is the leg's, and goes in cleanup.
 *
 *   pnm … acl list --json | node acl.mjs phone-key <since>        the phone's admin DID linked since <since>, or exit 1
 *   pnm … acl list --json | node acl.mjs has <did>                exit 0 when <did> holds an entry, 1 when not
 *   pnm … acl list --json | node acl.mjs made-since <t0> [<keep>] every subject created at or after <t0>, but <keep>
 *
 * Exit 2: the list could not be read.
 *
 * @module e2e/classroom/acl
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The labels a phone's own grant carries (the runner's admin creates it: keys_since in e2e/gate/lib.sh). */
export const PHONE_LABELS = Object.freeze(["keyring-admin", "keyring-phone"]);

/** An ISO stamp the leg uses (`stamp` in lib.sh): anything else would compare below every date. */
export const isStamp = (s) => /^20\d\d-[01]\d-[0-3]\dT/.test(String(s ?? ""));

/**
 * The ACL entries in pnm's output: its first line that opens a JSON list of objects, read to that list's end (as
 * keys_since reads it), escapes stripped. Throws when there is none.
 */
export function readAcl(text) {
  const lines = String(text ?? "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .split("\n");
  for (let n = 0; n < lines.length; n++) {
    if (!lines[n].trim().startsWith("[")) continue;
    const rest = lines.slice(n);
    // The list may be followed by other lines: try the longest prefix that parses.
    for (let end = rest.length; end > 0; end--) {
      try {
        const v = JSON.parse(rest.slice(0, end).join("\n"));
        if (Array.isArray(v) && v.every((e) => e && typeof e === "object")) return v;
        break;
      } catch {
        /* a shorter prefix */
      }
    }
  }
  throw new Error("no ACL list in pnm's output");
}

/**
 * The phone's admin DID among `entries`: the newest phone-labelled entry created at or after `since` (the link's own
 * start). A link leaves one: the temporary key it rotated from is gone once it is linked (run-vta-link.js checks that).
 */
export function phoneKey(entries, since) {
  if (!isStamp(since)) throw new Error(`"${since}" is not an ISO start time`);
  const fresh = entries
    .filter((e) => PHONE_LABELS.includes(e.label) && String(e.createdAt ?? "") >= since)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return fresh[0]?.subject ?? null;
}

/** Whether `did` holds an entry. */
export const hasEntry = (entries, did) => entries.some((e) => e.subject === did);

/**
 * Every subject created at or after `t0`, never `keep` (the student phone's own key): what the leg made and removes.
 * Includes what the phone itself created during the run (the Tutor's key, each school's reader), whatever its label.
 */
export function madeSince(entries, t0, keep = "") {
  if (!isStamp(t0)) throw new Error(`"${t0}" is not an ISO start time`);
  return [...new Set(entries.filter((e) => String(e.createdAt ?? "") >= t0 && e.subject !== keep).map((e) => e.subject))];
}

async function main() {
  const [cmd, a, b] = process.argv.slice(2);
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  let entries;
  try {
    entries = readAcl(text);
  } catch (err) {
    console.error(`acl.mjs: ${err.message}`);
    process.exit(2);
  }
  if (cmd === "phone-key") {
    const did = phoneKey(entries, a);
    if (!did) process.exit(1);
    console.log(did);
  } else if (cmd === "has") process.exit(hasEntry(entries, a) ? 0 : 1);
  else if (cmd === "made-since") for (const s of madeSince(entries, a, b)) console.log(s);
  else {
    console.error("usage: acl.mjs phone-key <since> | has <did> | made-since <t0> [<keep>]");
    process.exit(2);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
