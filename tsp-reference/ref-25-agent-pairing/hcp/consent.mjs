// hcp/consent.mjs: the `task-consent/request/0.1` payload a VTA sends Keyring for an HCP grant.
//
// The VTA holds the CLI's `hcp/grants/request` and asks the person's phone to approve it. The effects are the V0
// contract of VTI `docs/05-design-notes/hcp.md` §5.1 (VTI 0cc18df23, blob 06537e4f6): one `hcpClient`, one
// `hcpCategory` per category, one `hcpPurpose` per purpose, `hcpUseUntil`, `hcpGrantTerm` and `hcpDirectives`. The
// backlog brief's Section B part 2 fixes the framework members. The thread is not in the payload: the document that
// carries it names the held `grants/request` as its `parentThreadId`. This is the rung's reading of §5.1, written
// apart from Keyring, which reads such a payload in `hcp/approvals.ts`.
//
//   node hcp/consent.mjs --record    rewrites fixtures/hcp-consent-request.json from RECORD_INPUTS below

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const HCP_GRANTS_REQUEST = "https://trusttasks.org/spec/hcp/grants/request/0.1";
/** The six effect kinds of §5.1, in the order the VTA sends them. */
export const HCP_EFFECT_KINDS = ["hcpClient", "hcpCategory", "hcpPurpose", "hcpUseUntil", "hcpGrantTerm", "hcpDirectives"];
/** The consent request lapses 5 minutes after the VTA holds the grant request. */
export const HCP_CONSENT_WINDOW_MS = 5 * 60 * 1000;
/** Every HCP demo grant is temporary, for 4 hours. */
export const HCP_GRANT_SECONDS = 4 * 60 * 60;

const URN_UUID = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** `a`, `a and b`, `a, b and c`. */
const list = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
/** `general_preferences` as people read it: `general preferences`. */
const categoryWords = (category) => category.replace(/_/g, " ");
/** An RFC 3339 instant to the second, as the VTA writes one. */
const instant = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

function keepForSummary(maxUseSeconds) {
  const minutes = maxUseSeconds / 60;
  return `It can keep what it reads for up to ${minutes} ${minutes === 1 ? "minute" : "minutes"} after reading it.`;
}

function check(inputs) {
  const { clientVid, clientName, operator, threadId, categories, purposes, maxUseSeconds, heldAt } = inputs;
  const text = (v) => typeof v === "string" && v.length > 0;
  if (!text(clientVid) || !text(clientName)) throw new Error("clientVid and clientName are required");
  if (!operator || !text(operator.id) || !text(operator.name)) throw new Error("operator needs an id and a name");
  if (!URN_UUID.test(threadId)) throw new Error("threadId is a urn:uuid v4");
  if (!Array.isArray(categories) || categories.length === 0) throw new Error("categories is a non-empty list");
  for (const c of categories) {
    const ok = text(c?.category) && text(c.description) && Array.isArray(c.actions) && c.actions.length > 0 && c.actions.every(text);
    if (!ok) throw new Error("each category has a category, a description and actions");
  }
  if (!Array.isArray(purposes) || purposes.length === 0) throw new Error("purposes is a non-empty list");
  if (!purposes.every((p) => text(p?.purpose) && text(p.description))) throw new Error("each purpose has a purpose and a description");
  // Whole minutes, so that the summary's number is the detail's.
  if (!Number.isInteger(maxUseSeconds) || maxUseSeconds <= 0 || maxUseSeconds % 60 !== 0) {
    throw new Error("maxUseSeconds is a positive whole number of minutes");
  }
  if (typeof inputs.followsDirectives !== "boolean") throw new Error("followsDirectives is true or false");
  if (!Number.isFinite(Date.parse(heldAt))) throw new Error("heldAt is an instant");
  if (!text(inputs.challenge) || !text(inputs.payloadDigest)) throw new Error("challenge and payloadDigest are required");
}

/**
 * The payload of the `task-consent/request/0.1` the VTA sends for an HCP grant, its members in the order of the
 * schema's `propertyOrder`. `heldAt` is when the VTA held the grant request (an ISO-8601 instant); the grant's term
 * ends 4 hours after it at the latest.
 */
export function hcpConsentRequest(inputs) {
  check(inputs);
  const { clientVid, clientName, operator, categories, purposes, maxUseSeconds, followsDirectives, heldAt } = inputs;
  const { challenge, payloadDigest } = inputs;
  const held = Date.parse(heldAt);
  const effects = [
    {
      kind: "hcpClient",
      summary: `Run by ${operator.name}.`,
      detail: { clientId: clientVid, name: clientName, operator: { id: operator.id, name: operator.name } },
    },
    ...categories.map((c) => ({
      kind: "hcpCategory",
      summary: `It can ${list(c.actions)} your ${categoryWords(c.category)}.`,
      detail: { category: c.category, description: c.description, actions: [...c.actions] },
    })),
    ...purposes.map((p) => ({
      kind: "hcpPurpose",
      summary: `To ${p.description}.`,
      detail: { purpose: p.purpose, description: p.description },
    })),
    { kind: "hcpUseUntil", summary: keepForSummary(maxUseSeconds), detail: { maxUseSeconds } },
    {
      kind: "hcpGrantTerm",
      summary: "For 4 hours from when you approve.",
      detail: { persistence: "temporary", expiresAt: instant(held + HCP_GRANT_SECONDS * 1000) },
    },
    {
      kind: "hcpDirectives",
      summary: followsDirectives
        ? "It follows the instructions you give it about answering."
        : "It does not say it follows the instructions you give it.",
      detail: { followsDirectives },
    },
  ];
  return {
    challenge,
    taskType: HCP_GRANTS_REQUEST,
    payloadDigest,
    sideEffects: "mutating",
    exposure: { discloses: "secret", actsAsSubject: false },
    effects,
    requester: clientVid,
    approverSet: "owner",
    minApprovals: 1,
    excludeRequester: true,
    expiresAt: new Date(held + HCP_CONSENT_WINDOW_MS).toISOString(),
  };
}

/**
 * The fixture's inputs: the match-number vectors' first case (its thread and its `did:key`), and the grant Keyring's
 * own approval fixture (`hcp/__tests__/fixtures/hcpApproval.ts`) describes. `challenge` and `payloadDigest` are fixed
 * stand-ins of the right form (the digest is the schema's own example), not computed over a grant request.
 */
export const RECORD_INPUTS = {
  clientVid: "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK",
  clientName: "hcp-cli",
  operator: { id: "did:web:labs.example", name: "Example Labs" },
  threadId: "urn:uuid:7c2a9e41-5b3d-4f6a-8e1c-0a9b8d7c6e51",
  categories: [{ category: "general_preferences", description: "General preferences", actions: ["read"] }],
  purposes: [{ purpose: "https://registry.trustoverip.org/dtg/purpose/personalisation/1", description: "tailor its answers" }],
  maxUseSeconds: 600,
  followsDirectives: true,
  heldAt: "2026-11-27T10:00:00.000Z",
  challenge: "hcp-rung-challenge-7c2a9e41-5b3d",
  payloadDigest: "zQmbWqxBEKC3P8tqsKc98xmWNzrzDtRLMiMPL8wBuTGsMnR",
};

export const RECORD_FILE = new URL("../fixtures/hcp-consent-request.json", import.meta.url);

/**
 * The fixture: its inputs, the `parentThreadId` of the document that carries the payload (the held `grants/request`'s
 * `threadId`), and the payload `hcpConsentRequest` gives for them. Version 2: the §5.1 effects.
 */
export const recordFixture = () => ({
  version: 2,
  inputs: RECORD_INPUTS,
  parentThreadId: RECORD_INPUTS.threadId,
  payload: hcpConsentRequest(RECORD_INPUTS),
});

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (!process.argv.includes("--record")) {
    console.error("usage: node hcp/consent.mjs --record");
    process.exit(2);
  }
  writeFileSync(RECORD_FILE, `${JSON.stringify(recordFixture(), null, 2)}\n`);
  console.log(`wrote ${fileURLToPath(RECORD_FILE)}`);
}
