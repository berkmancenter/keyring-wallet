#!/usr/bin/env node
// k23-0-didkey.mjs: K23-0's positive control, against the lab VTA `lab/vta.sh` started.
//
//   node k23-0-didkey.mjs <did:key the VTA holds> <its context id> > fixtures/k23-0-didkey-<version>.json
//
// The same present as k23-0.mjs, of the same kind of credential, but its subject is a did:key the VTA holds in a
// context instead of a persona. If this presents and the persona-subject one does not, the refusal is about the
// subject's DID method, not the present, the entry or the credential (VTI-45). It also records `consent/list` 1.1
// before and after a present that succeeded, for (r).
//
// DECLARED FIXTURE STEPS:
//   - the credential is lab-issued, as in k23-0.mjs;
//   - the did:key holder cannot be made in-band: `keys/create` and `keys/import` name a key by an identifier held to
//     `[A-Za-z0-9._-]`, at most 64 bytes, and a did:key holder is looked up as `<did>#<multibase>`. So it is made with
//     the VTA's offline CLI, `vta create-did-key`, which needs the VTA unsealed (`lab/unseal.mjs`), and the VTA is
//     re-sealed afterwards (`vta bootstrap-admin --did <admin>`). The README's "K23-0" section has the commands.
// Raw output, not through record.mjs.

import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { identityFromSeed, mintIdentity } from "./identity.mjs";
import { secure } from "./proof.mjs";
import { call, signIn } from "./vta.mjs";

const [subject, contextId] = process.argv.slice(2);
if (!subject?.startsWith("did:key:") || !contextId) {
  console.error("usage: node k23-0-didkey.mjs <did:key the VTA holds> <its context id>");
  process.exit(2);
}
const here = fileURLToPath(new URL(".", import.meta.url));
let lab;
try {
  lab = JSON.parse(execFileSync(`${here}lab/vta.sh`, ["status"], { encoding: "utf8" }));
} catch {
  console.error("no lab VTA is running: start one with `lab/vta.sh up <vta binary> <commit>`");
  process.exit(2);
}
const at = { baseUrl: lab.baseUrl, vtaDid: lab.vtaDid };
const A = await signIn({ ...at, identity: identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(lab.adminSeedFile, "utf8").trim(), "hex"))) });
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const uniq = () => Array.from(randomBytes(10), (b) => B32[b % 32]).join("");
const code = (a) => (a.ok ? "ok" : (a.code ?? `http ${a.status}`));
const wireTime = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const out = { era: { vta: lab.source.version, commit: lab.source.commit.slice(0, 9) }, subject: "did:key from vta create-did-key" };

const issuer = mintIdentity();
const vc = secure(
  { "@context": ["https://www.w3.org/ns/credentials/v2"], id: `urn:uuid:${randomUUID()}`, type: ["VerifiableCredential", "LabMembershipCredential"], issuer: issuer.did, validFrom: wireTime(new Date(Date.now() - 60e3)), validUntil: wireTime(new Date(Date.now() + 86400e3)), credentialSubject: { id: subject, givenName: "Ada", memberOf: "Lab community" } },
  { verificationMethod: issuer.authVm, edSecret: issuer.edSecret, created: wireTime() },
);
const r = await call(A, "vault/credentials/receive/0.1", { credential: vc, contextId, format: "ldp_vc", id: `lab-card-${uniq()}` });
out.receive = code(r);
const keyring = mintIdentity();
await call(A, "acl/grant/0.3", { entry: { subject: keyring.did, role: "admin", label: "Keyring (K23-0 b)", act: { scope: "all" }, keys: { scope: "all" }, capabilities: { scope: "ceiling" }, purposes: { scope: "any" } } });
const K = await signIn({ ...at, identity: keyring });
const before = await call(K, "consent/list/1.1", {});
const p = await call(K, "vault/credentials/present/0.1", { id: r.payload?.id, audience: "did:example:verifier", nonce: uniq(), claims: ["givenName", "memberOf"], purpose: "K23-0 lab case" });
const after = await call(K, "consent/list/1.1", {});
const n = (a) => (Array.isArray(a.payload?.grants) ? a.payload.grants.length : undefined);
out.present = { code: code(p), disclosed: p.payload?.disclosed, presentationBytes: p.ok ? Buffer.byteLength(JSON.stringify(p.payload.presentation)) : undefined, details: p.ok ? undefined : p.payload?.details ?? p.message };
out.consentList = { grantsBefore: n(before), grantsAfter: n(after), mentionsTheCredential: JSON.stringify(after.payload ?? {}).includes(r.payload?.id ?? "nothing") };
await call(A, "acl/revoke/0.3", { subject: keyring.did, revocation: { kind: "entry" } });
console.log(JSON.stringify(out, null, 1));
