#!/usr/bin/env node
// k23-0.mjs: agent connect 7.23's K23-0 (step 0.1(r), (s) and (t)), against the lab VTA `lab/vta.sh` started.
//
//   node k23-0.mjs > fixtures/k23-0-<version>.json
//
// A credential whose subject is a persona the VTA holds, presented with `vault/credentials/present/0.1` from an
// administrator entry in Keyring's `grantAdmin` shape, with no consent call before it. It records:
//   - (s), the entry: the entry's `capabilities` from `acl/list` 0.4, and whether `auth/whoami` holds `credential-present`;
//   - (r) and (t): the present naming every claim; naming a claim the credential does not carry (`id`); naming one
//     claim (`wouldOverDisclose`); and `consent/list` 1.1 before and after;
//   - the control: the same present from an `application` entry, under `listed` and under `ceiling` capabilities.
// The did:key positive control is `k23-0-didkey.mjs`. The README's "K23-0" section says what the recording found.
//
// DECLARED FIXTURE STEP: the credential is lab-issued. It is a Data Integrity `eddsa-jcs-2022` VC signed here by a
// fresh did:key issuer, its subject a persona the lab VTA holds, put in the vault with `vault/credentials/receive/0.1`
// as `ldp_vc`. (The SD-JWT-VC half of (s) cannot be staged this way at vta 0.87.2: receive takes only `ldp_vc` or
// `mso_mdoc`.) Raw output, not through record.mjs: the throwaway DIDs and ids differ on every run.

import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { identityFromSeed, mintIdentity } from "./identity.mjs";
import { secure } from "./proof.mjs";
import { call, signIn } from "./vta.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
let lab;
try {
  lab = JSON.parse(execFileSync(`${here}lab/vta.sh`, ["status"], { encoding: "utf8" }));
} catch {
  console.error("no lab VTA is running: start one with `lab/vta.sh up <vta binary> <commit>`");
  process.exit(2);
}
const at = { baseUrl: lab.baseUrl, vtaDid: lab.vtaDid };
const seeded = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(lab.adminSeedFile, "utf8").trim(), "hex")));
const A = await signIn({ ...at, identity: seeded });
const B32 = "abcdefghijklmnopqrstuvwxyz234567";
const uniq = () => Array.from(randomBytes(10), (b) => B32[b % 32]).join("");
const code = (a) => (a.ok ? "ok" : (a.code ?? `http ${a.status}`));
const wireTime = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const out = { era: { vta: lab.source.version, commit: lab.source.commit, binarySha256: lab.binarySha256, mediator: "none (HTTPS binding only)" } };

// A persona the VTA holds (as Keyring makes one), the credential's subject.
const contextId = `keyring-persona-${uniq()}`;
await call(A, "vta/contexts/create/1.0", { id: contextId, name: "Persona" });
const p = await call(A, "vta/webvh/dids/create/1.2", { contextId, url: `${lab.baseUrl.replace("127.0.0.1", "localhost")}/personas/${contextId}`, setPrimary: true });
const persona = p.payload.did;

// The lab-issued credential.
const issuer = mintIdentity();
const vc = secure(
  {
    "@context": ["https://www.w3.org/ns/credentials/v2"],
    id: `urn:uuid:${randomUUID()}`,
    type: ["VerifiableCredential", "LabMembershipCredential"],
    issuer: issuer.did,
    validFrom: wireTime(new Date(Date.now() - 60e3)),
    validUntil: wireTime(new Date(Date.now() + 86400e3)),
    credentialSubject: { id: persona, givenName: "Ada", memberOf: "Lab community" },
  },
  { verificationMethod: issuer.authVm, edSecret: issuer.edSecret, created: wireTime() },
);
const received = await call(A, "vault/credentials/receive/0.1", { credential: vc, contextId, format: "ldp_vc", id: `lab-card-${uniq()}` });
out.receive = { code: code(received), answer: received.ok ? received.payload : received.message ?? null };
const credId = received.payload?.id;

// Keyring's own administrator entry, as grantAdmin writes it at acl 0.3.
const keyring = mintIdentity();
out.keyringAdminGrant = code(await call(A, "acl/grant/0.3", { entry: { subject: keyring.did, role: "admin", label: "Keyring (K23-0)", act: { scope: "all" }, keys: { scope: "all" }, capabilities: { scope: "ceiling" }, purposes: { scope: "any" } } }));
const K = await signIn({ ...at, identity: keyring });
const listed = await call(A, "acl/list/0.4", { subjectPrefix: keyring.did });
const entry = (listed.payload?.entries ?? []).find((e) => e.subject === keyring.did);
const who = await call(K, "auth/whoami/0.1");
const caps = [...(who.payload?.capabilities ?? [])].sort();
out.s_capability = { entryCapabilities: entry?.capabilities, explicitList: entry?.capabilities?.scope === "listed", whoamiCount: caps.length, holdsCredentialPresent: caps.includes("credential-present") };

const present = (session, claims, extra = {}) =>
  call(session, "vault/credentials/present/0.1", { id: credId, audience: "did:example:verifier", nonce: uniq(), claims, purpose: "K23-0 lab case", ...extra });

// (r): present from Keyring's administrator session, with no consent call before it.
const all = ["givenName", "memberOf"];
const grantsBefore = await call(K, "consent/list/1.1", {});
const withId = await present(K, ["id", ...all]);
out.r_withIdNamed = { code: code(withId), details: withId.payload?.details ?? null };
const r = await present(K, all);
out.r_present = { code: code(r), disclosed: r.payload?.disclosed, presentationBytes: r.ok ? Buffer.byteLength(JSON.stringify(r.payload.presentation)) : undefined, details: r.ok ? undefined : r.payload?.details ?? r.message };
const consents = await call(K, "consent/list/1.1", {});
const n = (a) => (Array.isArray(a.payload?.grants) ? a.payload.grants.length : undefined);
out.r_consentListed = { task: "consent/list/1.1", code: code(consents), grantsBefore: n(grantsBefore), grantsAfter: n(consents), mentionsTheCredential: JSON.stringify(consents.payload ?? {}).includes(credId) };
// Fact 4 with a Data Integrity credential: one claim named.
const one = await present(K, ["givenName"]);
out.fact4_oneClaim = { code: code(one), details: one.payload?.details ?? one.message ?? null };

// CONTROL: an application entry (an agent's), acting in the persona's context, is refused the capability.
for (const scope of ["listed", "ceiling"]) {
  const agent = mintIdentity();
  const g = await call(A, "acl/grant/0.3", { entry: { subject: agent.did, role: "application", act: { scope: "contexts", contexts: [contextId] }, keys: { scope: "none" }, capabilities: scope === "ceiling" ? { scope: "ceiling" } : { scope: "listed", grants: [{ capability: "memory-read" }] }, purposes: { scope: "listed", purposes: ["personalisation"] }, label: `K23-0 control ${scope}` } });
  const S = await signIn({ ...at, identity: agent });
  const c = await present(S, all);
  out[`CONTROL_application_${scope}`] = { grant: code(g), present: code(c), message: c.ok ? "PRESENTED (would be a finding)" : c.message ?? null };
  await call(A, "acl/revoke/0.3", { subject: agent.did, revocation: { kind: "entry" } });
}
await call(A, "acl/revoke/0.3", { subject: keyring.did, revocation: { kind: "entry" } });
console.log(JSON.stringify(out, null, 1));
