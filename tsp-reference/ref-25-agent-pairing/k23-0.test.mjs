// K23-0 (agent connect 7.23), read with no VTA running: what the README's "K23-0" table says is asserted here on
// the two recordings, fixtures/k23-0-0.87.2.json (k23-0.mjs) and fixtures/k23-0-didkey-0.87.2.json
// (k23-0-didkey.mjs). A re-recording that says something else fails here until the README is read against it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const recorded = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const persona = recorded("k23-0-0.87.2");
const didKey = recorded("k23-0-didkey-0.87.2");
const FIG = "bf35b67872f91ca87d572d95967cb59af6ee2d35";

test("both recordings are of VTI-Fig, vta 0.87.2, and both credentials were received", () => {
  assert.deepEqual(persona.era, { vta: "0.87.2", commit: FIG, binarySha256: "1fa42cb3473c8dba1913156689726137f09b0789f96a661e0bc658d16a6c9a66", mediator: "none (HTTPS binding only)" });
  // The did:key run's copy of the script kept the short commit only.
  assert.deepEqual(didKey.era, { vta: "0.87.2", commit: FIG.slice(0, 9) });
  assert.equal(persona.receive.code, "ok");
  assert.equal(persona.receive.answer.status, "valid");
  assert.equal(didKey.receive, "ok");
  assert.equal(didKey.subject, "did:key from vta create-did-key");
});

test("(s), the entry: Keyring's administrator entry is `ceiling`, with no explicit list, and holds credential-present", () => {
  assert.equal(persona.keyringAdminGrant, "ok");
  assert.deepEqual(persona.s_capability, { entryCapabilities: { scope: "ceiling" }, explicitList: false, whoamiCount: 27, holdsCredentialPresent: true });
});

test("(t): a persona-subject credential is refused at the consent record's did:key check (VTI-45)", () => {
  assert.equal(persona.r_present.code, "malformedRequest");
  assert.match(persona.r_present.details, /consent dataSubject not a did:key: .*did:webvh:.*:personas:keyring-persona-[a-z2-7]+ is not a did:key$/);
  assert.equal(persona.r_present.disclosed, undefined);
  // The same refusal is not a claims problem: a claim the credential does not carry is refused before it, by name.
  assert.deepEqual(persona.r_withIdNamed, { code: "vault/credentials/present:claimNotHeld", details: { claims: ["id"] } });
});

test("(t), the positive control: the same present with a did:key subject the VTA holds presents both claims", () => {
  assert.deepEqual(didKey.present, { code: "ok", disclosed: ["givenName", "memberOf"], presentationBytes: 1514 });
});

test("(t), one claim: a Data Integrity credential cannot disclose less, so naming one is wouldOverDisclose", () => {
  assert.deepEqual(persona.fact4_oneClaim, { code: "vault/credentials/present:wouldOverDisclose", details: { undisclosed: ["memberOf"] } });
});

test("(r): consent/list 1.1 lists nothing before or after, on the refused present and on the one that succeeded", () => {
  for (const [name, listed] of [["persona", persona.r_consentListed], ["did:key", didKey.consentList]]) {
    assert.equal(listed.grantsBefore, 0, name);
    assert.equal(listed.grantsAfter, 0, name);
    assert.equal(listed.mentionsTheCredential, false, name);
  }
  assert.equal(persona.r_consentListed.code, "ok");
  // Not a broken probe: the present it brackets succeeded, so a record was made (README: "made, not listable").
  assert.equal(didKey.present.code, "ok");
});

test("the control: an application entry is refused CredentialPresent under listed and under ceiling", () => {
  for (const scope of ["listed", "ceiling"]) {
    const c = persona[`CONTROL_application_${scope}`];
    assert.equal(c.grant, "ok", scope);
    assert.equal(c.present, "permissionDenied", scope);
    assert.match(c.message, /does not carry the CredentialPresent capability$/, scope);
  }
});
