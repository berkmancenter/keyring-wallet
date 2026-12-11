# The classroom gate leg

`e2e/gate/legs/classroom.sh` runs the demo video's flow end to end on two Android emulators, then what
vta-agent-memory v0.8.4-fork.14 adds beyond the video. `e2e/run-classroom.mjs` is its driver. The pure parts live
here: the rows and their needs, page reading, timing and smoothness (`plan.mjs`), the school site client (`site.mjs`),
the student runner's ACL (`acl.mjs`), the stand-in `claude` (`fake-claude.mjs`, `bin/claude`) and the stand-in `codex`
(`fake-codex.mjs`, `bin/codex`).

## What it proves

There are two phones. The STUDENT is on `emulator-5576`. The TEACHER is on `emulator-5578`. Each runs a Keyring Test
build and is linked to its own Farm runner VTA. Both runners run VTA 0.95, and the student's serves HCP. Both personas
are members of the lab community C.

The rows run in this order. A failing row never stops the rows after it, and a row SKIPs when a row it needs did not
pass.

### Setup

| Row | What it proves |
| --- | --- |
| `link-student` | The student phone is linked to the student runner. It is linked only when it isn't already: see "Why the student phone keeps its link". |
| `link-teacher` | The teacher phone is linked fresh every run, as in the other legs. |
| `build-version` | Each phone's version line on Settings ("Version … Build (n) · Update r", testID `Version`) is recorded (`BUILD_VERSION` lines). It fails only where the build is older than the guide's update 283.64: an update is compared with it; with no update, a build below 283 is older and build 283 itself is not judged (a Test build's bundle is its source at build time). |
| `join-student`, `join-teacher` | Each phone asks to join C, and C's admin approves. |

### MC The Management Client card (`CLASSROOM_MC_CARD=1`)

PR #1749's card, "Phones that answer for you", at the end of the student's Your profile. On VTA 0.97 or later the
phone names itself the HCP Management Client there, so the VTA has no `[hcp] management_client` line. The chapter
runs only with `CLASSROOM_MC_CARD=1`. Without it, each row SKIPs with that reason, so a build without #1749 is
unaffected. Each read scrolls the card into view and reads the page source (`plan.mjs` `mcCardOf`). It runs before
CH1, so a school's request in CH3 goes to a phone that has named itself.

| Row | What it proves |
| --- | --- |
| `mc-card-shown` | The card is drawn. Its state and words are recorded. |
| `mc-none-before` | Before any tap, the card says "No phone answers for you yet." twice: when it first draws, and again after going out of Your profile and back in. A kept runner keeps an earlier run's set, so after the first run this row fails with "already set before this run". The rows below don't need it. |
| `mc-set-main` | If this phone isn't the main one, the driver taps "Make this phone answer for you" (or "Make main" on this phone's row) and answers the owner check if one is asked. The row passes when the card shows this phone as main, and records the seconds from the tap. If this phone is already main, nothing is tapped and the row passes. The config line ("Your agent's setup already names who answers for you…") fails the row with "VTA still has the config line: remove it on 0.97+". |
| `mc-get-after` | Out of Your profile and back in, the card still shows this phone as main, with no removal waiting for it. |
| `mc-did-is-acl` | The DID the card shows as main, on this phone's row, is `PHONE_ADMIN_DID`: the phone's permanent access-list entry from `student-phone.json`, not the link screen's temporary did:key. The app shows no link stage, so the row records the link's `linkedAt` instead. |
| `mc-source-phone` | After the set, the source is `store` (the phone's own set), not `config`. The card draws no source word, so the row reads `store` from what it shows: this phone listed, changes offered (the card offers them only where the source isn't `config`), and no config line. |
| `mc-remove-dialog` | This phone's Remove opens its panel. The row records the panel's words and every option, then taps Cancel. It passes when the panel closes and the card still shows this phone as main, with nothing waiting. It never taps Remove or "It's lost or stolen". |
| `mc-teacher-control` | The teacher's runner stays on VTA 0.95, which doesn't serve the two tasks. The row passes when the teacher's Your profile isn't offered, draws no card, or shows only the config line, and the card offers no change. |

CH3's `hcp-management-client` row says in its detail whether the MC chapter set it. Its verdict is unchanged.

### CH1 Connect an agent

| Row | What it proves |
| --- | --- |
| `tutor-pair` | The real `vta-agent-memory pair` (run-agent-connect-pair.mjs) works: the link is pasted, and Approve is confirmed with the fingerprint. The number is asked only on the D63 pairing (a Developer switch, off by default); whether it was asked is recorded. |
| `pair-plain-refused` | The guide's step p1, only with `CLASSROOM_PAIR_FORCE=1` (else SKIP: it writes to the student lab runner). A plain `vta-agent-memory pair` into the same Tutor home stops before any link, with the plugin's "already has a finished pairing" and a non-zero exit. |
| `pair-force-ok` | With `CLASSROOM_PAIR_FORCE=1`: as after the guide's reset, Tutor is revoked on the phone, then `pair --force` (run-agent-connect-pair.mjs with `PAIR_FORCE=1`) pairs into the same home, approved with the fingerprint, with a new agent key. The later chapters use the new Tutor. |
| `tutor-connected` | AI agents shows Tutor as Connected. |

### CH2 Tell it about you

| Row | What it proves |
| --- | --- |
| `chat-daemon-up` | `vta-agent-memory daemon --provider claude` is running. |
| `chat-reply` | Tutor answers in the private chat. The detail quotes `suggest_note`'s own result. |
| `chat-suggestion` | Tutor's `suggest_note` shows "Add to my profile?". When its result says it "could not be sent" or "not paired", the row fails as "the plugin did not send it (daemon turn without the phone connection; needs plugin fork #138 or later)". |
| `ux-suggestion-after-reply` | #1758: the suggestion card is drawn below Tutor's reply it came with. The row compares where each is on screen (the page source's bounds), since GiftedChat's list is inverted. |
| `chat-note-added` | Add saves the note. |
| `profile-note-listed` | Your profile lists the note. |
| `chat-reply-name`, `chat-suggestion-name`, `chat-note-added-name` | The guide's second message in step c2, "My name is Sam Rivera. I take Algebra II (A) and Biology (B+), and I won first place at the regional science fair.": Tutor answers, its card shows the second note, and Add saves it (the Add on that card, found by its words). |
| `profile-note-direct` | A fallback, run only for a note whose suggestion never arrived (the guide adds profile data only through Tutor): the same words added by hand on Your profile, so the forms still have them. SKIP when both suggestions came. |
| `profile-notes-once` | The guide's check: Your profile lists each note Tutor suggested exactly once, and no other note. Needs both Adds. |
| `chat-channel-reply` | The channel path, the guide's Claude Code session: `serve` with its channel, driven by channelClient.mjs's stand-in host (`startChannelSession`, `tutorTurn`). The first message again; the channel turn answers, and a new reply shows on the phone. The daemon rows above stay as the contrast. |
| `chat-channel-suggestion` | On the channel path, a new card with the first note. It is not added ("Don't add"), so the profile keeps each note once. |

Tutor's notes are first person, as the person or the real Tutor writes them (fake-claude.mjs `SUGGESTIONS`): "I'm in 10th grade and I play violin in the school orchestra." and "My name is Sam Rivera. I take Algebra II (A) and Biology (B+). I won first place at the regional science fair." The school site's rules fill every field from them (name "Sam Rivera", grade "10", courses, activities, awards).

### CH3 and CH4: Lincoln (`:8788`) and Riverside (`:8789`)

| Row | What it proves |
| --- | --- |
| `<school>-ask` | The one-scan code, pasted, asks "Let “<school>” send you a request?" and says only the VTA's address goes. The answer is Yes. |
| `hcp-management-client` | The student's VTA routes the school's request to the phone. When it can't, the row prints `MANAGEMENT_CLIENT_NEEDED <did>`. |
| `<school>-number` | The phone asks for the number the site shows, and the number is typed. |
| `<school>-approve-screen` | The Approve screen shows its purpose (the school's own words), category and time. |
| `riverside-time-limit` | Riverside asks for its own time (`HCP_SITE_EXPIRES_IN`). |
| `<school>-approve` | Approve is confirmed with the fingerprint, and the phone shows Connected. |
| `span-approve-<school>` | Time from the Approve tap to the site's approved state. |
| `<school>-read` | The site read every question with no error. |
| `<school>-form-filled` | The school's form (`/state.json` `fields`), read once it is settled (`!filling`: a site with a model shows the rules' form first), has every field it asks for filled. A field the rules filled (`by: "rules"`) holds a value taken from the note it names; one the model filled (`by: "model"`) may reword it, so only its source is checked. Lincoln asks for name, grade and courses; Riverside for name, grade, activities and awards. It SKIPs when a note is on the profile neither from Tutor's card nor from the fallback. |
| `<school>-form-sources` | Every field shows its source, and each source is one of Tutor's two notes, word for word. |
| `<school>-form-submit` | Submit (`POST /submit` with the filled values, as the person presses it) is accepted by the site. |
| `<school>-what-it-saw` | Keyring's "What it saw" lists the read. |
| `ux-scanner-routes-ask` | #1760: Riverside's code is pasted in AI agents' own scanner ("Connect an agent"), and it opens "Let “<school>” send you a request?", not "This isn't a code for connecting an agent". Lincoln's code is pasted in the home scanner, the control. When the ask doesn't open, the row records what showed, and the visit goes on from the home scanner. |
| `await-fetch` | SKIP (see "Not covered"). |

### UX: the two visits, and Requests after them

| Row | What it proves |
| --- | --- |
| `ux-no-name-step` | #1760: after Yes, in each visit, the number comes next. Neither "Connect “<school>”" (`HcpConnectLabel`) nor "Name this site" (`HcpConnectName`) shows. On an older build the visit still answers that step, and the row fails. |
| `ux-approve-claim-line` | #1760: each school's Approve screen, titled with its name, shows "Its name isn't checked. Anyone can type any name." (`HcpConnectNameUnverified`), read from the same page source as the Approve screen. The Done screen after it (`ConnectConnected`) is read from one source before the visit leaves it, and must show the same line. |
| `ux-requests-rows` | #1759: Requests (My VTA → its Requests row) lists each approved school's request under the name the phone kept for it, under "Earlier" (inside `RequestsEarlier`, its heading drawn) and marked "Approved", and none of those rows says "Declined" or "Denied". The detail records every row's words; the Requests page's source and a screenshot are kept while it is on screen (`classroom-requests.xml` and `classroom-requests-*.png`, and `classroom-requests-scrolled` after the scrolls). |
| `what-it-read-rows` | Each school's "What it saw" (after its site read) has every read row opened in turn, not only the first, each to at least one note's text. A `WHAT_IT_READ` line per read row records its title and every note text it opened to. |

### CH5 The class room

| Row | What it proves |
| --- | --- |
| `room-created` | C's admin creates an open room for this run (`vtc-admin.mjs room-create --record-members`, create/0.6). Its profile lists `kind`, `inReplyTo`, `writtenAt` (what the VTC console sends for a new room) and `memberProfile`, which Tutor's name record needs (`plan.mjs` `ROOM_RECORD_MEMBERS`; `CLASSROOM_ROOM_RECORD_MEMBERS` overrides it). |
| `curator-teacher`, `curator-student` | Each persona is admitted with `read,write,curate`, which makes it a curator of that room. |
| `teacher-in-room` | The teacher finds the offer on Messages, joins with the fingerprint, and the room opens with no trouble state. |
| `student-sees-offer`, `span-offer-visible` | The offer shows on the student's Messages, and how long that took. |
| `student-joins`, `span-join-in` | The student joins with the fingerprint, and how long that took. |
| `tutor-added` | The student adds Tutor from the composer's "+" with the fingerprint, and gets "What it remembers". |
| `tutor-listed` | Room info lists Tutor under "Agents in this room". |
| `serve-up` | `vta-agent-memory serve` runs alone, with no room-session terminal. |
| `room-session-up` | Only with `CLASSROOM_ROOM_SESSION=1` (off by default until a live run proves it; else SKIP): `vta-agent-memory room-session`, the guide's terminal B, with `bin-room-session/` first on PATH (its `claude` runs roomSessionClient.mjs for the session). `serve` stays up beside it (it holds the VTA connection and reads the rooms, and starts no headless turn while a room session runs); the room replies are then the room session's, and the reply rows read its log (`classroom-room-session.log`). |
| `teacher-post` | The homework the teacher posts shows on both phones. |
| `teacher-post-is-hers` | The guide's step 5.2: on the teacher's own phone her post shows as hers: no author label on it (OWN_POST_IDS says what the two DIDs were). |
| `mention-picked` | Typing `@` offers Tutor's row, and picking it puts `@<handle>` in the field. |
| `tutor-reply-student`, `tutor-reply-teacher` | Tutor's reply shows on each phone within 120 s. The stand-in's reply is a neutral "Stand-in Tutor: I see your mention.": it claims no knowledge of the room, as the room session has none (see "What the stand-in can't show"). |
| `room-reply-knows-homework` | After `tutor-reply-student`, and needing it: the reply on the student's phone holds "Homework:". A SKIP for now, "expected to fail until the plugin lets the room session read its own room's recent posts (open question to Brendan; D56)". Setting `plan.mjs` `ROOM_REPLY_READS_ROOM` to `true` turns the check on. |

### Beyond the video (fork.14)

| Row | What it proves |
| --- | --- |
| `tutor-name-teacher` | #118: the teacher's phone names Tutor on its reply. A SKIP for now, "expected until the upstream room-profile fix is released (VTA after 0.99.0)", with the author the teacher's phone showed; `plan.mjs` `ROOM_NAMES_RELEASED` set to `true` turns the check on. |
| `span-reply-student`, `span-reply-teacher` | #127/#128: time from the mention to the reply on each phone, against a 90 s budget, with `serve` alone. |
| `two-mentions-once` | #129/#130: two mentions sent back to back get exactly two replies, and no duplicate within 30 s more. |
| `recall-room-private` | #116: in the private chat, the guide's "Look in my class room: what homework did my teacher post?" is answered from the offered room. The stand-in's `memory_recall` output (or a room item it opened with `memory_get`) must hold the teacher's homework. The detail says when recall returned 0 items, and which tools the stand-in used ("stand-in: memory_recall → memory_get (a real model may choose differently)"). |
| `recall-room-private-channel` | The same question on the channel path (`serve` and its channel); the channel turn recalls the room and replies. |
| `ux-requests-own-agent` | #1763, on the channel path (where `serve` holds the plugin's HCP side): "Ask my profile for my grades" makes the stand-in call `context_query`. Its first call asks the person, so Requests must list the waiting request as "Tutor (your AI agent) asks to read your profile", and no waiting row may say "Agent …", "Unnamed reader" or "Someone asks to read your profile". The request is then declined (its card, the number context_query gave, Decline: never Approve). When context_query put no request at the VTA (not offered, or it answered unavailable), the row SKIPs with its answer. |

### CH7 Switch to Codex

Tutor's model changes from Claude to Codex. The agent, its home and its grants stay the same. This chapter runs before CH6.

| Row | What it proves |
| --- | --- |
| `codex-daemon-up` | `serve` and the Claude daemon are stopped. Then `vta-agent-memory daemon --provider codex` runs, and `codex` on its PATH is the stand-in. |
| `codex-recalls-granted` | In the private chat, "What homework did my teacher post?" is answered through Codex: the reply starts "Stand-in Tutor (codex):" and holds the homework. The stand-in codex's log has its provider line and a `memory_recall` that returned the homework. The detail says when recall returned 0 items. |
| `codex-same-memory` | Codex's turn read the same memory as Claude's turn in `recall-room-private`. Both started the same memory server (the same `memory-bridge --config <file>`, so the same daemon), and both recalls name the same `contextId`. Switching models did not switch or copy the memory. |
| `codex-refused-outside-grant` | "What is in my Medical memory?" asks for a memory Tutor was never granted. Under Codex, `memory_get { key, memory: "Medical" }` is refused ("no memory called `Medical`…"). Then the same question goes to Claude, with its daemon started for that one turn, and the refusal is in the same words. Both replies show on the phone. |
| `codex-no-owner-servers` | Every Codex turn was given `--ignore-user-config` and `-s read-only`, and only the memory server came in line. So none of the owner's own MCP servers run. |

### CH6 Take it back

| Row | What it proves |
| --- | --- |
| `revoke-lincoln` | Lincoln is revoked in Keyring. |
| `lincoln-ended`, `span-revoke-ended` | Lincoln's site shows "Access ended" within `REVOKE_LIMIT_S` (default 240). The seconds are measured. |
| `lincoln-told`, `span-revoke-told` | The notice line says `Revoked. "<school>" was told at …`. |
| `lincoln-read-again-not-sent` | The site's own guard: a question after the end is not sent. |
| `riverside-still-reads` | "Read again" on Riverside still reads. |

### At the end

| Row | What it proves |
| --- | --- |
| `nav-log` | #1756: the student's logcat has this run's `[Nav] <Stack> › <Screen>` lines (read after the visits and at the end, by the phone's clock), with the Approve screen's route (`Connect an agent (HCP)`) among them. A `NAV_LOG` line lists the screens, by route name only. |

On a build without these fixes, each `ux-*` row and `nav-log` fails with its reason. Nothing needs them, so no other row is skipped.

### Cleanup

The cleanup runs in `fin()` and in the driver's `cleanup()`:

- Riverside is revoked, and Tutor is revoked on the phone.
- `serve` and the daemon are stopped.
- The curator grants are taken back (`room-member-remove`). The room is archived (`room-archive … noAccess`), because an active room is refused removal (`wrongState`), then removed (`room-remove … 0`).
- Both personas are removed from C (`JOIN_MEMBER` lines).
- On the teacher runner, the phone keys made since T0 are removed (`keys_since`). On the student runner, every entry made since T0 is removed except the student phone's own key.
- The sites are stopped and the teacher's app is uninstalled. Then the teacher's emulator is stopped by its own serial, and the student's after it.

Nothing is faked:

- Every number is typed.
- Every Approve, Join and add-to-room is confirmed with the emulator's fingerprint at the system's prompt.
- Every row asserts what a phone, a site or the plugin showed.

## Metrics

Every row records its seconds. The MC chapter also records its steps (`metrics.steps`, `METRIC step` lines): the card's first open, the set from the tap to this phone shown as main, and the re-read. `span-*` rows are timed spans with budgets, set by `CLASSROOM_BUDGET_<OFFER|JOIN|REPLY|APPROVE|REVOKE|TOLD>_S`. A span over its budget prints `WARN` and still passes, unless `STRICT_TIMING=1` makes it fail.

For each phone in each chapter:

- `dumpsys gfxinfo <app> reset` runs at the chapter's start.
- At its end, the leg reads the total frames, the share of janky frames, and the 90th and 99th percentile frame times.
- The page source is sampled every `CLASSROOM_SAMPLE_MS` (default 500; 0 turns sampling off) for loading states (`plan.mjs` LOADING_IDS, a ProgressBar, "Loading" text) and trouble states (`lib/pages/rooms.js` troubleOn).

All of it goes to `$LEG_DIR/metrics.json`, with `METRIC` lines in the leg log.

## The stand-in `claude`

The plugin runs `claude` from PATH in two places. `bin/claude` is put first on PATH for the Tutor's plugin only, and it answers both through the plugin's own MCP tools:

- **A headless room turn of `serve`** (src/room_turns.rs and src/room_server.rs `room_turn_command_with`). Its argv is `--strict-mcp-config --mcp-config <room-session/mcp.json> --tools "" --disable-slash-commands --settings <…> --allowedTools mcp__vta-memory-room__room_inbox,mcp__vta-memory-room__room_reply --output-format text -p <prompt>`, and its environment is cleared down to PATH, HOME and a few more. The stand-in:
  1. starts the configured `vta-memory-room` server (`serve --room --no-channel`);
  2. calls `room_inbox` with no arguments;
  3. calls `room_reply { mention: <event id>, text }` once per event (`RoomReplyParams` takes exactly those two fields), with the text "Stand-in Tutor: I see your mention.".
- **A private chat turn of `daemon --provider claude`** (src/daemon.rs and src/provider.rs). Its argv is `-p --output-format text --strict-mcp-config --allowedTools=mcp__vta-memory --mcp-config <daemon-turn/mcp.json>`, and the event comes as a prompt on stdin. Its stdout is the reply. The stand-in:
  - for a message about the homework, calls `memory_recall { query, sources: ["rooms"] }`, then `memory_get { key, room }` for each room item recall listed without its text;
  - for a message naming the Medical memory (a memory Tutor was never granted), calls `memory_get { key: "user/notes", memory: "Medical" }` and answers with the refusal;
  - for a message asking to read the profile ("Ask my profile for my grades"), calls `context_query { question }` and answers with its status (and the number, when it asks for approval);
  - for anything else, calls `suggest_note { text }`, the first-person note for that message (`SUGGESTIONS`: the second for "My name is …", else the first), each with its own answer.

On the channel path (CH2's and beyond's channel rows), the host is channelClient.mjs's `startChannelSession` over `serve`, each chat event answered by its `tutorTurn`, and a profile request by fake-claude.mjs `channelProfileTurn` (the same `context_query`, then `reply`). Its log is `$HOME/classroom-channel-claude.log`.

What it did is appended to `$HOME/classroom-fake-claude.log`, which is the Tutor's plugin home, including a `tools used: …` line per chat turn and recall's item count. The driver reads it.

## The stand-in `codex`

The plugin runs `codex` from PATH for a private chat turn of `daemon --provider codex` (src/provider.rs, the codex row, and src/turn_memory.rs `inline_overrides`). Its argv is `exec --skip-git-repo-check --ignore-user-config -s read-only`, then four `-c mcp_servers.vta-memory.<field>=<TOML value>` options (`command`, `args`, `env` and `default_tools_approval_mode`), then `-` (the prompt on stdin). There is no config file: the memory server comes in line. `bin/codex` is put first on PATH beside `bin/claude`. The stand-in:

1. reads the memory server's command, args and env from those `-c` options;
2. reads the prompt from stdin;
3. starts the server over stdio (`mcpStdio.mjs`) and runs the same chat turn as the stand-in claude, with the same tools and arguments.

Its answers start "Stand-in Tutor (codex):". What it did is appended to `$HOME/classroom-fake-codex.log`. Each turn's first line says the provider and the flags it was given.

`daemon` and `serve` are never run for the same agent at once. The daemon's help says not to, and both own the agent's one mediator session. So the leg runs the daemon for CH2, stops it, runs `serve` for CH5, stops it, runs the daemon again for #116, then the Codex daemon for CH7.

## What the stand-in can't show

The stand-ins answer fixed texts through fixed tool calls. Two things a real model does differently are therefore not proven by the leg:

- **The in-room mention.** The plugin's room session is given the mention's text alone, with no room history and no memory tools (by design: plan decisions D55 and D56). A real model answering "@Tutor what is the homework?" in the room cannot know what the teacher posted. The stand-in's room reply is a neutral acknowledgement so it does not hide that, and `room-reply-knows-homework` is a SKIP until the plugin lets the room session read its own room's recent posts.
- **The profile request in a daemon turn.** A daemon turn's memory server has no HCP side (fork.14 `turn_memory.rs` serves `MemoryMcp::new` without `with_hcp`): `context_query` answers "This agent has no HCP Context Client." there, so no request reaches the phone. That is why `ux-requests-own-agent` runs on the channel path, where `serve` connects the HCP side. Whether `serve`'s first `context_query` reaches the VTA on the lab runner (its HCP identity connecting) is not yet proven by a run; where it cannot, the row SKIPs with what context_query answered.
- **The second chat message on the channel path.** channelClient.mjs's `tutorTurn` suggests the first note for any message about the person, so the channel rows send only the first message.
- **Which tool the private recall uses.** The stand-in always calls `memory_recall`, then `memory_get` for the room items. A real model may choose `context_query` (a read of the HCP profile) instead and miss the room's homework. `recall-room-private` passing says the room path works when it is chosen, not that a model chooses it. The stand-in logs the tools it used (`tools used: …`), and the row's detail repeats them.

## Environment

All of these come from the gate's env file (`$GATE_ENV`). None is in the repository.

| Variable | What |
| --- | --- |
| `STUDENT_SLUG`, `STUDENT_DID`, `STUDENT_URL`, `STUDENT_PNM_HOME` | the student's runner (VTA 0.95, HCP on); pnm with that runner's own home, `VTI_SECURE_STORE=file` |
| `TEACHER_SLUG`, `TEACHER_DID`, `TEACHER_URL`, `TEACHER_PNM_HOME` | the teacher's runner |
| `PNM_BIN` | pnm, the same for both |
| `C_DID`, `C_NAME`, `C_REST`, `C_ADMIN_CRED_FILE` (or `C_ADMIN_CRED`) | the lab community, its VTC's `/v1` base, its admin's credential (`{did, privateKeyMultibase}`) |
| `VTC_STEPUP_APPROVER_SEED` | the name vtc-admin.mjs reads (`CLASSROOM_STEPUP_APPROVER_SEED` is taken as the same; two different files under the two names stop the leg): the PATH of a file holding the 32-byte hex seed of a did:key enrolled as the C admin's step-up approver (made once with `vtc-admin.mjs approver-redeem`, see One-time setup). Room create, members/add and members/remove ask for a step-up bound to the request; without it, the refusal and the admin console's link are printed, and the room rows fail |
| `TUTOR_BIN` | the plugin's binary, fork.14, built with HCP (it also runs the school sites unless `HCP_SITE_PLUGIN` names another) |
| `TUTOR_HOME` | a folder for the Tutor's homes, one per run (`run-<stamp>`) |
| `CLASSROOM_SITE_MEDIATOR_DID` | the mediator for the sites' one-scan codes |
| `CLASSROOM_STUDENT_AVD`, `CLASSROOM_TEACHER_AVD` | defaults `Classroom_Student_API_33`, `Classroom_Teacher_API_33` |
| `SCHOOL_A_NAME`, `SCHOOL_B_NAME` | default "Lincoln High School <run stamp>" and "Riverside STEM Academy <run stamp>": each run's readers have names of their own, because the student phone keeps earlier runs' |
| `SCHOOL_A_EXPIRES_IN`, `SCHOOL_B_EXPIRES_IN` | each school's time limit, in seconds (default 7200 each, as in the video) |

The two schools are started as in the demo video (its `schools-start.sh`), with the site's school form (`hcp-site/school.mjs`) and the site marker:

- **Lincoln** has the default form (name, grade, courses) and the purpose words "Transfer enrollment: your name, grade and courses".
- **Riverside** has the form name, grade, activities and awards, the purpose words "Summer program application: your name, grade, activities and awards", and its own look (program, initials, colours, town).

The two notes the run adds hold every field either form asks for. Their data is made up.
| `REVOKE_LIMIT_S`, `STRICT_TIMING`, `CLASSROOM_BUDGET_*_S`, `CLASSROOM_SAMPLE_MS` | see Metrics |
| `CLASSROOM_PAIR_FORCE` | `1` runs `pair-plain-refused` and `pair-force-ok` (a second pairing into the same home with `--force`: it writes to the student lab runner). Off by default |
| `CLASSROOM_ROOM_SESSION` | `1` starts `room-session` beside `serve` for CH5's mentions (`room-session-up`). Off by default until a live run proves it |
| `CLASSROOM_MC_CARD` | `1` runs the MC chapter (the build must have PR #1749, and the student's runner must be VTA 0.97 or later with no `[hcp] management_client` line); anything else SKIPs its rows. Off by default |

Ports:

- Appium: 4766 for the student link and the driver's two sessions, 4770 for the teacher link, and 4774 for the pairing's own (4768 is smoke-ios's and update-ios's).
- UiAutomator2 system ports: 8276 (student), 8278 (teacher), 8286 (pairing).
- Enrolment pages: 8296 and 8298.
- Sites: 8788 and 8789.

## One-time setup

1. **Two runners**, provisioned by Alberto in the Farm console on the VTA 0.95 image, with HCP on for the student's. Give each its own pnm home.
2. **Every write on the two new runners needs Alberto's yes until he lists them as lab agents.** That covers links, grants, approvals and cleanup deletes. Until then, the leg is not run against them.
3. **The student runner's `[hcp] management_client`.** A school's request goes to the VTA's `[hcp] management_client` (VTI vta-service-v0.95.0, `vta-service/src/trust_tasks/hcp.rs`, `management_client()`). Without it, the request goes to the VTA's one unrestricted admin, and with several admins it is answered `unavailable`. The runner has a pnm admin, so once the phone links there are two. Set `management_client` to the student phone's admin DID in the Farm console, by hand, once: pnm can't set it. The leg prints `MANAGEMENT_CLIENT_NEEDED <did>` on the `hcp-management-client` row when the VTA answered `unavailable`.
   On VTA 0.97 or later there is no such line: the phone names itself on its Management Client card (PR #1749), and the MC chapter does that with `CLASSROOM_MC_CARD=1`.
4. **Two AVDs**, `Classroom_Student_API_33` and `Classroom_Teacher_API_33` (API 33, Pixel 6). Each needs a screen-lock PIN of 1234 and fingerprint 1 enrolled. They stay set: clearing the lock deletes the fingerprint, so the leg never clears it. The AVDs persist, and the student's keeps the app.
5. **Two emulators at once.** `scripts/emu.sh` refuses a second emulator unless it is started with `EMU_ALONGSIDE=<the first's serial>`, which the leg does for the teacher. It keeps the 10-01 guards:
   - the first emulator must be emu.sh's own and still accounted for;
   - the memory check counts both guests;
   - each serial has its own pid file, so `emu.sh stop emulator-5578` stops the teacher only;
   - SIGTERM only, never SIGKILL;
   - `status` passes two emulators only when both are accounted for.

   A first cold boot can outlast emu.sh's 360 s, so the leg tries the boot once more. Neither AVD is ever booted with `-wipe-data`, which would erase the enrolled PIN and fingerprint. The teacher is reset each run by uninstalling the app before its link. The student keeps everything.
6. **The community C and its admin's step-up approver.** The admin credential file is `C_ADMIN_CRED_FILE`. The room calls take a step-up bound to each request. An admin with no step-up factor is refused (`403 permissionDenied`, "step-up required … who holds no step-up factor at this community"), so the admin needs an enrolled approver, made once:
   1. When the admin is granted at the community, the admin console shows its requester an approver invite, once: a URL `…/admin/enrol-approver#token=…` and a claim code.
   2. Run `node tsp-reference/ref-20-local-vetting/vtc-admin.mjs "$C_REST" "$C_DID" "$C_ADMIN_CRED_FILE" approver-redeem '<the URL>' '<the claim code>' <seed file>`. It mints a fresh approver did:key, writes its seed to `<seed file>` (mode 600, never over an existing file), and redeems the invite as the admin.
   3. Set `VTC_STEPUP_APPROVER_SEED=<seed file>`.

## Why the student phone keeps its link

The student phone is linked once, and later runs reuse that link:

- **Linked once.** When the student runner has no record of the phone, `link-student` links it and writes the phone's admin DID to `$GATE_HOME/classroom/student-phone.json`. That DID is the newest phone-labelled key on the runner since the link started.
- **Reused after that.** Later runs check that the app is installed and that this key still holds an entry on the runner. If both hold, they install the new build in place (`adb install -r`, which keeps the app's data) and PASS "already linked to this VTA".
- **Never removed in cleanup.** Cleanup never removes the phone's own key, because `management_client` names it.

## Not covered (said in the rows, never passed)

- **`--await-fetch` (#124/#126).** The site runs `hcp connect --await-vta` only, and Keyring at this branch has the `/vti/flow/hcp-fetch/0.1` vectors but no reader for it. The row is a SKIP.
- **An in-app room offer.** The app at this branch has no create, invite or offer action in rooms (`RoomsService` lists, reads, writes, curates and accepts offers). The offer comes from the community (`room-member-add`), and the rows assert that it arrives on each phone.
- **"You're in".** That text is not in the app's copy at this branch. Joining is asserted by the room opening (composer shown, no trouble state).
- **Tutor's name on the teacher's phone.** Keyring sets the agent's badge and name only on its owner's phone (`markOwnAgents`). On another member's phone the name comes from the agent's name record in the room (#118), or the phone falls back to "Member …". `tutor-name-teacher` checks exactly that.

## Tests

```sh
node --test e2e/classroom/*.test.mjs
```

The tests use Node built-ins only. They cover the stand-in `claude` and the stand-in `codex` against a stand-in room server and a stand-in memory server, with the plugin's argv and tool argument names (the codex argv is copied from provider.rs's and turn_memory.rs's own tests), plus the rows and needs, the Management Client card's states and verdicts, the handle, page reading, spans, gfxinfo, the samples, the site's verdicts and the ACL reads.
