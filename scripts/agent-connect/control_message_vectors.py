#!/usr/bin/env python3
"""Vectors for the signed chat and control documents between Keyring and the agent-connect plugin.

docs/plans/agent-connect-plan/2026-11-26-al-5.md, findings 4 and 5: every chat and control document is a Trust Task
style document signed by its sender with a Data Integrity proof (eddsa-jcs-2022, assertionMethod), and the receiver
refuses one that is stale, repeated, addressed to someone else, altered, or (for a message that sets state) older than
the last one applied. DRAFT until Brendan's own confirmation.

Independent of both implementations on purpose: Ed25519 is RFC 8032's own reference code (section 6, pure Python),
JCS (RFC 8785) and base58btc are written here, and no library Keyring or the plugin uses is imported. Deterministic:
the seeds and times below are pinned, so running it again writes the same file.

    python3 scripts/agent-connect/control_message_vectors.py > \
        packages/core/src/modules/connected-agents/vectors/control-messages.json
"""

import hashlib
import json
import sys

# --- Ed25519, RFC 8032 section 6 (reference implementation, unchanged in substance) ----------------------------------

p = 2**255 - 19
d = -121665 * pow(121666, -1, p) % p
q = 2**252 + 27742317777372353535851937790883648493


def sha512(s):
    return hashlib.sha512(s).digest()


def point_add(P, Q):
    A, B = (P[1] - P[0]) * (Q[1] - Q[0]) % p, (P[1] + P[0]) * (Q[1] + Q[0]) % p
    C, D = 2 * P[3] * Q[3] * d % p, 2 * P[2] * Q[2] % p
    E, F, G, H = B - A, D - C, D + C, B + A
    return (E * F, G * H, F * G, E * H)


def point_mul(s, P):
    Q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            Q = point_add(Q, P)
        P = point_add(P, P)
        s >>= 1
    return Q


def point_equal(P, Q):
    return (P[0] * Q[2] - Q[0] * P[2]) % p == 0 and (P[1] * Q[2] - Q[1] * P[2]) % p == 0


modp_sqrt_m1 = pow(2, (p - 1) // 4, p)


def recover_x(y, sign):
    if y >= p:
        return None
    x2 = (y * y - 1) * pow(d * y * y + 1, -1, p)
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (p + 3) // 8, p)
    if (x * x - x2) % p != 0:
        x = x * modp_sqrt_m1 % p
    if (x * x - x2) % p != 0:
        return None
    if (x & 1) != sign:
        x = p - x
    return x


g_y = 4 * pow(5, -1, p) % p
g_x = recover_x(g_y, 0)
G = (g_x, g_y, 1, g_x * g_y % p)


def point_compress(P):
    zinv = pow(P[2], -1, p)
    x, y = P[0] * zinv % p, P[1] * zinv % p
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def point_decompress(s):
    y = int.from_bytes(s, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = recover_x(y, sign)
    return None if x is None else (x, y, 1, x * y % p)


def secret_expand(secret):
    h = sha512(secret)
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return (a, h[32:])


def secret_to_public(secret):
    a, _ = secret_expand(secret)
    return point_compress(point_mul(a, G))


def sign(secret, msg):
    a, prefix = secret_expand(secret)
    A = point_compress(point_mul(a, G))
    r = int.from_bytes(sha512(prefix + msg), "little") % q
    Rs = point_compress(point_mul(r, G))
    h = int.from_bytes(sha512(Rs + A + msg), "little") % q
    s = (r + h * a) % q
    return Rs + int.to_bytes(s, 32, "little")


def verify(public, msg, signature):
    A = point_decompress(public)
    Rs, s = signature[:32], int.from_bytes(signature[32:], "little")
    R = point_decompress(Rs)
    if A is None or R is None or s >= q:
        return False
    h = int.from_bytes(sha512(Rs + public + msg), "little") % q
    return point_equal(point_mul(s, G), point_add(R, point_mul(h, A)))


# --- base58btc, did:key, JCS -----------------------------------------------------------------------------------------

B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58encode(data):
    n = int.from_bytes(data, "big")
    out = ""
    while n:
        n, r = divmod(n, 58)
        out = B58[r] + out
    return "1" * (len(data) - len(data.lstrip(b"\0"))) + out


def b58decode(text):
    n = 0
    for ch in text:
        n = n * 58 + B58.index(ch)
    body = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    return b"\0" * (len(text) - len(text.lstrip("1"))) + body


def did_key(public):
    """did:key for an Ed25519 public key: multicodec 0xed01, base58btc multibase."""
    return "did:key:z" + b58encode(b"\xed\x01" + public)


def jcs(value):
    """RFC 8785 for the values these vectors hold: objects, arrays, ASCII strings, integers, booleans."""
    if isinstance(value, dict):
        # Keys sorted by UTF-16 code units; for ASCII keys that is plain sort.
        return "{" + ",".join(jcs(k) + ":" + jcs(value[k]) for k in sorted(value)) + "}"
    if isinstance(value, list):
        return "[" + ",".join(jcs(v) for v in value) + "]"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, str):
        assert value.isascii(), value
        return json.dumps(value, ensure_ascii=True)
    if value is None:
        return "null"
    raise TypeError(type(value))


# --- the documents ---------------------------------------------------------------------------------------------------


def seed(label):
    return hashlib.sha256(("keyring agent-connect vectors 1: " + label).encode()).digest()


KEYS = {name: seed(name) for name in ("chatDid", "agentDid", "otherAgentDid")}
DIDS = {name: did_key(secret_to_public(s)) for name, s in KEYS.items()}
PUBS = {name: secret_to_public(s) for name, s in KEYS.items()}

# The receiver's clock, pinned in the past: a verifier that also checks a proof's `created` against its own wall clock
# (affinidi-data-integrity does, with a skew) must never see one of these as ahead of it, or a test over this file would
# pass or fail by the hour it runs. Only the vectors' own `receiver.now` makes "ahead" and "stale" what they are.
NOW = "2026-11-20T12:00:00Z"
ISSUED = "2026-11-20T11:59:00Z"
STALE = "2026-11-13T11:00:00Z"  # 7 days and 1 hour behind NOW
AHEAD = "2026-11-20T12:10:00Z"  # 10 minutes ahead of NOW
EARLIER = "2026-11-20T11:30:00Z"
EDGE_AHEAD = "2026-11-20T12:05:00Z"  # exactly 300 s ahead of NOW
EDGE_BEHIND = "2026-11-13T12:00:00Z"  # exactly 604800 s behind NOW


def signed(sender, recipient, type_, payload, doc_id, issued=ISSUED, keys=None, dids=None):
    keys = KEYS if keys is None else keys
    dids = DIDS if dids is None else dids
    document = {
        "type": type_,
        "id": doc_id,
        "issuer": dids[sender],
        "recipient": dids[recipient],
        "issuedAt": issued,
        # The payload's version is the type's own: "1.1" for room-offer/1.1, "1.0" for the rest.
        "payload": {"version": type_.rsplit("/", 1)[1], **payload},
    }
    vm = dids[sender] + "#" + dids[sender][len("did:key:"):]
    config = {
        "type": "DataIntegrityProof",
        "cryptosuite": "eddsa-jcs-2022",
        "created": issued,
        "verificationMethod": vm,
        "proofPurpose": "assertionMethod",
    }
    data = hashlib.sha256(jcs(config).encode()).digest() + hashlib.sha256(jcs(document).encode()).digest()
    signature = sign(keys[sender], data)
    assert verify(secret_to_public(keys[sender]), data, signature)
    return {**document, "proof": {**config, "proofValue": "z" + b58encode(signature)}}


def uuid(n):
    return "urn:uuid:00000000-0000-4000-8000-%012d" % n


TO_AGENT = ("chatDid", "agentDid")
TO_KEYRING = ("agentDid", "chatDid")

VALID = [
    ("chat message, Keyring to the plugin", TO_AGENT, "keyring/chat/1.0",
     {"profile": "keyring.chat/1", "eventId": "01JDQ7Z8XK3V0N5T2W9R4M6B1C", "type": "message",
      "content": {"format": "text/plain", "text": "What did I save about the trip?"}}),
    ("chat reply, the plugin to Keyring", TO_KEYRING, "keyring/chat/1.0",
     {"profile": "keyring.chat/1", "eventId": "01JDQ7Z9AA3V0N5T2W9R4M6B1D", "type": "message",
      "content": {"format": "text/plain", "text": "You saved the train times."}}),
    ("settings", TO_AGENT, "keyring/agent/settings/1.0",
     {"answersOthers": False, "locale": "en", "handle": "notes-helper-qvi7"}),
    ("room offer", TO_AGENT, "keyring/agent/room-offer/1.0",
     {"roomId": "did:webvh:QmRoom:rooms.example", "hostDid": "did:webvh:QmHost:community.example",
      "tier": "attributed", "handleToMention": "notes-helper-qvi7", "contexts": ["keyring-memory-abcde12345"]}),
    ("revoked", TO_AGENT, "keyring/agent/revoked/1.0", {"revokedAt": "2026-11-20T11:58:00Z"}),
    ("grant credential", TO_AGENT, "keyring/agent/vdc-grant/1.0",
     {"vdc": {"note": "the signed grant VC goes here; its own rules are vdc.ts's"}}),
    ("acceptance credential", TO_KEYRING, "keyring/agent/vdc-acceptance/1.0",
     {"vdc": {"note": "the acceptance VC signed by the agent's key goes here; its own rules are vdc.ts's"}}),
    ("heartbeat", TO_KEYRING, "keyring/agent/heartbeat/1.0", {"at": "2026-11-20T11:59:00Z"}),
    # room-offer 1.1 (WO-67, A1): an optional roomName, the room's name as the room shows it to its members. Appended
    # after the 1.0 cases, so their ids, and so every document above, stay as they were. The 1.0 offer above is kept: a
    # receiver still reads it.
    ("room offer 1.1, with the room's name", TO_AGENT, "keyring/agent/room-offer/1.1",
     {"roomId": "did:webvh:QmRoom:rooms.example", "hostDid": "did:webvh:QmHost:community.example",
      "tier": "attributed", "handleToMention": "notes-helper-qvi7", "contexts": ["keyring-memory-abcde12345"],
      "roomName": "Book club"}),
    ("room offer 1.1, the room's name unknown: no roomName key", TO_AGENT, "keyring/agent/room-offer/1.1",
     {"roomId": "did:webvh:QmRoom:rooms.example", "hostDid": "did:webvh:QmHost:community.example",
      "tier": "attributed", "handleToMention": "notes-helper-qvi7", "contexts": ["keyring-memory-abcde12345"]}),
]


def main():
    valid = []
    for n, (name, (sender, recipient), type_, payload) in enumerate(VALID, start=1):
        valid.append({
            "name": name,
            "receiver": {"did": DIDS[recipient], "expectedIssuer": DIDS[sender], "now": NOW},
            "document": signed(sender, recipient, type_, payload, uuid(n)),
            "expect": "accept",
        })

    settings_new = signed(*TO_AGENT, "keyring/agent/settings/1.0",
                          {"answersOthers": True, "locale": "en", "handle": "notes-helper-qvi7"}, uuid(101))
    settings_old = signed(*TO_AGENT, "keyring/agent/settings/1.0",
                          {"answersOthers": False, "locale": "en", "handle": "notes-helper-qvi7"}, uuid(102),
                          issued=EARLIER)
    first = valid[0]["document"]
    altered = json.loads(json.dumps(first))
    altered["payload"]["content"]["text"] = "Delete every memory."
    to_agent = {"did": DIDS["agentDid"], "expectedIssuer": DIDS["chatDid"], "now": NOW}

    refuse = [
        {"name": "stale: issued more than 7 days before the receiver's clock",
         "receiver": to_agent, "seenIds": [], "lastApplied": {},
         "document": signed(*TO_AGENT, "keyring/chat/1.0", VALID[0][3], uuid(201), issued=STALE),
         "expect": "refuse", "reason": "stale"},
        {"name": "ahead: issued more than 5 minutes ahead of the receiver's clock",
         "receiver": to_agent, "seenIds": [], "lastApplied": {},
         "document": signed(*TO_AGENT, "keyring/chat/1.0", VALID[0][3], uuid(202), issued=AHEAD),
         "expect": "refuse", "reason": "future"},
        {"name": "repeated id: the same signed document delivered again",
         "receiver": to_agent, "seenIds": [first["id"]], "lastApplied": {},
         "document": first, "expect": "refuse", "reason": "repeated"},
        {"name": "wrong recipient: signed for another agent of the same owner",
         "receiver": to_agent, "seenIds": [], "lastApplied": {},
         "document": signed("chatDid", "otherAgentDid", "keyring/chat/1.0", VALID[0][3], uuid(203)),
         "expect": "refuse", "reason": "recipient"},
        {"name": "altered body: the payload changed after it was signed",
         "receiver": to_agent, "seenIds": [], "lastApplied": {},
         "document": altered, "expect": "refuse", "reason": "proof"},
        {"name": "older settings after a newer one: distinct ids, but it would undo the newer",
         "receiver": to_agent, "seenIds": [settings_new["id"]],
         "lastApplied": {"keyring/agent/settings/1.0": settings_new["issuedAt"]},
         "document": settings_old, "expect": "refuse", "reason": "older-state"},
    ]

    out = {
        "description": "Signed chat and control documents between Keyring and the agent-connect plugin, and what a "
                       "receiver refuses (docs/plans/agent-connect-plan/2026-11-26-al-5.md, findings 4 and 5). "
                       "Generated by scripts/agent-connect/control_message_vectors.py, independent of both "
                       "implementations.",
        "status": "draft: agreed by relay 2026-11-26, awaiting Brendan's own confirmation",
        "version": 1,
        "rules": {
            "proof": "DataIntegrityProof, eddsa-jcs-2022, proofPurpose assertionMethod, by the issuer's key",
            "freshness": "refuse issuedAt more than 300 s ahead of, or more than 604800 s behind, the receiver's now",
            "seenIds": "refuse an id already seen within the window; record it before acting",
            "recipient": "refuse a recipient other than the receiver's own chat identity",
            "state": "for keyring/agent/settings and keyring/agent/room-offer, refuse one not newer than the last "
                     "of its type applied",
            "roomName": "keyring/agent/room-offer/1.1 adds an optional roomName, the room's name as the room shows "
                        "it to its members: omitted when the sender does not know it, never an empty string. A "
                        "roomName is a name by mention-report.json's names rule, sent exactly as the room shows it; "
                        "a name that is not is omitted, never altered. A 1.0 offer is the same without it, and the "
                        "state rule above covers both minors as one type",
        },
        "dids": DIDS,
        "valid": valid,
        "refuse": refuse,
    }
    json.dump(out, sys.stdout, indent=2)
    sys.stdout.write("\n")


# --- the introduction (plan §11 Q7, option 3: Alberto, 2026-11-28) ------------------------------------------------
#
# Keyring's first document to a paired agent, signed by the entry's GRANTER (the ACL entry's `delegatedBy`, else its
# `createdBy`), introducing the chat identity, the owner's persona, the mediator and the VTA. Its own file,
# `introduction.json`, so `control-messages.json` above is unchanged by it. Its own keys, for the same reason: adding
# names to KEYS would change that file's `dids`.

INTRO_KEYS = {name: seed(name) for name in ("granter", "otherAdmin", "newChatDid")}
INTRO_KEYS.update({name: KEYS[name] for name in ("chatDid", "agentDid", "otherAgentDid")})
INTRO_DIDS = {name: did_key(secret_to_public(s)) for name, s in INTRO_KEYS.items()}
# These sign nothing: fixed strings.
VTA_DID = "did:webvh:QmVta:vta.example.org"
OTHER_VTA_DID = "did:webvh:QmOtherVta:other.example.org"
OWNER_PERSONA_DID = "did:webvh:QmPersona:persona.example.org"
MEDIATOR_DID = "did:webvh:QmMediator:mailbox.example.org"
INTRODUCTION = "keyring/agent/introduction/1.0"


def introduction(sender, doc_id, issued=ISSUED, chat="chatDid", vta=VTA_DID, recipient="agentDid"):
    payload = {"chatDid": INTRO_DIDS[chat], "ownerPersonaDid": OWNER_PERSONA_DID, "mediatorDid": MEDIATOR_DID,
               "vtaDid": vta}
    return signed(sender, recipient, INTRODUCTION, payload, doc_id, issued, INTRO_KEYS, INTRO_DIDS)


def receiver(**extra):
    return {"did": INTRO_DIDS["agentDid"], "granter": INTRO_DIDS["granter"], "vtaDid": VTA_DID, "now": NOW, **extra}


def main_introduction():
    first = introduction("granter", uuid(301))
    replacing = introduction("granter", uuid(302), chat="newChatDid")
    altered = json.loads(json.dumps(first))
    altered["payload"]["chatDid"] = INTRO_DIDS["otherAgentDid"]
    older = introduction("granter", uuid(311), issued=EARLIER)
    two_defects = json.loads(json.dumps(introduction("otherAdmin", uuid(327))))
    two_defects["payload"]["chatDid"] = INTRO_DIDS["otherAgentDid"]
    wrong_vta_altered = json.loads(json.dumps(introduction("granter", uuid(328), vta=OTHER_VTA_DID)))
    wrong_vta_altered["payload"]["mediatorDid"] = "did:webvh:QmElsewhere:mediator.example.org"

    valid = [
        {"name": "the first introduction", "receiver": receiver(), "document": first, "expect": "accept"},
        {"name": "at the edge ahead: issued exactly 300 s after the receiver's clock is accepted (inclusive)",
         "receiver": receiver(), "document": introduction("granter", uuid(303), issued=EDGE_AHEAD), "expect": "accept"},
        {"name": "at the edge behind: issued exactly 604800 s before the receiver's clock is accepted (inclusive)",
         "receiver": receiver(), "document": introduction("granter", uuid(304), issued=EDGE_BEHIND),
         "expect": "accept"},
        {"name": "a newer introduction with a different chatDid, after one applied earlier: it replaces it",
         "receiver": receiver(lastIntroduction=EARLIER), "document": replacing, "expect": "accept"},
    ]
    refuse = [
        {"name": "wrong issuer: signed by the chat identity it introduces (the circular case)",
         "receiver": receiver(), "document": introduction("chatDid", uuid(321)),
         "expect": "refuse", "reason": "wrong-issuer"},
        {"name": "wrong issuer: signed by another administrator, not this entry's granter",
         "receiver": receiver(), "document": introduction("otherAdmin", uuid(322)),
         "expect": "refuse", "reason": "wrong-issuer"},
        {"name": "wrong VTA: introduces this agent to a VTA it is not pinned to",
         "receiver": receiver(), "document": introduction("granter", uuid(323), vta=OTHER_VTA_DID),
         "expect": "refuse", "reason": "wrong-vta"},
        {"name": "wrong recipient: signed for another agent of the same owner",
         "receiver": receiver(), "document": introduction("granter", uuid(324), recipient="otherAgentDid"),
         "expect": "refuse", "reason": "recipient"},
        {"name": "stale: issued more than 7 days before the receiver's clock",
         "receiver": receiver(), "document": introduction("granter", uuid(325), issued=STALE),
         "expect": "refuse", "reason": "stale"},
        {"name": "ahead: issued more than 5 minutes ahead of the receiver's clock",
         "receiver": receiver(), "document": introduction("granter", uuid(326), issued=AHEAD),
         "expect": "refuse", "reason": "future"},
        {"name": "repeated id: the same signed introduction delivered again",
         "receiver": receiver(seenIds=[first["id"]]), "document": first,
         "expect": "refuse", "reason": "repeated"},
        {"name": "altered payload: the chatDid changed after it was signed",
         "receiver": receiver(), "document": altered, "expect": "refuse", "reason": "proof"},
        {"name": "older introduction after a newer one applied: distinct ids, but it would undo the newer",
         "receiver": receiver(lastIntroduction=ISSUED), "document": older,
         "expect": "refuse", "reason": "older-state"},
        {"name": "two defects, pinning the order: signed by another administrator AND altered after signing; the "
                 "proof is checked first, so the reason is proof",
         "receiver": receiver(), "document": two_defects, "expect": "refuse", "reason": "proof"},
        {"name": "two defects, pinning the order: names another VTA AND altered after signing; the proof is "
                 "checked before the VTA, so the reason is proof",
         "receiver": receiver(), "document": wrong_vta_altered, "expect": "refuse", "reason": "proof"},
    ]
    out = {
        "description": "Keyring's introduction to a paired agent and what the agent refuses (plan §11 Q7, option 3, "
                       "decided by Alberto 2026-11-28): signed by the agent's ACL entry's granter (delegatedBy, else "
                       "createdBy), naming chatDid, ownerPersonaDid, mediatorDid and vtaDid. Generated by "
                       "scripts/agent-connect/control_message_vectors.py --introduction, independent of both "
                       "implementations.",
        "version": 1,
        "rules": {
            "order": "the proof first, as keyring-wallet chat/envelope.ts checks it, so nothing in a document is "
                     "believed until its proof verifies; then the issuer against the granter (refused as wrong-issuer, "
                     "where envelope.ts folds a wrong issuer into proof), recipient, freshness, seen ids, vtaDid and "
                     "state",
            "issuer": "refuse an issuer other than receiver.granter, the entry's delegatedBy, else its createdBy",
            "vta": "refuse a payload.vtaDid other than receiver.vtaDid, the VTA the agent is pinned to",
            "proof": "DataIntegrityProof, eddsa-jcs-2022, proofPurpose assertionMethod, by the issuer's key",
            "freshness": "refuse issuedAt more than 300 s ahead of, or more than 604800 s behind, the receiver's now; "
                         "exactly 300 s ahead and exactly 604800 s behind are accepted",
            "seenIds": "refuse an id in receiver.seenIds; record it before acting",
            "recipient": "refuse a recipient other than receiver.did",
            "state": "refuse one not newer than receiver.lastIntroduction; a newer one replaces the chatDid, "
                     "ownerPersonaDid and mediatorDid applied before",
        },
        "dids": {**INTRO_DIDS, "vtaDid": VTA_DID, "otherVtaDid": OTHER_VTA_DID,
                 "ownerPersonaDid": OWNER_PERSONA_DID, "mediatorDid": MEDIATOR_DID},
        "valid": valid,
        "refuse": refuse,
    }
    json.dump(out, sys.stdout, indent=2)
    sys.stdout.write("\n")


# --- the VDC grant and the agent's acceptance (plan §3.4; keyring-wallet connected-agents/vdc.ts) ------------------
#
# The owner's persona grants the agent's lasting key `K_a` a delegation credential; the agent accepts it with a
# credential of its own whose `accepts` is the grant's digest (JCS without `proof`, SHA-256, multihash, base58btc).
# Its own file, `vdc.json`, and its own keys: the files above are unchanged by it. The persona here is a did:key so the
# vectors verify offline; Keyring's real persona is a did:webvh, which a verifier resolves.

VDC_KEYS = {name: seed(name) for name in ("ownerPersona", "otherPersona")}
VDC_KEYS.update({name: KEYS[name] for name in ("agentDid", "otherAgentDid")})
VDC_DIDS = {name: did_key(secret_to_public(s)) for name, s in VDC_KEYS.items()}
VDC_CONTEXT = ["https://www.w3.org/ns/credentials/v2", "https://registry.trustoverip.org/dtg/context/v1"]
VDC_TYPE = ["VerifiableCredential", "DTGCredential", "DelegationCredential"]
GRANT_FROM = "2026-11-20T11:00:00Z"
GRANT_UNTIL = "2026-11-27T11:00:00Z"  # 7 days, the longest a VDC lives
ACCEPTED_AT = "2026-11-20T11:01:00Z"


def signed_vc(signer, claims, created):
    vm = VDC_DIDS[signer] + "#" + VDC_DIDS[signer][len("did:key:"):]
    config = {
        "type": "DataIntegrityProof",
        "cryptosuite": "eddsa-jcs-2022",
        "created": created,
        "verificationMethod": vm,
        "proofPurpose": "assertionMethod",
    }
    data = hashlib.sha256(jcs(config).encode()).digest() + hashlib.sha256(jcs(claims).encode()).digest()
    signature = sign(VDC_KEYS[signer], data)
    assert verify(secret_to_public(VDC_KEYS[signer]), data, signature)
    return {**claims, "proof": {**config, "proofValue": "z" + b58encode(signature)}}


def digest_multibase(credential):
    claims = {k: v for k, v in credential.items() if k != "proof"}
    return "z" + b58encode(bytes([0x12, 0x20]) + hashlib.sha256(jcs(claims).encode()).digest())


def proof_ok(vc, did):
    """Whether vc's eddsa-jcs-2022 proof verifies under did's key."""
    proof = vc.get("proof") or {}
    if proof.get("verificationMethod", "").split("#")[0] != did or not proof.get("proofValue", "").startswith("z"):
        return False
    config = {k: v for k, v in proof.items() if k != "proofValue"}
    claims = {k: v for k, v in vc.items() if k != "proof"}
    data = hashlib.sha256(jcs(config).encode()).digest() + hashlib.sha256(jcs(claims).encode()).digest()
    public = next(secret_to_public(s) for n, s in VDC_KEYS.items() if VDC_DIDS[n] == did)
    return verify(public, data, b58decode(proof["proofValue"][1:]))


def verify_vdc_pair(grant, acceptance, owner, agent):
    """keyring-wallet vdc.ts verifyVdcPair, in its order, for the generator's own check of every case; the shape rules
    are the ones these vectors exercise."""
    for vc, role in ((grant, "grant"), (acceptance, "acceptance")):
        d = vc["credentialSubject"].get("delegation", {})
        if role == "grant" and "accepts" in d:
            return "grant-carries-accepts"
        if role == "acceptance" and "scope" in d:
            return "acceptance-carries-scope"
    if grant["issuer"] != owner or acceptance["issuer"] != agent:
        return "wrong-issuer"
    if grant["credentialSubject"]["id"] != agent or acceptance["credentialSubject"]["id"] != owner:
        return "wrong-subject"
    if acceptance["validUntil"] != grant["validUntil"]:
        return "valid-until-differs"
    from datetime import datetime
    span = datetime.fromisoformat(grant["validUntil"].replace("Z", "+00:00")) - \
        datetime.fromisoformat(grant["validFrom"].replace("Z", "+00:00"))
    if span.total_seconds() > 7 * 24 * 3600:
        return "too-long"
    if acceptance["credentialSubject"]["delegation"]["accepts"] != digest_multibase(grant):
        return "accepts-other-grant"
    if not proof_ok(grant, owner):
        return "grant-proof"
    if not proof_ok(acceptance, agent):
        return "acceptance-proof"
    return None


def grant_claims(issuer="ownerPersona", subject="agentDid", until=GRANT_UNTIL, delegation=None):
    return {
        "@context": VDC_CONTEXT,
        "type": VDC_TYPE,
        "issuer": VDC_DIDS[issuer],
        "issuerScope": "directed",
        "validFrom": GRANT_FROM,
        "validUntil": until,
        "credentialSubject": {"id": VDC_DIDS[subject],
                              "delegation": delegation or {"scope": ["keyring.agent.chat", "keyring.agent.memory"]}},
    }


def main_vdc():
    grant = signed_vc("ownerPersona", grant_claims(), GRANT_FROM)
    digest = digest_multibase(grant)
    acceptance = signed_vc("agentDid", {
        "@context": VDC_CONTEXT,
        "type": VDC_TYPE,
        "issuer": VDC_DIDS["agentDid"],
        "issuerScope": "directed",
        "validFrom": ACCEPTED_AT,
        "validUntil": GRANT_UNTIL,
        "credentialSubject": {"id": VDC_DIDS["ownerPersona"], "delegation": {"accepts": digest}},
    }, ACCEPTED_AT)
    altered = json.loads(json.dumps(grant))
    altered["credentialSubject"]["delegation"]["scope"].append("keyring.agent.room-present")
    other_grant = signed_vc("ownerPersona", grant_claims(delegation={"scope": ["keyring.agent.chat"]}), GRANT_FROM)
    two_defects = signed_vc("otherPersona", grant_claims(issuer="otherPersona"), GRANT_FROM)
    two_defects["credentialSubject"]["delegation"]["scope"].append("keyring.agent.room-present")
    accepts_other = signed_vc("agentDid", {
        **{k: v for k, v in acceptance.items() if k != "proof"},
        "credentialSubject": {"id": VDC_DIDS["ownerPersona"],
                              "delegation": {"accepts": digest_multibase(other_grant)}},
    }, ACCEPTED_AT)
    def acceptance_for(g):
        return signed_vc("agentDid", {
            "@context": VDC_CONTEXT,
            "type": VDC_TYPE,
            "issuer": VDC_DIDS["agentDid"],
            "issuerScope": "directed",
            "validFrom": ACCEPTED_AT,
            "validUntil": g["validUntil"],
            "credentialSubject": {"id": g["issuer"], "delegation": {"accepts": digest_multibase(g)}},
        }, ACCEPTED_AT)

    refuse = [
        {"name": "a grant issued by another persona than the owner's", "role": "grant",
         "credential": signed_vc("otherPersona", grant_claims(issuer="otherPersona"), GRANT_FROM),
         "reason": "wrong-issuer"},
        {"name": "a grant to another agent", "role": "grant",
         "credential": signed_vc("ownerPersona", grant_claims(subject="otherAgentDid"), GRANT_FROM),
         "reason": "wrong-subject"},
        {"name": "a grant that lives longer than 7 days", "role": "grant",
         "credential": signed_vc("ownerPersona", grant_claims(until="2026-11-27T11:00:01Z"), GRANT_FROM),
         "reason": "too-long"},
        {"name": "a grant carrying accepts, which only an acceptance carries", "role": "grant",
         "credential": signed_vc("ownerPersona", grant_claims(delegation={"scope": ["keyring.agent.chat"],
                                                                          "accepts": digest}), GRANT_FROM),
         "reason": "grant-carries-accepts"},
        {"name": "a grant whose scope changed after it was signed", "role": "grant", "credential": altered,
         "reason": "grant-proof"},
        {"name": "an acceptance of another grant", "role": "acceptance", "credential": accepts_other,
         "reason": "accepts-other-grant"},
        {"name": "two defects, pinning the order: issued by another persona AND altered after signing; the proofs "
                 "are checked last, so the reason is wrong-issuer", "role": "grant", "credential": two_defects,
         "reason": "wrong-issuer"},
    ]
    # Each case is a pair: a grant case carries the acceptance made for that very grant, an acceptance case names its
    # grant, so a pair check (verifyVdcPair) meets the case's own defect and nothing the pairing adds.
    for case in refuse:
        if case["role"] == "grant":
            case["acceptance"] = acceptance_for(case["credential"])
        else:
            case["grant"] = grant
    for case in refuse:
        pair = (case["credential"], case["acceptance"]) if case["role"] == "grant" else (case["grant"], case["credential"])
        got = verify_vdc_pair(*pair, VDC_DIDS["ownerPersona"], VDC_DIDS["agentDid"])
        assert got == case["reason"], (case["name"], got)
    assert verify_vdc_pair(grant, acceptance, VDC_DIDS["ownerPersona"], VDC_DIDS["agentDid"]) is None
    out = {
        "description": "The owner's VDC grant to a paired agent and the agent's acceptance, with what a receiver "
                       "refuses (plan §3.4; keyring-wallet connected-agents/vdc.ts). Generated by "
                       "scripts/agent-connect/control_message_vectors.py --vdc, independent of both implementations. "
                       "Reasons are vdc.ts's VdcProblem names.",
        "version": 1,
        "rules": {
            "order": "shape, issuer, subject, validity, digest, then the proofs (keyring-wallet vdc.ts's "
                     "verifyVdcPair order): each check before the proofs only refuses, so nothing is believed "
                     "unverified",
            "digest": "accepts = multibase base58btc of the sha2-256 multihash (0x12 0x20) of the JCS of the grant "
                      "without proof; compared as decoded bytes",
            "grant": "issuer = ownerPersonaDid, credentialSubject.id = agentDid, at most 7 days, a non-empty scope, "
                     "no accepts, a proof by the issuer for assertionMethod",
            "acceptance": "issuer = agentDid, credentialSubject.id = ownerPersonaDid, the grant's validUntil, "
                          "accepts = the grant's digest, no scope, a proof by the agent",
            "cases": "each refusal is a pair, checked as one (verifyVdcPair): a grant case with the acceptance made "
                     "for that grant (case.acceptance), an acceptance case with its grant (case.grant); each pair "
                     "gives the case's reason, which the generator checks before writing",
        },
        "dids": VDC_DIDS,
        "ownerPersonaDid": VDC_DIDS["ownerPersona"],
        "agentDid": VDC_DIDS["agentDid"],
        "grant": grant,
        "grantDigest": digest,
        "acceptance": acceptance,
        "refuse": refuse,
    }
    json.dump(out, sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    if sys.argv[1:] == ["--introduction"]:
        main_introduction()
    elif sys.argv[1:] == ["--vdc"]:
        main_vdc()
    else:
        main()
