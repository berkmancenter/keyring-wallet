#!/usr/bin/env python3
"""Writes connected-agents/vectors/credential-envelope.json (7.23 brief, part K23-b), independently of envelope.ts.

It implements the envelope's rules from the brief's text only: compact JSON (JSON.stringify's output for these values:
separators "," and ":", non-ASCII kept as UTF-8), fields in the brief's order, absent ones omitted; the size is the
UTF-8 byte length, cap 65536; over it, no presentation; still over it, tooLarge. Claims come from the Data Integrity
presentation's credentialSubject, or from an SD-JWT-VC's payload with its digests resolved by the disclosures it holds
(RFC 9901 section 7.1 steps 3 to 5, written here), limited to disclosed, in disclosed's order. Deterministic: running it
again writes the same file.

    python3 -I scripts/agent-connect/credential_envelope_vectors.py > \
        packages/core/src/modules/connected-agents/vectors/credential-envelope.json
"""
import base64
import copy
import hashlib
import json
import sys

CAP = 65536
ORDER = ["type", "version", "credentialId", "name", "format", "issuer", "presentation", "claims", "validUntil",
         "status", "audience", "givenAt", "givenFor", "revoked"]

ISSUER = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK"
# The holder and subject: a did:key, not a persona the VTA holds, which present refuses at VTI-Fig (VTI-45).
PERSONA = "did:key:z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG"
AGENT = "did:key:z6MkmuVtF44v2X8h53qdjng8hRgRVsnFH4m14z5uwE4NuPe6"


def text_of(env):
    ordered = {k: env[k] for k in ORDER if k in env and env[k] is not None}
    return json.dumps(ordered, ensure_ascii=False, separators=(",", ":"))


def nbytes(t):
    return len(t.encode("utf-8"))


def claims_of(vp, disclosed, fmt="eddsa-jcs-2022"):
    if fmt == "sd-jwt-vc":
        carried = sd_jwt_claims(vp)
        return {n: carried[n] for n in disclosed if n in carried}
    vc = vp["verifiableCredential"]
    vc = vc[0] if isinstance(vc, list) else vc
    subject = vc["credentialSubject"]
    return {n: subject[n] for n in disclosed if n in subject}


def build(inp):
    env = {
        "type": "keyring/credential-copy",
        "version": 1,
        "credentialId": inp["credentialId"],
        "name": inp["name"],
        "format": inp["format"],
        "issuer": inp["issuer"],
        "presentation": inp["presentation"],
        "claims": claims_of(inp["presentation"], inp["disclosed"], inp["format"]),
        "validUntil": inp.get("validUntil"),
        "status": inp.get("status"),
        "audience": inp["audience"],
        "givenAt": inp["givenAt"],
        "givenFor": inp["givenFor"],
    }
    whole = text_of(env)
    if nbytes(whole) <= CAP:
        return {"storedAs": "presentation", "text": whole}
    slim = dict(env)
    del slim["presentation"]
    t = text_of(slim)
    if nbytes(t) <= CAP:
        return {"storedAs": "claimsOnly", "text": t}
    return {"tooLarge": True}


def b64u(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode("ascii")


def b64u_json(o):
    return b64u(json.dumps(o, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def unb64u_json(s):
    return json.loads(base64.urlsafe_b64decode(s + "=" * (-len(s) % 4)).decode("utf-8"))


def sd_digest(disclosure):
    """RFC 9901's digest: SHA-256 over the disclosure's base64url text, base64url without padding."""
    return b64u(hashlib.sha256(disclosure.encode("ascii")).digest())


def sd_jwt_claims(compact):
    """The payload as the presentation shows it: its clear claims first, in their order, then each _sd digest a
    disclosure answers, in _sd's order; an array element {"...": digest} becomes the disclosed value, or is left out."""
    parts = compact.split("~")
    payload = unb64u_json(parts[0].split(".")[1])
    by_digest = {sd_digest(d): unb64u_json(d) for d in parts[1:-1] if d}

    def resolve(v):
        if isinstance(v, list):
            out = []
            for el in v:
                if isinstance(el, dict) and list(el.keys()) == ["..."]:
                    if el["..."] in by_digest:
                        out.append(resolve(by_digest[el["..."]][1]))
                else:
                    out.append(resolve(el))
            return out
        if not isinstance(v, dict):
            return v
        out = {k: resolve(x) for k, x in v.items() if k not in ("_sd", "_sd_alg")}
        for dg in v.get("_sd", []):
            if dg in by_digest:
                _salt, name, value = by_digest[dg]
                out[name] = resolve(value)
        return out

    return resolve(payload)


def sd_jwt_input():
    """An SD-JWT-VC as present would answer it: claims in the clear, two disclosed at the top, one nested, an array
    element, an undisclosed digest at the top and in the array, a disclosure no digest names, and a key-binding JWT.
    The signatures and the KB-JWT's sd_hash are placeholders (rules.proofs)."""
    d_name = b64u_json(["c2FsdC0x", "name", "Ana Gonçalves"])
    d_role = b64u_json(["c2FsdC0y", "role", "member"])
    d_nat = b64u_json(["c2FsdC0z", "PT"])
    d_street = b64u_json(["c2FsdC00", "street", "Rua Augusta 1"])
    d_unreferenced = b64u_json(["c2FsdC05", "email", "ana@example.org"])
    undisclosed = sd_digest(b64u_json(["c2FsdC03", "birthdate", "1990-01-01"]))
    undisclosed_el = sd_digest(b64u_json(["c2FsdC04", "ES"]))
    payload = {
        "iss": ISSUER,
        "sub": PERSONA,
        "vct": "https://example.org/credentials/community-membership",
        "iat": 1793491200,
        "exp": 1825027200,
        "memberOf": "Riverside Food Co-op",
        "_sd": [sd_digest(d_name), sd_digest(d_role), undisclosed],
        "_sd_alg": "sha-256",
        "nationalities": [{"...": sd_digest(d_nat)}, {"...": undisclosed_el}],
        "address": {"country": "PT", "_sd": [sd_digest(d_street)]},
    }
    not_signed = b64u(b"NOT-SIGNED")
    jwt = b64u_json({"alg": "EdDSA", "typ": "dc+sd-jwt"}) + "." + b64u_json(payload) + "." + not_signed
    kb = (b64u_json({"alg": "EdDSA", "typ": "kb+jwt"}) + "." +
          b64u_json({"iat": 1795942800, "aud": AGENT, "nonce": "q3nW0b8x9Kc2vY5eR1tZ7A",
                     "sd_hash": b64u(b"NOT-COMPUTED-placeholder")}) + "." + not_signed)
    compact = "~".join([jwt, d_name, d_role, d_nat, d_street, d_unreferenced, kb])
    return {
        "credentialId": "urn:uuid:9a7d3c21-6e4b-4f80-b2c5-1d8e0f6a4b93",
        "name": "Riverside Food Co-op membership (SD-JWT)",
        "format": "sd-jwt-vc",
        "issuer": ISSUER,
        "presentation": compact,
        # birthdate is named but undisclosed: the presentation does not carry it, so it is not a claim.
        "disclosed": ["name", "memberOf", "role", "address", "nationalities", "birthdate"],
        "validUntil": "2027-11-01T00:00:00Z",
        "audience": AGENT,
        "givenAt": "2026-11-29T09:00:00Z",
        "givenFor": "Booking my shifts at the co-op",
    }


def mark(env, at, reason):
    keep = ["credentialId", "name", "format", "issuer", "audience", "givenAt", "givenFor"]
    m = {"type": "keyring/credential-copy", "version": 1, "claims": {}, "revoked": {"at": at, "reason": reason}}
    for k in keep:
        m[k] = env[k]
    return m


def card_input(extra_subject=None, vp_padding=None):
    subject = {"id": PERSONA, "name": "Ana Gonçalves", "memberOf": "Riverside Food Co-op", "role": "member"}
    subject.update(extra_subject or {})
    vc = {
        "@context": ["https://www.w3.org/ns/credentials/v2"],
        "id": "urn:uuid:5f0c2a8e-3b1d-4c7a-9e2f-6a1b8d4c3e70",
        "type": ["VerifiableCredential", "CommunityMembershipCredential"],
        "issuer": ISSUER,
        "validFrom": "2026-11-01T00:00:00Z",
        "validUntil": "2027-11-01T00:00:00Z",
        "credentialStatus": {
            "id": "https://status.example/credentials/status/3#94567",
            "type": "BitstringStatusListEntry",
            "statusPurpose": "revocation",
            "statusListIndex": "94567",
            "statusListCredential": "https://status.example/credentials/status/3",
        },
        "credentialSubject": subject,
        "proof": {
            "type": "DataIntegrityProof",
            "cryptosuite": "eddsa-jcs-2022",
            "created": "2026-11-01T00:00:00Z",
            "verificationMethod": ISSUER + "#" + ISSUER[len("did:key:"):],
            "proofPurpose": "assertionMethod",
            "proofValue": "zNOT-SIGNED-placeholder-for-the-vectors",
        },
    }
    vp = {
        "@context": ["https://www.w3.org/ns/credentials/v2"],
        "type": ["VerifiablePresentation"],
        "holder": PERSONA,
        "verifiableCredential": [vc],
        "proof": {
            "type": "DataIntegrityProof",
            "cryptosuite": "eddsa-jcs-2022",
            "created": "2026-11-29T09:00:00Z",
            "verificationMethod": PERSONA + "#" + PERSONA[len("did:key:"):],
            "proofPurpose": "authentication",
            "challenge": "q3nW0b8x9Kc2vY5eR1tZ7A",
            "domain": AGENT,
            "proofValue": "zNOT-SIGNED-placeholder-for-the-vectors",
        },
    }
    if vp_padding is not None:
        vp["padding"] = vp_padding
    disclosed = ["name", "memberOf", "role"] + list((extra_subject or {}).keys())
    return {
        "credentialId": "urn:uuid:5f0c2a8e-3b1d-4c7a-9e2f-6a1b8d4c3e70",
        "name": "Riverside Food Co-op membership",
        "format": "eddsa-jcs-2022",
        "issuer": ISSUER,
        "presentation": vp,
        "disclosed": disclosed,
        "validUntil": "2027-11-01T00:00:00Z",
        "status": vc["credentialStatus"],
        "audience": AGENT,
        "givenAt": "2026-11-29T09:00:00Z",
        "givenFor": "Booking my shifts at the co-op",
    }


def set_path(o, path, value):
    for p in path[:-1]:
        o = o[p]
    o[path[-1]] = value


def expand(inp, pad):
    out = copy.deepcopy(inp)
    set_path(out, ["presentation"] + pad["path"], pad["char"] * pad["count"])
    return out


def size_case(name, inp, pad):
    built = build(expand(inp, pad))
    expect = {"storedAs": built.get("storedAs"), "tooLarge": built.get("tooLarge", False)}
    if "text" in built:
        expect["bytes"] = nbytes(built["text"])
        expect["characters"] = len(built["text"].encode("utf-16-le")) // 2
        expect["sha256"] = hashlib.sha256(built["text"].encode("utf-8")).hexdigest()
    if expect["storedAs"] is None:
        del expect["storedAs"]
    return {"name": name, "input": inp, "pad": pad, "expect": expect}


def solve_count(inp, pad_path, char, target_bytes):
    """The count of char at the pad path whose whole envelope (with presentation) is exactly target_bytes."""
    probe = expand(inp, {"path": pad_path, "char": char, "count": 0})
    env0 = build_whole_text(probe)
    per = nbytes(char) * occurrences(inp, pad_path)
    count, rem = divmod(target_bytes - nbytes(env0), per)
    assert rem == 0, (target_bytes, nbytes(env0), per)
    return count


def occurrences(inp, pad_path):
    # A pad inside credentialSubject on a disclosed claim appears twice (in the presentation and in claims).
    return 2 if "credentialSubject" in pad_path else 1


def build_whole_text(inp):
    env = {
        "type": "keyring/credential-copy", "version": 1, "credentialId": inp["credentialId"], "name": inp["name"],
        "format": inp["format"], "issuer": inp["issuer"], "presentation": inp["presentation"],
        "claims": claims_of(inp["presentation"], inp["disclosed"], inp["format"]), "validUntil": inp.get("validUntil"),
        "status": inp.get("status"), "audience": inp["audience"], "givenAt": inp["givenAt"], "givenFor": inp["givenFor"],
    }
    return text_of(env)


def main():
    full_in = card_input()
    full = build(full_in)
    assert full["storedAs"] == "presentation"
    full_env = json.loads(full["text"])

    sd_in = sd_jwt_input()
    sd_built = build(sd_in)
    assert sd_built["storedAs"] == "presentation"
    sd_claims = json.loads(sd_built["text"])["claims"]
    assert sd_claims == {"name": "Ana Gonçalves", "memberOf": "Riverside Food Co-op", "role": "member",
                         "address": {"country": "PT", "street": "Rua Augusta 1"}, "nationalities": ["PT"]}
    assert list(sd_claims) == ["name", "memberOf", "role", "address", "nationalities"]

    marker_env = mark(full_env, "2026-12-03T08:15:00Z", "revoked")
    marker_text = text_of(marker_env)

    pad_vp = ["padding"]
    at_cap_in = card_input(vp_padding="")
    n_cap = solve_count(at_cap_in, pad_vp, "x", CAP)

    motto = ["verifiableCredential", 0, "credentialSubject", "motto"]
    mb_in = card_input(extra_subject={"motto": ""})
    whole0 = nbytes(build_whole_text(expand(mb_in, {"path": motto, "char": "é", "count": 0})))
    k = -(-(CAP + 1 - whole0) // 4)  # the fewest "é" (2 bytes, 1 character) that put the whole envelope over the cap

    over_in = card_input(vp_padding="")
    claims_only_built = build(expand(over_in, {"path": pad_vp, "char": "x", "count": n_cap + 1}))
    assert claims_only_built["storedAs"] == "claimsOnly"

    sizes = [
        size_case("exactly 65,536 bytes: kept whole", at_cap_in, {"path": pad_vp, "char": "x", "count": n_cap}),
        size_case("65,537 bytes: rebuilt without the presentation", over_in,
                  {"path": pad_vp, "char": "x", "count": n_cap + 1}),
        size_case("a multi-byte claim value: over the cap in bytes, under it in characters", mb_in,
                  {"path": motto, "char": "é", "count": k}),
        size_case("the same count in ASCII: under the cap, kept whole", mb_in, {"path": motto, "char": "e", "count": k}),
        size_case("too large even as claims", mb_in, {"path": motto, "char": "x", "count": CAP}),
    ]
    assert sizes[0]["expect"] == {**sizes[0]["expect"], "storedAs": "presentation", "bytes": CAP}
    assert sizes[1]["expect"]["storedAs"] == "claimsOnly"
    assert sizes[2]["expect"]["storedAs"] == "claimsOnly"
    whole_mb = build_whole_text(expand(mb_in, {"path": motto, "char": "é", "count": k}))
    assert nbytes(whole_mb) > CAP and len(whole_mb) <= CAP
    assert sizes[3]["expect"]["storedAs"] == "presentation"
    assert sizes[4]["expect"]["tooLarge"] is True

    doc = {
        "description": "The credential envelope Keyring writes into an agent's memory under credential/<id> "
                       "(docs/briefs/2026-11-29-agent-connect-7.23.md, part K23-b; plan §3.15 step (4)), and ruling "
                       "4's marker, shared by Keyring (connected-agents/credentials/envelope.ts, its test "
                       "credentials/__tests__/envelope.test.ts) and the agent-connect plugin (C23-a). Generated "
                       "independently of envelope.ts by a script that implements the brief's rules only: "
                       "scripts/agent-connect/credential_envelope_vectors.py.",
        "status": "draft: K23-b, read by Keyring's review lane; the plugin reads it from C23-a",
        "version": 1,
        "rules": {
            "text": "compact JSON (no whitespace; non-ASCII as UTF-8, not escaped), fields in this order, an absent "
                    "one omitted: " + ", ".join(ORDER),
            "measure": "the UTF-8 byte length of the text, as vta/memory/put/0.3 measures a value; at most 65536",
            "size": "the whole envelope if it fits; else the same without presentation (storedAs claimsOnly); "
                    "else tooLarge, and nothing is written",
            "claims": "read from the presentation (a Data Integrity presentation's credentialSubject; an SD-JWT-VC's "
                      "payload with each _sd digest and array-element digest replaced by the disclosure the "
                      "presentation holds for it, at every depth), only the names in disclosed, in disclosed's order "
                      "(an integer-like name, none here, would come first, as JSON text orders keys); the presentation "
                      "is kept as present answered it",
            "marker": "revoked set; the same credentialId, name, format, issuer, audience, givenAt and givenFor; no "
                      "presentation, claims {}, no validUntil, no status",
            "read": "only type keyring/credential-copy at version 1 with exactly these fields is an envelope; one "
                    "with revoked set is gone (its reason, revoked or expired)",
            "proofs": "the presentation's proofValue (and an SD-JWT-VC's JWT signatures and KB-JWT sd_hash) is a "
                      "placeholder, not a signature: neither side verifies a proof from the envelope in these vectors",
            "subjectId": "the subject's id is not in disclosed here, so it is not in claims; whether present names "
                         "it as a claim is the lab's to measure (K23-0). The subject (credentialSubject.id; an "
                         "SD-JWT-VC's sub) is a did:key in every case here, because at VTI-Fig bf35b6787 present "
                         "refuses a credential whose subject is a persona the VTA holds (VTI-45, "
                         "docs/VTI_UPSTREAM_FINDINGS.md 1.56): these vectors do not cover a persona-subject credential",
            "pad": "a size case's input has the string at pad.path (under presentation) replaced by pad.char "
                   "repeated pad.count times; expect.bytes, expect.characters (UTF-16 code units) and expect.sha256 "
                   "(hex, of the UTF-8 text) are of the text so built",
        },
        "full": {
            "input": full_in,
            "storedAs": "presentation",
            "bytes": nbytes(full["text"]),
            "text": full["text"],
        },
        "claimsOnly": {
            "input": over_in,
            "pad": {"path": pad_vp, "char": "x", "count": n_cap + 1},
            "storedAs": "claimsOnly",
            "bytes": nbytes(claims_only_built["text"]),
            "text": claims_only_built["text"],
        },
        "sdJwt": {
            "input": sd_in,
            "storedAs": "presentation",
            "bytes": nbytes(sd_built["text"]),
            "text": sd_built["text"],
        },
        "marker": {
            "of": "full",
            "at": "2026-12-03T08:15:00Z",
            "reason": "revoked",
            "bytes": nbytes(marker_text),
            "text": marker_text,
        },
        "sizes": sizes,
    }
    sys.stdout.write(json.dumps(doc, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
