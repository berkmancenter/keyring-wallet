# HCP test site (lab only)

A small web site that plays an outside site asking a person's VTA for HCP access. It is step W9 of
`docs/plans/agent-connect-plan/2026-12-03-bam-2.md`. It uses made-up data and a fictional operator, and every page
says **"Test site, not OAuth"**.

What it does:

1. **Connect.** The page asks for your VTA's address first (it starts with `did:webvh:`). Copy it from your VTA host's
   page; Keyring does not show it yet. The site uses it for this visit only and keeps nothing. Its server then runs the
   agent's CLI, `vta-agent-memory hcp connect` (fork.10 or later, built with HCP), with that address. The page shows
   the CLI's QR code, the 4-digit number, and the link to paste instead of scanning.
2. **Approve.** In Keyring: My Agent → AI agents → Memory access → Connect an agent, then scan or paste, type the
   number and Approve.
3. **Read.** The site asks two fixed questions and shows the answers, each with its "may be used until" time.
   "Read again" asks the same questions once more and shows the new answers in place of the old ones.
4. **Revoke.** Revoke in Keyring. The agent's tool stops, so the site has no access left. The page says "Access
   ended", and a question asked after that is not sent to the VTA at all.

## Run it

On the Mac that runs the lab, with a VTA that serves HCP (its `[hcp]` settings name the phone's owner code):

```sh
HCP_SITE_PLUGIN=/path/to/vta-agent-memory \
HCP_SITE_HOME=<an empty folder of its own> \
node e2e/lab-agent-connect/hcp-site/server.mjs
```

It listens on `127.0.0.1:8787` only (`HCP_SITE_PORT` changes the port). To open it from another Mac:
`ssh -L 8787:127.0.0.1:8787 <the lab Mac>`, then browse to `http://127.0.0.1:8787/`.

The site has no VTA of its own: each visit uses the address typed on the page. Tunnel addresses and folders live in
the environment only, never in this repository. Each visit gets a new home folder under `HCP_SITE_HOME`. One visit runs at a time, because only one CLI process can connect as the
site's HCP identity.

## How it reads the CLI

- **Link and number:** the `link-shown` event in `$HOME/.config/vta-agent-memory/hcp-events.jsonl`.
- **QR code:** the CLI's terminal drawing on stderr, redrawn as an SVG (`qr.mjs`). No QR library is needed.
- **Grant:** the `granted` event.
- **Answers:** one JSON line each on stdout.
- **Revoke:** `{"stopped": "revoked"}` on stdout, or the `revoked` event.
- **No grant:** `Not approved (<code>)` on stderr, then the CLI exits.

## Not covered yet

- **The site wording on the phone (W3).** Until it lands, Keyring says "Only continue if you ran the command in your
  own terminal just now". The page says so.
- **OAuth.** The site is a Context Client using the agent's CLI, not an OAuth client.
- **The VTA refusing a read with a revoked grant.** After Revoke the CLI stops, so the site never sends such a read.
  That refusal is not tested here.

## Tests

```sh
node --test e2e/lab-agent-connect/hcp-site/hcp-site.test.mjs
```

The tests use a fake CLI (`testing/fake-cli.mjs`) in a temporary home folder. They need no network and no packages
beyond Node's own, and they run in the quality job with every other `*.test.mjs` under `e2e/`.
