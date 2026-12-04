#!/usr/bin/env python3
"""Vectors for D63's pairing: the three signed messages, the naming fingerprint, and the link's mediator registry.

docs/plans/agent-connect-plan/2026-12-01-bam-4.md, findings 2, 3, 6 and 8, and 2026-12-02-bam-5.md, R1 to R11. Keyring
publishes these files in packages/core/src/modules/connected-agents/vectors/, and the plugin copies them unchanged
into its tests/fixtures/agent-connect/, as it did introduction.json.

TEST KEYS ONLY. Every key below comes from a fixed, public seed, so anyone can sign with it. Never use one outside a test.

Independent of both implementations, as control_message_vectors.py is: its Ed25519 (RFC 8032's reference code), JCS
and base58btc are reused from there, and no library Keyring or the plugin uses is imported. Deterministic: running it
again writes the same files.

    python3 scripts/agent-connect/pairing_vectors.py --messages > \\
        packages/core/src/modules/connected-agents/vectors/pairing.json
    python3 scripts/agent-connect/pairing_vectors.py --fingerprint > \\
        packages/core/src/modules/connected-agents/vectors/fingerprint.json
    python3 scripts/agent-connect/pairing_vectors.py --mediators > \\
        packages/core/src/modules/connected-agents/vectors/mediators.json
"""

import base64
import hashlib
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from control_message_vectors import b58encode, did_key, jcs, secret_to_public, sign, verify  # noqa: E402


def test_seed(label):
    # A label of its own, so these keys never equal the chat vectors' keys.
    return hashlib.sha256(("keyring agent-connect pairing vectors 1, test keys only: " + label).encode()).digest()


KEYS = {name: test_seed(name) for name in ("agent", "claimant", "otherClaimant", "otherAgent")}
DIDS = {name: did_key(secret_to_public(s)) for name, s in KEYS.items()}

MEDIATOR_ID = "wm"
MEDIATOR_HOST = "mediator-v2.asml.berkmancenter.org"
# The link's _id: 22 characters (bam-4 finding 3).
REQUEST_ID = "Q7m2X9k4Lr8Vd1nT3pW6sA"
OTHER_REQUEST_ID = "J5b8Nq2Zt6Hc9Rw1Ym4UeD"
assert len(REQUEST_ID) == len(OTHER_REQUEST_ID) == 22
AGENT_NAME = "Notes helper"

VTA_WEBVH = "did:webvh:QmVtaScid:vta.example.org"
VTA_WEB = "did:web:vta.example.org"
OTHER_VTA = "did:webvh:QmOtherScid:other-vta.example.org"
GRANTER_KEY = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK"
GRANTER_PEER = (
    "did:peer:2.Ez6LSbysY2xFMRpGMhb7tFTLMpeuPRaqaWM1yECx2AtzE3KCc"
    ".Vz6MkqRYqQiSgvZQdnBytw86Qbs2ZWUkGv22od935YF4s8M7V"
    ".SeyJ0IjoiZG0iLCJzIjoiaHR0cHM6Ly9leGFtcGxlLmNvbS9lbmRwb2ludCJ9"
)

# The agent's clock: issuedAt and graceEndsAt are on it (R3). Pinned in the past, as the chat vectors' NOW is.
# graceEndsAt is the code's deadline plus 120 s, so at most 420 s after a verdict; 210 s here, as R3's own example.
ISSUED = "2026-12-04T12:00:00Z"
GRACE_ENDS = "2026-12-04T12:03:30Z"
# The number the agent drew for these vectors.
DRAWN = "004217"

PREFIX = "keyring/agent/"
GOOD_PROOF = {"type": "DataIntegrityProof", "cryptosuite": "eddsa-jcs-2022", "proofPurpose": "assertionMethod"}


def uuid(n):
    return "urn:uuid:00000000-0000-4000-9000-%012d" % n


def signed(sender, recipient, type_, payload, doc_id, version=None, proof=None):
    """A document as every chat and control message is (bam-4 finding 6), signed by `sender`'s test key."""
    document = {
        "type": PREFIX + type_,
        "id": doc_id,
        "issuer": DIDS[sender],
        "recipient": DIDS[recipient],
        "issuedAt": ISSUED,
        "payload": {"version": version or type_.rsplit("/", 1)[1], **payload},
    }
    vm = DIDS[sender] + "#" + DIDS[sender][len("did:key:"):]
    config = {**GOOD_PROOF, **(proof or {}), "created": ISSUED, "verificationMethod": vm}
    data = hashlib.sha256(jcs(config).encode()).digest() + hashlib.sha256(jcs(document).encode()).digest()
    signature = sign(KEYS[sender], data)
    assert verify(secret_to_public(KEYS[sender]), data, signature)
    return {**document, "proof": {**config, "proofValue": "z" + b58encode(signature)}}


def claim(doc_id, sender="claimant", recipient="agent", proof=None, **over):
    payload = {"requestId": REQUEST_ID, "claimant": DIDS[sender], "replyMediator": MEDIATOR_HOST, **over}
    return signed(sender, recipient, "pair-claim/1.0", payload, uuid(doc_id), proof=proof)


def number(doc_id, sender="claimant", recipient="agent", **over):
    payload = {
        "requestId": REQUEST_ID,
        "agentDid": DIDS["agent"],
        "claimant": DIDS[sender],
        "number": DRAWN,
        "vtaDid": VTA_WEBVH,
        "granterDid": GRANTER_KEY,
        **over,
    }
    return signed(sender, recipient, "pair-number/1.0", payload, uuid(doc_id))


def verdict(doc_id, payload, sender="agent", recipient="claimant", version="1.0"):
    body = {"requestId": REQUEST_ID, **payload}
    return signed(sender, recipient, "pair-verdict/" + version, body, uuid(doc_id), version=version)


def altered(document, drop=(), **payload):
    """The document with payload members changed after it was signed: its proof no longer verifies."""
    body = {k: v for k, v in {**document["payload"], **payload}.items() if k not in drop}
    return {**document, "payload": body}


def without(document, member):
    """The document signed again without `member`: its proof verifies, and its schema fails."""
    payload = {k: v for k, v in document["payload"].items() if k != "version" and k != member}
    type_ = document["type"][len(PREFIX):]
    sender = next(name for name, did in DIDS.items() if did == document["issuer"])
    recipient = next(name for name, did in DIDS.items() if did == document["recipient"])
    return signed(sender, recipient, type_, payload, document["id"], version=document["payload"]["version"])


# Who checks what. The agent checks a claim and a number, and knows the claimant of the first claim (finding 2).
# The phone checks a verdict (R9). Each receiver is the link's own: _id, _from and _m (expanded by the registry).
AT_AGENT = {"did": DIDS["agent"], "requestId": REQUEST_ID, "mediator": MEDIATOR_HOST, "claimant": DIDS["claimant"]}
AT_PHONE = {"did": DIDS["claimant"], "requestId": REQUEST_ID, "agent": DIDS["agent"]}
# For a number, the agent's state too: the number it drew, and the pin it holds (finding 7), if any.
NO_PIN = {**AT_AGENT, "drew": DRAWN}
PINNED = {**AT_AGENT, "drew": DRAWN, "pinnedVta": VTA_WEBVH, "pinnedGranter": GRANTER_KEY}


def case(name, receiver, document, reason=None):
    out = {"name": name, "receiver": receiver, "document": document, "expect": "refuse" if reason else "accept"}
    if reason:
        out["reason"] = reason
    return out


def answered(name, receiver, document, result, code=None):
    """A number that passes every check, and the verdict the agent answers with its state."""
    out = {"name": name, "receiver": receiver, "document": document, "verdict": {"result": result}}
    if code:
        out["verdict"]["code"] = code
    return out


def main_messages():
    valid = [
        case("a claim, replyMediator as the link's host", AT_AGENT, claim(1)),
        case("a claim, replyMediator as did:web of the link's host", AT_AGENT,
             claim(2, replyMediator="did:web:" + MEDIATOR_HOST)),
        case("a number: VTA did:webvh, granter did:key, leading zeros kept", AT_AGENT, number(3)),
        case("a number: VTA did:web, granter did:peer in its full long form", AT_AGENT,
             number(4, vtaDid=VTA_WEB, granterDid=GRANTER_PEER)),
        case("verdict waiting", AT_PHONE, verdict(5, {"result": "waiting"})),
        case("verdict proceed, with graceEndsAt", AT_PHONE,
             verdict(6, {"result": "proceed", "graceEndsAt": GRACE_ENDS})),
        case("verdict refused: numberMismatch", AT_PHONE, verdict(7, {"result": "refused", "code": "numberMismatch"})),
        case("verdict refused: expired", AT_PHONE, verdict(8, {"result": "refused", "code": "expired"})),
        case("verdict refused: claimed", AT_PHONE, verdict(9, {"result": "refused", "code": "claimed"})),
        case("verdict refused: pinMismatch", AT_PHONE, verdict(10, {"result": "refused", "code": "pinMismatch"})),
        case("verdict waiting at a higher minor, with a member this reader does not know: read normally (R6)",
             AT_PHONE, verdict(11, {"result": "waiting", "hint": "later"}, version="1.1")),
    ]
    refuse = [
        # Checked first, with the proof (finding 2 step 6; R6): exactly the row's members at 1.0, each of its form.
        case("a claim with a member 1.0 does not have", AT_AGENT, claim(20, note="hello"), "schema"),
        case("a claim without replyMediator", AT_AGENT, without(claim(21), "replyMediator"), "schema"),
        case("a number sent as a JSON number, not a string (R8)", AT_AGENT, number(22, number=4217), "schema"),
        case("a number of four digits (R8)", AT_AGENT, number(23, number="4217"), "schema"),
        case("a number with a letter (R8)", AT_AGENT, number(24, number="00421a"), "schema"),
        case("a number with its space still in it (R8)", AT_AGENT, number(25, number="004 217"), "schema"),
        case("a granterDid with a fragment (R5)", AT_AGENT,
             number(26, granterDid=GRANTER_KEY + "#" + GRANTER_KEY[len("did:key:"):]), "schema"),
        case("a vtaDid with a query (R5)", AT_AGENT, number(27, vtaDid=VTA_WEBVH + "?versionId=1"), "schema"),
        case("a vtaDid with whitespace in it (R5)", AT_AGENT, number(28, vtaDid=VTA_WEBVH + " "), "schema"),
        case("verdict waiting with a code", AT_PHONE, verdict(29, {"result": "waiting", "code": "claimed"}), "schema"),
        case("verdict proceed without graceEndsAt", AT_PHONE, verdict(30, {"result": "proceed"}), "schema"),
        case("a claim whose payload.version is not its type's version", AT_AGENT,
             signed("claimant", "agent", "pair-claim/1.0",
                    {"requestId": REQUEST_ID, "claimant": DIDS["claimant"], "replyMediator": MEDIATOR_HOST},
                    uuid(44), version="1.1"), "schema"),
        # The proof: nothing in a document is believed until it verifies.
        case("a number changed after it was signed", AT_AGENT, altered(number(31), number="999999"), "proof"),
        case("a claim changed after it was signed", AT_AGENT,
             altered(claim(32), replyMediator="did:web:" + MEDIATOR_HOST), "proof"),
        case("a claim whose proof purpose is authentication, not assertionMethod", AT_AGENT,
             claim(33, proof={"proofPurpose": "authentication"}), "proof"),
        case("a claim whose proof names another cryptosuite", AT_AGENT,
             claim(34, proof={"cryptosuite": "eddsa-rdfc-2022"}), "proof"),
        # The issuer: the agent's recorded claimant (finding 2 step 6); the link's _from at the phone (R9).
        case("a number from another key than the first claim's", AT_AGENT, number(35, sender="otherClaimant"),
             "issuer"),
        # The recipient.
        case("a claim addressed to another agent", AT_AGENT, claim(36, recipient="otherAgent"), "recipient"),
        case("a number addressed to another agent", AT_AGENT, number(37, recipient="otherAgent"), "recipient"),
        # The request id and K_t.
        case("a claim for another request", AT_AGENT, claim(38, requestId=OTHER_REQUEST_ID), "request"),
        case("a number for another request", AT_AGENT, number(39, requestId=OTHER_REQUEST_ID), "request"),
        case("a number naming another agent as agentDid", AT_AGENT, number(40, agentDid=DIDS["otherAgent"]),
             "request"),
        # The claim's own members (finding 6; R11).
        case("a claim whose claimant is not its issuer", AT_AGENT, claim(41, claimant=DIDS["otherClaimant"]),
             "claimant"),
        case("a claim whose replyMediator is not the link's (R11)", AT_AGENT,
             claim(42, replyMediator="other-mailbox.example.org"), "replyMediator"),
        case("a claim whose replyMediator is the link's raw id, not its host (R11)", AT_AGENT,
             claim(43, replyMediator=MEDIATOR_ID), "replyMediator"),
        # What the phone checks on a verdict (R9): ignored, and the wait goes on.
        case("a verdict from another key than the link's _from: a genuine proof, by the wrong key", AT_PHONE,
             verdict(50, {"result": "waiting"}, sender="otherAgent"), "issuer"),
        case("a verdict addressed to another key", AT_PHONE,
             verdict(51, {"result": "waiting"}, recipient="otherClaimant"), "recipient"),
        case("a verdict for another request", AT_PHONE,
             verdict(52, {"result": "waiting", "requestId": OTHER_REQUEST_ID}), "request"),
        case("a verdict changed after it was signed", AT_PHONE,
             altered(verdict(53, {"result": "refused", "code": "numberMismatch"}), drop=("code",),
                     result="proceed", graceEndsAt=GRACE_ENDS), "proof"),
        # An unknown verdict (R6): the phone shows "Could not pair. Try again." and ends the request.
        case("verdict refused without a code", AT_PHONE, verdict(54, {"result": "refused"}), "unknownVerdict"),
        case("verdict refused with a code 1.0 does not have", AT_PHONE,
             verdict(55, {"result": "refused", "code": "weird"}), "unknownVerdict"),
        case("verdict refused with an unknown code at a higher minor", AT_PHONE,
             verdict(56, {"result": "refused", "code": "weird"}, version="1.1"), "unknownVerdict"),
        case("verdict with an unknown result", AT_PHONE, verdict(57, {"result": "maybe"}), "unknownVerdict"),
        case("verdict at another major", AT_PHONE, verdict(58, {"result": "waiting"}, version="2.0"), "unknownVerdict"),
    ]
    # A number that passes every check, with the agent's state: what it answers (finding 2 steps 6 and 7; finding 7).
    verdicts = [
        answered("the right number, no pin: proceed", NO_PIN, number(60), "proceed"),
        answered("the right number, the pinned VTA and granter: proceed", PINNED, number(61), "proceed"),
        answered("a wrong number: numberMismatch, and the number is spent", NO_PIN, number(62, number="123456"),
                 "refused", "numberMismatch"),
        answered("the right number, another VTA than the pinned one: pinMismatch", PINNED,
                 number(63, vtaDid=OTHER_VTA), "refused", "pinMismatch"),
        answered("the right number, another granter than the pinned one: pinMismatch", PINNED,
                 number(64, granterDid=GRANTER_PEER), "refused", "pinMismatch"),
        answered("a wrong number and another VTA: numberMismatch, since the pin is looked at only after a match",
                 PINNED, number(65, number="123456", vtaDid=OTHER_VTA), "refused", "numberMismatch"),
    ]
    out = {
        "description": (
            "D63 pairing (bam-4 findings 2, 6 and 7; bam-5 R1 to R11): pair-claim and pair-number from the phone's key "
            "K_p to the agent's K_t, and pair-verdict back. TEST KEYS ONLY: every key comes from a fixed public seed. "
            "Each document is one message on its own. The agent's state across messages is left to the plugin's own "
            "tests: a second claim from another key (R1, claimed), a pair-number sent twice (R2, the stored verdict "
            "again), and expiry by the agent's clock (R7). Generated by scripts/agent-connect/pairing_vectors.py "
            "--messages, independent of both implementations."
        ),
        "version": 1,
        "testKeysOnly": True,
        "rules": {
            "order": "the agent's order of bam-4 finding 2 step 6: the proof and schema first, then that the issuer is "
            "the recorded claimant, then the recipient, then the request id and K_t; a claim's own members after "
            "them. The phone's order of bam-5 R9: the proof and that the issuer is the link's _from, then the "
            "recipient, the request id and the schema. Each case has one defect, so its reason is the same in any order",
            "proof": "DataIntegrityProof, eddsa-jcs-2022, proofPurpose assertionMethod, by the issuer's key",
            "envelope": "type, id (a urn:uuid), issuer, recipient, issuedAt, payload.version (equal to the type's "
            "version), as every chat and control document",
            "pair-claim/1.0": "exactly version, requestId, claimant, replyMediator; claimant equals issuer; "
            "replyMediator equals the link's _m, as its host or as did:web:<host>, never as the raw id (R11)",
            "pair-number/1.0": "exactly version, requestId, agentDid, claimant, number, vtaDid, granterDid; agentDid "
            "equals the receiver; issuer and claimant equal the first claim's key; number is a string matching "
            "^[0-9]{6}$ (R8)",
            "pair-verdict/1.0": "exactly version, requestId, result, and code only with refused, graceEndsAt only with "
            "proceed; result is waiting, proceed or refused; code is numberMismatch, expired, claimed or pinMismatch; "
            "graceEndsAt is RFC 3339 UTC on the agent's clock, at most 420 s after issuedAt (R3)",
            "dids": "vtaDid, granterDid, agentDid and claimant are full DIDs with no fragment, query or whitespace, "
            "compared as exact strings (R5)",
            "versions": "a higher minor is read by its known members; an unknown result or code, a refused without a "
            "code, or another major is an unknown verdict: 'Could not pair. Try again.' (R6)",
            "verdicts": "for a number that passes every check: a wrong number is numberMismatch and spends it; only "
            "on a match is the VTA and granter compared with the pin, and a difference is pinMismatch; else proceed "
            "(finding 2 steps 6 and 7, finding 7)",
        },
        "reasons": {
            "schema": "dropped by the agent, or ignored by the phone; nothing is spent",
            "proof": "the proof does not verify, or is not an eddsa-jcs-2022 assertionMethod proof",
            "issuer": "a genuine proof by the wrong key: not the first claim's key (agent), not the link's _from (phone)",
            "recipient": "addressed to another key",
            "request": "another request than the link's _id, or another agent than K_t",
            "claimant": "a claim whose claimant member is not its issuer",
            "replyMediator": "not the link's mediator (R11)",
            "unknownVerdict": "the phone shows 'Could not pair. Try again.' and ends the request (R6)",
        },
        "dids": {**DIDS, "vtaWebvh": VTA_WEBVH, "vtaWeb": VTA_WEB, "otherVta": OTHER_VTA, "granterKey": GRANTER_KEY,
                 "granterPeer": GRANTER_PEER},
        "link": {"_id": REQUEST_ID, "_from": DIDS["agent"], "_m": MEDIATOR_ID, "_n": AGENT_NAME},
        "valid": valid,
        "refuse": refuse,
        "verdicts": verdicts,
        "numberEntry": {
            "rule": "spaces and hyphens are removed as the person types; the result is sent only when it is exactly "
            "six digits (R8)",
            "cases": [
                {"typed": "004217", "sent": "004217"},
                {"typed": "004 217", "sent": "004217"},
                {"typed": "004-217", "sent": "004217"},
                {"typed": "4217", "sent": None},
                {"typed": "00421", "sent": None},
                {"typed": "00421a", "sent": None},
                {"typed": "0042170", "sent": None},
            ],
        },
    }
    dump(out)


def fingerprint(did):
    """bam-4 finding 8: the first ten characters of the lowercase base32 (no padding) of SHA-256 of the DID's UTF-8."""
    text = base64.b32encode(hashlib.sha256(did.encode("utf-8")).digest()).decode().lower().rstrip("=")
    return text[:5] + "-" + text[5:10]


def main_fingerprint():
    cases = [
        {"did": "did:web:vta.example.org", "shown": "vta.example.org", "why": "did:web shows its host"},
        {"did": VTA_WEBVH, "shown": "vta.example.org", "why": "did:webvh shows its host"},
        {"did": DIDS["claimant"], "shown": fingerprint(DIDS["claimant"]), "why": "did:key shows its fingerprint"},
        {"did": GRANTER_PEER, "shown": fingerprint(GRANTER_PEER), "why": "did:peer shows its fingerprint"},
    ]
    out = {
        "description": (
            "How both screens name a VTA or a granter (bam-4 finding 8): a did:web or did:webvh by its host, anything "
            "else by a fingerprint. Not covered yet: a host longer than 40 characters, which the plan does not settle. "
            "Generated by scripts/agent-connect/pairing_vectors.py --fingerprint."
        ),
        "version": 1,
        "rule": "the host of a did:web or did:webvh; else the first ten characters of the lowercase base32 (RFC 4648, "
        "no padding) of the SHA-256 of the DID's UTF-8 text, as two groups of five joined by a hyphen",
        "cases": cases,
    }
    dump(out)


def main_mediators():
    out = {
        "description": (
            "The link's _m registry (bam-5 R10): an id maps to a mediator host. Adding an id changes this file in both "
            "repositories. Generated by scripts/agent-connect/pairing_vectors.py --mediators."
        ),
        "version": 1,
        "mediators": {MEDIATOR_ID: MEDIATOR_HOST},
        "forms": "a value with a dot is a host: lowercase letters, digits, hyphens and dots, no port and no path; a value "
        "without a dot is an id of 1 to 4 lowercase letters or digits; did:web:<host> is never written in a link",
        "links": [
            {"_m": "wm", "outcome": "host", "host": MEDIATOR_HOST},
            {"_m": MEDIATOR_HOST, "outcome": "host", "host": MEDIATOR_HOST},
            {"_m": "zz", "outcome": "unknownId",
             "shown": "This code uses a mediator your Keyring doesn't know. Update Keyring."},
            {"_m": "Mailbox.example.org", "outcome": "malformed", "shown": "This code can't be read."},
            {"_m": "mailbox.example.org:443", "outcome": "malformed", "shown": "This code can't be read."},
            {"_m": "mailbox.example.org/inbox", "outcome": "malformed", "shown": "This code can't be read."},
            {"_m": "abcde", "outcome": "malformed", "shown": "This code can't be read."},
            {"_m": "did:web:mailbox.example.org", "outcome": "malformed", "shown": "This code can't be read."},
        ],
    }
    dump(out)


def dump(out):
    json.dump(out, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")


if __name__ == "__main__":
    mode = sys.argv[1:]
    if mode == ["--messages"]:
        main_messages()
    elif mode == ["--fingerprint"]:
        main_fingerprint()
    elif mode == ["--mediators"]:
        main_mediators()
    else:
        sys.exit("one of --messages, --fingerprint, --mediators")
