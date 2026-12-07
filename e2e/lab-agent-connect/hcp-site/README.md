# HCP test site (lab only)

A small web site that plays an outside site asking a person's VTA for HCP access. It is step W9 of
`docs/plans/agent-connect-plan/2026-12-03-bam-2.md`. It uses made-up data and a fictional operator, and every page
says **"Test site, not OAuth"**.

What it does:

1. **Connect, with one scan.** Press Connect. The site's server runs the agent's CLI,
   `vta-agent-memory hcp connect --await-vta` (fork.11 or later, built with HCP), and the page shows its one code
   (a QR code, and the link to paste instead). In Keyring: AI agents → Memory access → Connect an agent, then scan it.
   Keyring asks whether to connect the site to your VTA. **Yes** gives the site your VTA's address (the one the phone
   is linked to) and nothing else,
   and the CLI asks that VTA. **No** tells the site no, and the page says so. No answer within the code's 10 minutes
   ends the visit too.
2. **Approve.** After Yes, the page shows the 4-digit number. On your phone, name the agent, type the number and
   Approve.
3. **Read.** The site asks two fixed questions and shows the answers, each with its "may be used until" time.
   "Read again" asks the same questions once more and shows the new answers in place of the old ones.
4. **Revoke.** Revoke in Keyring. The agent's tool stops, so the site has no access left. The page says "Access
   ended", and a question asked after that is not sent to the VTA at all.

**Paste instead.** Under "Paste your VTA's address instead", the page still takes your VTA's address (it starts with
`did:webvh:`, from your VTA host's page) and runs `hcp connect --vta-did <that address>`, as before. Then scan the
code it shows, type the number and Approve. It is the only way in when one scan is not set up.

## Run it

On the Mac that runs the lab, with a VTA that serves HCP (its `[hcp]` settings name the phone's owner code):

```sh
HCP_SITE_PLUGIN=/path/to/vta-agent-memory \
HCP_SITE_HOME=<an empty folder of its own> \
HCP_SITE_MEDIATOR_DID=<the mediator for the one-scan code> \
node e2e/lab-agent-connect/hcp-site/server.mjs
```

`HCP_SITE_MEDIATOR_DID` turns one scan on: the CLI's one-time address for the phone's answer lives on that mediator,
and the phone answers through it. Without it, the page offers only the paste way.

It listens on `127.0.0.1:8787` only (`HCP_SITE_PORT` changes the port). To open it from another Mac:
`ssh -L 8787:127.0.0.1:8787 <the lab Mac>`, then browse to `http://127.0.0.1:8787/`.

The site has no VTA of its own: each visit uses the address the phone names, or the one typed on the page. Tunnel addresses and folders live in
the environment only, never in this repository. Each visit gets a new home folder under `HCP_SITE_HOME`. One visit runs at a time, because only one CLI process can connect as the
site's HCP identity.

## As a made-up school (the demo video's site)

Set any `SCHOOL_*` and the site becomes a fictional school's enrollment form (`school.mjs`):

1. **Fill with Keyring** starts the one scan.
2. Once the person approves, the form fills from what the site read of their profile. Each field shows the note it came from.
   A field the profile does not fill says "Not in your profile — type it".
3. **Submit application** (`POST /submit`) is accepted only while access lasts, and only when every field has a value
   (the browser holds Submit until then, and the server refuses an empty field too). Nothing is sent anywhere.
4. After access ends, **Ask to read again** (`POST /ask-again-phone`) asks the last visit's VTA again with no scan: the
   request goes straight to the person's phone, and the page shows the number. `POST /ask-again` still records a
   question as not asked, as before.

**Who fills the form.** By default the rules in `school.mjs` (`fill`): labelled notes ("Name: Sam Rivera."), plain
sentences ("Maya is a 10th-grade student."), and first-person notes ("My name is Sam Rivera. I take Algebra II (A) and
Biology (B+). I won first place at the regional science fair."). With `ANTHROPIC_API_KEY` set, a Claude model reads the
notes into the form instead (`model-fill.mjs`, `SCHOOL_FILL_MODEL`, default `claude-haiku-5-5`), once per set of notes
read. A value from the model is kept only when its source is one of the notes, word for word; anything else, and any
error, refusal or timeout, falls back to the rules. The key comes from the environment only: it is never logged, never
written, never shown, and the agent's CLI is started without it. Without the key nothing is loaded and nothing is sent.

`/state.json` gives the form as `fields` (`{ name, label, value, source, by }`, `by` being `rules`, `model` or, after a
Submit, `typed`), the form's `by`, `ai` (a model is set up), `filling` (the model is reading the notes now; the page
says "Filling in your form…" until it is done), `askedAgain`, and the last Submit as `submitted` (`{ accepted, at,
why?, fields }`). A value the rules give is always found inside its note; a model's may be worded differently, and
only its source is a note word for word. The page still says "Test site, not OAuth" and that its data is made up.

| Setting | What |
| --- | --- |
| `SCHOOL_NAME` | the school's name; the same as `HCP_SITE_NAME`, which wins when both are set |
| `SCHOOL_EXPIRES` | how long it asks to read, in seconds; the same as `HCP_SITE_EXPIRES_IN`, which wins when both are set |
| `SCHOOL_PURPOSE_TEXT` | the purpose words the phone shows (`--purpose-description`) |
| `SCHOOL_FIELDS` | the form's fields: name, grade, courses, activities, awards (default name,grade,courses) |
| `SCHOOL_PROGRAM`, `SCHOOL_INITIALS`, `SCHOOL_COLOR`, `SCHOOL_ACCENT`, `SCHOOL_TOWN` | its look |
| `HCP_SITE_FROM_SITE=1` | the code carries the site marker (`--from-site`) |
| `ANTHROPIC_API_KEY`, `SCHOOL_FILL_MODEL` | a Claude model fills the form (above); the optional `@anthropic-ai/sdk` in `e2e/package.json` (`cd e2e && npm ci`) |

e2e/gate/legs/classroom.sh starts two schools this way, with the video's settings.

## How it reads the CLI

- **One scan's code:** its `link` line on stderr, before any event. The phone's answer: on yes, `link-shown` with the
  number (and no link: the phone already has it); on no, exit status 3; with no answer by the code's expiry, exit
  status 4.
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
node --test e2e/lab-agent-connect/hcp-site/
```

The tests use a fake CLI (`testing/fake-cli.mjs`) in a temporary home folder, and a fake model
(`school-fill.test.mjs`). They need no network and no packages beyond Node's own (the Anthropic SDK is never loaded),
and they run in the quality job with every other `*.test.mjs` under `e2e/`.
