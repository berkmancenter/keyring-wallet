/**
 * The lab owner's grant for the phone, a declared lab deviation (companion 2026-11-28-al-2, finding 6, deviation 3):
 * the phone links the lab VTA by its address, shows its temporary key, and the owner's grant for that key is written
 * by ref-25's administrator, on the lab's own VTA, as `acl/grant` 0.3 with the entry ref-25's K23-0 case gives Keyring
 * (`k23-0.mjs`). A person on the Farm gets the same grant from their VTA's operator; nothing here reaches the Farm.
 *
 * `adminEntry` and `grantProblems` are pure. `grantAdmin` signs in with ref-25's own client (`vta.mjs`, `identity.mjs`,
 * loaded only when it runs, so the tests need no package) at the lab VTA's loopback URL.
 *
 * This is the link's grant, never the pairing's: the agent's entry is made by the phone, at Approve (§3.2).
 *
 * @module e2e/lab-agent-connect/lib/grant
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/** The phone's entry: an unrestricted administrator, as Keyring needs to connect an agent (§3.15's `auth/whoami` guard). */
export const adminEntry = (subject) => ({
  subject,
  role: "admin",
  label: "Keyring (lab leg)",
  act: { scope: "all" },
  keys: { scope: "all" },
  capabilities: { scope: "ceiling" },
  purposes: { scope: "any" },
});

/** Why `subject` is not a key the phone showed for the link: the link step's temporary key is a `did:key`. */
export function grantProblems(subject, { baseUrl }) {
  const out = [];
  if (!/^did:key:z[1-9A-HJ-NP-Za-km-z]+$/.test(String(subject ?? "").trim()))
    out.push(`the phone's temporary key is not a did:key: ${String(subject).slice(0, 80)}`);
  let host = "";
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    out.push(`the lab VTA's base URL is not a URL: ${baseUrl}`);
  }
  if (host && !["127.0.0.1", "localhost", "::1"].includes(host))
    out.push(`the grant is written on the lab VTA's loopback URL only, not ${baseUrl}`);
  return out;
}

/** Grant `subject` the administrator entry at the lab VTA, as its administrator. Resolves to the VTA's answer code. */
export async function grantAdmin({ repo, baseUrl, vtaDid, adminSeedFile, subject }) {
  const problems = grantProblems(subject, { baseUrl });
  if (problems.length) throw new Error(problems.join("; "));
  const r25 = join(repo, "tsp-reference", "ref-25-agent-pairing");
  const { signIn, call } = await import(pathToFileURL(join(r25, "vta.mjs")).href);
  const { identityFromSeed } = await import(pathToFileURL(join(r25, "identity.mjs")).href);
  const seed = Uint8Array.from(Buffer.from(readFileSync(adminSeedFile, "utf8").trim(), "hex"));
  const admin = await signIn({ baseUrl, vtaDid, identity: identityFromSeed(seed) });
  const a = await call(admin, "acl/grant/0.3", { entry: adminEntry(subject.trim()) });
  if (!a.ok) throw new Error(`acl/grant refused: ${a.status} ${a.code ?? ""} ${a.message ?? ""}`.trim());
  return "ok";
}
