#!/usr/bin/env node
/**
 * The classroom leg's driver (e2e/gate/legs/classroom.sh): the demo video's flow end to end on two Android emulators,
 * a STUDENT and a TEACHER, then what vta-agent-memory v0.8.4-fork.14 adds beyond it. The leg links both phones first
 * (rows link-student, link-teacher) and starts the two school sites; this runs every other row, in this order
 * (e2e/classroom/plan.mjs ROWS, with what each needs):
 *
 *   setup  join-student, join-teacher: both ask to join the lab community C; C's admin approves (JOIN_MEMBER lines)
 *   MC     only with CLASSROOM_MC_CARD=1 (else each row SKIPs): PR #1749's Management Client card on the student's Your
 *          profile, for a VTA 0.97+ with no [hcp] management_client line. mc-card-shown, mc-none-before (nobody named,
 *          twice, before any tap), mc-set-main ("Make this phone answer for you" or "Make main", the owner check if
 *          asked; the config line FAILs it), mc-get-after (out and back in: still main), mc-did-is-acl (the DID named
 *          is PHONE_ADMIN_DID), mc-source-phone (store, not config), mc-remove-dialog (this phone's Remove opened, read,
 *          cancelled; never confirmed), mc-teacher-control (the teacher's 0.95 draws no card and offers no change)
 *   CH1    tutor-pair (`vta-agent-memory pair`, the link pasted, the number typed, Approve with the fingerprint:
 *          run-agent-connect-pair.mjs), tutor-connected (AI agents shows Tutor, Connected)
 *   CH2    chat-daemon-up (`daemon --provider claude`, the stand-in claude first on PATH), chat-reply, chat-suggestion
 *          (Tutor's suggest_note shows "Add to my profile?"), ux-suggestion-after-reply (#1758: the card drawn below the
 *          reply it came with), chat-note-added (Add), profile-note-listed (Your profile lists it), profile-note-direct
 *          (a note added in the app: name, courses, awards)
 *   CH3    Lincoln High School (site A): lincoln-ask (the one-scan code pasted; "Let “Lincoln …” send you a request?",
 *          Yes: only the VTA's address), hcp-management-client (the VTA routes the request to the phone, or
 *          MANAGEMENT_CLIENT_NEEDED <the phone's admin DID>), lincoln-number, lincoln-approve-screen, lincoln-approve
 *          (fingerprint, Connected), span-approve-lincoln, lincoln-read (the site read every question),
 *          lincoln-form-filled, lincoln-form-sources, lincoln-form-submit (the school form, from the site's
 *          /state.json: filled from this run's profile notes, each field's source, Submit accepted),
 *          lincoln-what-it-saw
 *   CH4    Riverside STEM Academy (site B, its own time limit): the same rows, riverside-time-limit (Approve says its own
 *          hours), and await-fetch (SKIP: the site has no --await-fetch mode at this branch). Its code is pasted in AI
 *          agents' own scanner: ux-scanner-routes-ask (#1760: it opens the ask, not "This isn't a code for connecting
 *          an agent"; where it does not, the visit goes on from the home scanner, Lincoln's path)
 *   UX     ux-no-name-step (#1760: no name step after Yes, in either visit), ux-approve-claim-line (#1760: Approve says
 *          the school's name is not checked), ux-requests-rows (#1759: Requests' rows for the two schools use their
 *          kept names, none says Declined), what-it-read-rows (each school's What it saw: every read row opened, each
 *          to at least one note text; WHAT_IT_READ lines)
 *   CH5    room-created (C's admin, with its step-up), curator-teacher and curator-student (each admitted with `curate`:
 *          a curator of the room; CURATOR_GRANT lines for the leg's cleanup), teacher-in-room, student-sees-offer,
 *          span-offer-visible, student-joins (fingerprint), span-join-in, tutor-added, tutor-listed, serve-up (`serve`
 *          alone: no room-session), teacher-post, mention-picked (@ and Tutor's row), tutor-reply-student,
 *          room-reply-knows-homework (SKIP: the room session gets the mention's text alone, D55/D56; plan.mjs
 *          ROOM_REPLY_READS_ROOM turns it on), tutor-reply-teacher
 *   beyond tutor-name-teacher (#118), span-reply-student and span-reply-teacher (#127/#128, budget 90 s),
 *          two-mentions-once (#129/#130), recall-room-private (#116: the private chat recalls the offered room)
 *   CH7    Tutor's model switched from claude to codex (`daemon --provider codex`, the stand-in codex first on PATH):
 *          codex-daemon-up, codex-recalls-granted (the homework, through codex), codex-same-memory (the memory codex's
 *          recall read is the one claude's read), codex-refused-outside-grant (a memory never granted is refused,
 *          in the same words as under claude), codex-no-owner-servers (`--ignore-user-config`, the memory server alone)
 *   CH6    revoke-lincoln, lincoln-ended (within REVOKE_LIMIT_S), span-revoke-ended, lincoln-told ("was told at"),
 *          span-revoke-told, lincoln-read-again-not-sent (the site's own guard), riverside-still-reads
 *   end    nav-log (#1756: the student's logcat has this run's [Nav] lines, the Approve screen's route among them)
 *
 * The ux-* rows and nav-log check the app's UX fixes; on a build without them each FAILs with its reason, and the flow
 * goes on as before (an older build's name step is still answered, Riverside's code still pasted at home).
 *
 * Rows are lib/rows.js rows: a failing row never stops the later ones, and `needs` SKIPs its dependents. Every row
 * records its seconds; span-* rows are timed spans with budgets (CLASSROOM_BUDGET_<NAME>_S) that WARN rather than FAIL
 * unless STRICT_TIMING=1. Each chapter records, per phone, `dumpsys gfxinfo` (frames, janky %, p90, p99) and samples of
 * loading and trouble states (CLASSROOM_SAMPLE_MS, default 500; 0 turns sampling off). All of it goes to
 * metrics.json in the run directory, and METRIC lines in the output.
 *
 * Nothing in the product is skipped: every number is typed, every Approve and Join is confirmed with the emulator's
 * fingerprint at the system's prompt. The Tutor's model is the stand-in claude (e2e/classroom/fake-claude.mjs), and from
 * CH7 the stand-in codex (fake-codex.mjs): they answer fixed texts through the plugin's own MCP tools.
 *
 * Environment (the leg sets it from the gate's private env file; nothing private is in the repository):
 *   PROMPT_MODE (pin), DEVICE_PIN (1234), USE_PIN_AT (146,2242)   how the system's owner prompt is answered
 *   STUDENT_SERIAL, TEACHER_SERIAL (emulator-5576, emulator-5578), STUDENT_SYSTEM_PORT, TEACHER_SYSTEM_PORT,
 *   APPIUM_PORT (4766), PAIR_APPIUM_PORT (4774), FINGER (1), E2E_APP_ID, E2E_RUN_DIR
 *   STUDENT_DID, STUDENT_AVD                       the student's VTA (0.95, HCP on) and AVD
 *   C_DID, C_NAME, C_ADMIN ("<rest> <did> <credential file>")   the lab community and its admin (vtc-admin.mjs)
 *   VTC_STEPUP_APPROVER_SEED                       the admin's step-up approver (room create and members/add)
 *   CLASSROOM_ROOM_RECORD_MEMBERS                  the room profile's record members (plan.mjs ROOM_RECORD_MEMBERS)
 *   TUTOR_BIN, TUTOR_HOME, TUTOR_NAME (Tutor), GRANTER_DID   the plugin, its home for this run, the phone's admin DID
 *   SCHOOL_{A,B}_URL, _NAME, _EXPIRES_IN, _FIELDS, _PURPOSE  the two schools as the leg started them
 *   PHONE_ADMIN_DID                                the student phone's admin DID (MANAGEMENT_CLIENT_NEEDED, mc-did-is-acl)
 *   CLASSROOM_MC_CARD (off), CLASSROOM_PHONE_STATE the MC chapter's switch; student-phone.json (its linkedAt is recorded)
 *   CLASSROOM_LEG_ROWS                             "link-student=PASS,link-teacher=PASS": the leg's own rows
 *   REVOKE_LIMIT_S (240), STRICT_TIMING, CLASSROOM_BUDGET_*_S, CLASSROOM_SAMPLE_MS, E2E_ONLY_ROWS
 *
 *   (run by the leg)  galarm 5400 node run-classroom.mjs
 */
import "./lib/cli-guard.js";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { fencedMessage, isChat, logger, startChannelSession, tutorTurn } from "./classroom/channelClient.mjs";
import {
  CHAT_ANSWER,
  CHAT_ANSWERS,
  channelProfileTurn,
  chatAction,
  OUTSIDE_ANSWER,
  OUTSIDE_QUESTION,
  PROBE_REPLY,
  PROFILE_ANSWER,
  PROFILE_QUESTION,
  RECALL_ANSWER,
  ROOM_ANSWER,
  SUGGESTION,
  SUGGESTIONS,
} from "./classroom/fake-claude.mjs";
import { asCodex } from "./classroom/fake-codex.mjs";
import { startMcpServer } from "./classroom/mcpStdio.mjs";
import {
  ABOUT_ME,
  ABOUT_ME_NAME,
  BACK_TO_BACK,
  budgets,
  buildVersionVerdict,
  chatMessagesIn,
  codexIsolated,
  directNotesPlan,
  doneScreenOf,
  foldSamples,
  formNotesSkip,
  handleFor,
  handleInSuggestion,
  HOMEWORK,
  isReadRow,
  legBlock,
  legOutcomes,
  MC_OFF,
  MC_ROWS,
  mcCardOf,
  mcDidVerdict,
  mcGetAfterVerdict,
  mcNoneBeforeVerdict,
  mcOn,
  mcRemoveDialogVerdict,
  mcRemovePanelOf,
  mcSetTap,
  mcSetVerdict,
  mcShownVerdict,
  mcSourceVerdict,
  mcTeacherVerdict,
  MENTION_QUESTION,
  metricLines,
  NEEDS,
  ownAgentRequestSkip,
  ownAgentRequestVerdict,
  openSuggestionCards,
  requestsLogLines,
  profileNotesDrawn,
  visitStopped,
  withoutKeyLines,
  ownPostVerdict,
  PAIR_FORCE_OFF,
  pairForceOn,
  pairForceVerdict,
  plainPairRefusedVerdict,
  profileNotesOnceVerdict,
  approveClaimLineVerdict,
  approveScreenOf,
  chatReplyVerdict,
  chatSuggestionVerdict,
  codexRecallVerdict,
  mergeRows,
  navLinesOf,
  navLogVerdict,
  noNameStepVerdict,
  postsIn,
  postsWith,
  readGfxinfo,
  recallPrivateVerdict,
  requestRowsOf,
  requestsRowsVerdict,
  ROOM_QUESTION,
  ROOM_SESSION_OFF,
  roomCreateArgs,
  roomReplyKnowsHomeworkSkip,
  roomReplyKnowsHomeworkVerdict,
  roomSessionOn,
  sampleOf,
  scannerRoutesAskVerdict,
  spanVerdict,
  suggestionAfterReplyVerdict,
  suggestionCardOf,
  suggestionCardsOf,
  suggestionOrderOf,
  turnLogOf,
  turnToolsVerdict,
  tutorNameTeacherSkip,
  whatItReadLines,
  whatItReadVerdict,
  whatItSawOf,
  wordsUnder,
} from "./classroom/plan.mjs";
import { formFilled, formSettled, formSources, formSubmitted, hasRead, isApproved, isAsking, isEnded, isUnavailable, isWaiting, press, siteState, siteSummary, startOneScan, submitBody, waitSite } from "./classroom/site.mjs";
import { createAndroidHcpDriver } from "./lab-agent-connect/drivers/hcpAndroid.mjs";
import { granterArgs, pluginEnv } from "./lab-agent-connect/lib/chat.mjs";
import { TOLD } from "./lab-agent-connect/lib/hcpScript.mjs";
import { APP_ID, APPIUM_PORT, androidCaps } from "./lib/config.js";
import { byTestId, createSession, ensureAppium, existsTestId, scrollToTestId, sleep, stopAppium, tapTestId, waitForTestId } from "./lib/driver.js";
import { openMyVta, pasteLinkFromAgents, pasteLinkFromHome } from "./lib/flows.js";
import { unlockToHome } from "./lib/keyringRoles.js";
import { join, readMemberState } from "./lib/pages/join.js";
import { troubleOn } from "./lib/pages/rooms.js";
import { said, shot } from "./lib/pages/step.js";
import { createRows } from "./lib/rows.js";
import { runPath } from "./lib/runDir.js";
import { typeExact } from "./lib/typeExact.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const E = process.env;
const P = "com.ariesbifold:id/";
const ADMIN_CLI = path.resolve(here, "../tsp-reference/ref-20-local-vetting/vtc-admin.mjs");
const SHIM_DIR = path.join(here, "classroom", "bin");
// The room session's stand-in `claude` (CLASSROOM_ROOM_SESSION=1): first on PATH for `room-session` only.
const ROOM_SESSION_BIN = path.join(here, "classroom", "bin-room-session");
const TUTOR_NAME = E.TUTOR_NAME || "Tutor";
const FINGER = E.FINGER || "1";
const REVOKE_LIMIT_S = Number(E.REVOKE_LIMIT_S || 240);
const STRICT = E.STRICT_TIMING === "1";
const BUDGET = budgets(E);
const SAMPLE_MS = Number(E.CLASSROOM_SAMPLE_MS ?? 500);
// The system's owner prompt (Keyring's "Authenticate…"), as the lab answers it (lab.config.json emulator.promptAnswer):
// "pin" taps its Use PIN button at USE_PIN_AT (pixel_6, 1080x2400) and types DEVICE_PIN, touching the fingerprint only
// if the prompt stays up; on a cold boot the emulator's fingerprint token can fail the owner-confirm key ("Keyring
// couldn't confirm it's you"). "fingerprint" touches the finger only.
const PROMPT_MODE = E.PROMPT_MODE || "pin";
const DEVICE_PIN = E.DEVICE_PIN || "1234";
const USE_PIN_AT = (E.USE_PIN_AT || "146,2242").split(",").map(Number);
const C_ADMIN = String(E.C_ADMIN || "").split(" ").filter(Boolean);
// The two schools, started by the leg with the demo video's settings (classroom.sh start_site): each its own form.
const SCHOOLS = {
  lincoln: {
    key: "lincoln",
    url: E.SCHOOL_A_URL || "http://127.0.0.1:8788/",
    name: E.SCHOOL_A_NAME || "Lincoln High School",
    expiresIn: Number(E.SCHOOL_A_EXPIRES_IN || 7200),
    purpose: E.SCHOOL_A_PURPOSE || "",
    fields: (E.SCHOOL_A_FIELDS || "name,grade,courses").split(","),
  },
  riverside: {
    key: "riverside",
    url: E.SCHOOL_B_URL || "http://127.0.0.1:8789/",
    name: E.SCHOOL_B_NAME || "Riverside STEM Academy",
    expiresIn: Number(E.SCHOOL_B_EXPIRES_IN || 7200),
    purpose: E.SCHOOL_B_PURPOSE || "",
    fields: (E.SCHOOL_B_FIELDS || "name,grade,activities,awards").split(","),
  },
};
/** The profile notes this run adds (CH2, Tutor's two suggestions): a school form must fill from these and nothing else. */
const RUN_NOTES = [...SUGGESTIONS];
const ROOM_NAME = `Class ${new Date().toISOString().slice(5, 16).replace("T", " ")}`;
const runDir = E.E2E_RUN_DIR || path.join(here, "artifacts");
mkdirSync(runDir, { recursive: true });

const utc = () => new Date().toISOString().slice(11, 23) + "Z";
const log = (s) => console.log(`[e2e] ${utc()} ${s}`);
const firstLine = (err) => String(err?.message ?? err).split("\n")[0].slice(0, 220);
const secs = (t0, t1 = Date.now()) => Math.round((t1 - t0) / 100) / 10;

// ---------------------------------------------------------------- rows, timed, and metrics

const metrics = { leg: "classroom", startedAt: new Date().toISOString(), budgets: BUDGET, strictTiming: STRICT, rows: [], steps: [], spans: [], chapters: [], notes: [] };
const rows = createRows({ label: "classroom", needs: NEEDS });
const legRows = legOutcomes(E.CLASSROOM_LEG_ROWS);

/** A detail with the row's seconds after it. */
function timed(got, seconds) {
  const s = `${seconds.toFixed(1)} s`;
  if (got === undefined || got === true) return { ok: true, detail: `ok · ${s}` };
  if (got === false) return { ok: false, detail: `failed · ${s}` };
  if (got.skip) return got;
  return { ...got, detail: `${got.detail ?? (got.ok === false ? "failed" : "ok")} · ${s}` };
}

/** One row: SKIPs on a failed leg row it needs (the leg's link rows), records its seconds in metrics. */
async function row(name, fn, opts = {}) {
  const t0 = Date.now();
  const skip = opts.skip ?? legBlock(name, legRows) ?? undefined;
  const outcome = await rows.row(name, async () => timed(await fn(), (Date.now() - t0) / 1000), { ...opts, skip });
  metrics.rows.push({ name, outcome, seconds: (Date.now() - t0) / 1000 });
  return outcome;
}

/** A timed span as a row of its own: WARN over budget (a PASS) unless STRICT_TIMING=1. */
async function span(name, budgetKey, seconds) {
  const budget = BUDGET[budgetKey];
  const v = spanVerdict(seconds ?? null, budget, STRICT);
  metrics.spans.push({ name, seconds: seconds ?? null, budget, warn: v.warn });
  if (v.warn) console.log(`WARN ${name} ${v.detail}`);
  return row(name, () => ({ ok: v.ok, detail: v.detail }));
}

const passed = (name) => rows.outcome(name) === "PASS";

// ---------------------------------------------------------------- phones

const phones = {
  student: { role: "student", serial: E.STUDENT_SERIAL || "emulator-5576", systemPort: Number(E.STUDENT_SYSTEM_PORT || 8276), d: null, hcp: null, samples: [], timer: null },
  teacher: { role: "teacher", serial: E.TEACHER_SERIAL || "emulator-5578", systemPort: Number(E.TEACHER_SYSTEM_PORT || 8278), d: null, hcp: null, samples: [], timer: null },
};
const adbOf = (phone) => (...args) => execFileSync("adb", ["-s", phone.serial, ...args], { encoding: "utf8", timeout: 30000 });

/** A session on the phone's installed, linked app (never installs or resets), and its owner-check helper. */
async function openPhone(phone) {
  const caps = {
    ...androidCaps(),
    "appium:udid": phone.serial,
    "appium:systemPort": phone.systemPort,
    "appium:fullReset": false,
    "appium:noReset": true,
    "appium:enforceAppInstall": false,
    // The HCP fields autofocus and their screens do not move up for the keyboard (hcpAndroid.mjs).
    "appium:hideKeyboard": true,
    // The pairing runs in its own process on the student for minutes; the teacher's session must outlive it.
    "appium:newCommandTimeout": 1800,
  };
  delete caps["appium:avd"];
  delete caps["appium:app"];
  phone.d = await createSession("android", caps);
  phone.hcp = createAndroidHcpDriver({
    serial: phone.serial,
    finger: FINGER,
    session: phone.d,
    ...(PROMPT_MODE === "pin" ? { pin: DEVICE_PIN, usePinAt: USE_PIN_AT } : {}),
  });
  await unlockToHome(phone.d);
  log(`${phone.role}: session on ${phone.serial}`);
  return phone;
}

async function closePhone(phone) {
  stopSampling(phone);
  await phone.d?.deleteSession().catch(() => undefined);
  phone.d = null;
  phone.hcp = null;
}

/** The owner check a step may raise (the confirm sheet, then the system's prompt), answered with the fingerprint. */
const ownerOf = (phone) => async () => {
  const t0 = Date.now();
  return (await phone.hcp.ownerCheck(async () => Date.now() - t0 > 8000, 60000, false)) > 0;
};

/** The first of `ids` to show within `ms`, or null. */
async function firstShown(d, ids, ms) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(500)) for (const id of ids) if (await existsTestId(d, id, 250)) return id;
  return null;
}

/** The elements with testID `id` whose content-desc starts with `prefix`. */
const byDesc = (d, id, prefix) => d.$$(`android=new UiSelector().resourceId(${JSON.stringify(P + id)}).descriptionStartsWith(${JSON.stringify(prefix)})`);

/**
 * The phone's page source, asked of Appium directly: webdriverio logs every command's result, and the sampler's sources
 * through it filled classroom.out to 88 MB in five minutes (run 5). Nothing here is printed; a failing row's source goes
 * to a file (rows.js captureFailure).
 */
async function page(phone) {
  if (!phone.d?.sessionId) return "";
  phone.reads = (phone.reads ?? 0) + 1;
  try {
    const res = await fetch(`http://127.0.0.1:${APPIUM_PORT}/session/${phone.d.sessionId}/source`, { signal: AbortSignal.timeout(30000) });
    return res.ok ? String((await res.json()).value ?? "") : "";
  } catch {
    return "";
  }
}

// ---------------------------------------------------------------- smoothness, per phone per chapter

function startSampling(phone) {
  phone.samples = [];
  if (!SAMPLE_MS || !phone.d) return;
  let busy = false;
  phone.timer = setInterval(async () => {
    if (busy || !phone.d) return;
    busy = true;
    try {
      // Counts only: the source itself is dropped here (sampleOf keeps the loading and trouble ids).
      phone.samples.push(sampleOf(await page(phone)));
    } catch {
      /* a sample missed is not a verdict */
    }
    busy = false;
  }, SAMPLE_MS);
}

function stopSampling(phone) {
  if (phone.timer) clearInterval(phone.timer);
  phone.timer = null;
}

/** Run a chapter: gfxinfo reset and sampling on its phones at the start; frames, janks and samples at the end. */
async function chapter(name, roles, fn) {
  const list = roles.map((r) => phones[r]).filter((p) => p.d);
  log(`== ${name}`);
  for (const p of list) {
    try {
      adbOf(p)("shell", "dumpsys", "gfxinfo", APP_ID, "reset");
    } catch {
      /* measured as unknown */
    }
    // What the harness itself asked of the phone in this chapter, beside its frames: page-source reads (the sampler's
    // and the waits'), so a janky chapter can be told from one the harness polled hard.
    p.reads = 0;
    startSampling(p);
  }
  const t0 = Date.now();
  try {
    await fn();
  } catch (err) {
    log(`${name} stopped: ${firstLine(err)}`);
    metrics.notes.push(`${name} stopped outside a row: ${firstLine(err)}`);
  } finally {
    const entry = { chapter: name, seconds: secs(t0), phones: {} };
    for (const p of roles.map((r) => phones[r])) {
      stopSampling(p);
      let gfx = null;
      try {
        gfx = readGfxinfo(adbOf(p)("shell", "dumpsys", "gfxinfo", APP_ID));
      } catch {
        gfx = null;
      }
      entry.phones[p.role] = { gfx, samples: foldSamples(p.samples), reads: p.reads ?? 0, sampleMs: SAMPLE_MS };
    }
    metrics.chapters.push(entry);
  }
}

// ---------------------------------------------------------------- the community's admin (vtc-admin.mjs)

/** A vtc-admin.mjs command: `{ status, body, out }` (its output contract: `-> <status>`, then the answer's JSON). */
function admin(...args) {
  let out;
  try {
    out = execFileSync("node", [ADMIN_CLI, ...C_ADMIN, ...args], { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    out = `${e.stdout ?? ""}${e.stderr ?? ""}`;
  }
  const status = Number(/-> (\d{3})/.exec(out)?.[1] ?? 0);
  let body = null;
  const at = out.indexOf("{", out.indexOf("->"));
  if (at >= 0)
    try {
      body = JSON.parse(out.slice(at));
    } catch {
      body = null;
    }
  return { status, body, out };
}

// ---------------------------------------------------------------- the Tutor's processes (daemon, serve)

const pidsFile = path.join(runDir, "tutor.pids");
const tutorEnv = () => ({ ...pluginEnv(E.TUTOR_HOME), PATH: `${SHIM_DIR}:${E.PATH}` });
/** The stand-in model's log in the Tutor's home: claude's, or codex's (CH7). */
const fakeLog = (model = "claude") => {
  const f = path.join(E.TUTOR_HOME, `classroom-fake-${model}.log`);
  return existsSync(f) ? readFileSync(f, "utf8") : "";
};
/** A log in the Tutor's home (the stand-ins write theirs there), or "" when there is none yet. */
const homeLog = (name) => {
  const f = path.join(E.TUTOR_HOME, name);
  return existsSync(f) ? readFileSync(f, "utf8") : "";
};
/** The channel-path stand-in's log (channelClient.mjs, CH2's and beyond's channel rows). */
const CHANNEL_LOG = "classroom-channel-claude.log";
/** Where the room replies are logged: the room session's stand-in's log with CLASSROOM_ROOM_SESSION=1, else serve's turns'. */
const roomReplyLog = () => (roomSessionOn(E) ? homeLog("classroom-room-session.log") : fakeLog());
const tutor = { daemon: null, serve: null, channel: null, roomSession: null };

function notePid(p) {
  writeFileSync(pidsFile, `${[tutor.daemon?.pid, tutor.serve?.child?.pid, tutor.channel?.mcp?.child?.pid, tutor.roomSession?.pid, p].filter(Boolean).join("\n")}\n`);
}

/** `daemon --provider <claude|codex>`: the private chat's turns, the stand-in model first on PATH. */
async function startDaemon(provider = "claude") {
  const out = path.join(runDir, provider === "claude" ? "tutor-daemon.log" : `tutor-daemon-${provider}.log`);
  const p = spawn(E.TUTOR_BIN, ["daemon", "--provider", provider], { env: tutorEnv(), stdio: ["ignore", "pipe", "pipe"] });
  let text = "";
  p.stdout.on("data", (c) => (text += c));
  p.stderr.on("data", (c) => (text += c));
  p.on("close", () => writeFileSync(out, text));
  p.exitCodeOrNull = () => p.exitCode;
  p.text = () => text;
  tutor.daemon = p;
  notePid();
  await sleep(8000);
  writeFileSync(out, text);
  return { alive: p.exitCode === null, text };
}

async function stopProc(p, graceMs = 10000) {
  if (!p || p.exitCode !== null) return;
  p.kill("SIGTERM");
  for (const until = Date.now() + graceMs; p.exitCode === null && Date.now() < until; ) await sleep(200);
  if (p.exitCode === null) p.kill("SIGKILL");
}

async function stopDaemon() {
  await stopProc(tutor.daemon);
  tutor.daemon = null;
  notePid();
}

/** `serve` alone (no room-session): MCP initialize answered, and it runs the room turns in the background (#128). */
async function startServe() {
  const mcp = startMcpServer({ command: E.TUTOR_BIN, args: ["serve"], env: tutorEnv(), timeoutMs: 60000 });
  // As it goes, each line stamped (tutor-serve.stamped.stderr): a failure mid-run is in it before stopServe writes the
  // whole text (run 1207-2117's capture, D3-LAB 5c).
  const stamped = path.join(runDir, "tutor-serve.stamped.stderr");
  let partial = "";
  mcp.child?.stderr?.on("data", (d) => {
    const lines = (partial + d).split("\n");
    partial = lines.pop();
    if (lines.length) appendFileSync(stamped, lines.map((l) => `${utc()} ${l}\n`).join(""));
  });
  tutor.serve = mcp;
  notePid();
  const init = await mcp.initialize("classroom-gate");
  return init;
}

async function stopServe() {
  if (tutor.serve) {
    writeFileSync(path.join(runDir, "tutor-serve.stderr"), tutor.serve.stderr());
    await tutor.serve.close();
  }
  tutor.serve = null;
  notePid();
}

// ---------------------------------------------------------------- the HCP capture (a site's tool that stopped)

/** The plugin the school sites run (gate/legs/classroom.sh start_site: HCP_SITE_PLUGIN, else TUTOR_BIN). */
const SITE_PLUGIN = E.HCP_SITE_PLUGIN || E.TUTOR_BIN;
/** Each site visit's home: `$LEG_DIR/sites/<port>/visit-*` (classroom.sh's HCP_SITE_HOME, server.mjs's mkdtemp). */
function visitHomes() {
  const base = path.join(runDir, "sites");
  const out = [];
  for (const port of existsSync(base) ? readdirSync(base) : [])
    for (const v of readdirSync(path.join(base, port)).filter((n) => n.startsWith("visit-")))
      out.push({ port, who: `site-${port}-${v}`, home: path.join(base, port, v) });
  return out;
}
/** A visit's own exit record (session.mjs), or null while its tool runs. */
const exitOf = (home) => {
  try {
    return JSON.parse(readFileSync(path.join(home, "hcp-connect.exit.json"), "utf8"));
  } catch {
    return null;
  }
};
/** The environment session.mjs gives a visit's tool (HOME, XDG_CONFIG_HOME, VTI_SECURE_STORE, VTA_AGENT_MEMORY_CONFIG). */
const visitEnv = (home) => ({
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: path.join(home, ".config"),
  VTI_SECURE_STORE: "file",
  VTA_AGENT_MEMORY_CONFIG: path.join(home, ".config", "vta-agent-memory", "config.json"),
});
const captured = new Set();

/**
 * For each visit whose tool stopped before a grant (visitStopped), once: into `$LEG_DIR/hcp-capture-<port>/`
 * - `locks/`: every hcp-owner-*.lock from every visit home and from TUTOR_HOME, with `ls -la` times (`locks/ls.txt`);
 * - `ps.txt`: pid, parent, start and command of every vta-agent-memory process;
 * - `status-<who>.txt`: `hcp status` (local files only, contacts nothing) for each visit and for Tutor, every line that
 *   looks like key material withheld (withoutKeyLines);
 * - `commands.json`: each visit's command and its environment's NAMES (from its exit record), and serve's.
 * Never throws; what could not be read is said in its file.
 */
function captureStoppedVisits() {
  const homes = visitHomes();
  for (const v of homes) {
    const exit = exitOf(v.home);
    if (!visitStopped(exit) || captured.has(v.home)) continue;
    captured.add(v.home);
    const dir = path.join(runDir, `hcp-capture-${v.port}`);
    const keep = (name, text) => {
      try {
        writeFileSync(path.join(dir, name), text);
      } catch {
        /* lost */
      }
    };
    try {
      mkdirSync(path.join(dir, "locks"), { recursive: true });
      const all = [...homes, { who: "tutor", home: E.TUTOR_HOME }];
      const lockList = [];
      for (const h of all) {
        let found = [];
        try {
          found = execFileSync("find", [h.home, "-name", "hcp-owner-*.lock"], { encoding: "utf8" }).split("\n").filter(Boolean);
        } catch {
          /* none */
        }
        for (const f of found) {
          copyFileSync(f, path.join(dir, "locks", `${h.who}--${path.basename(f)}`));
          lockList.push(f);
        }
      }
      keep("locks/ls.txt", lockList.length ? execFileSync("ls", ["-laT", ...lockList], { encoding: "utf8" }) : "no hcp-owner lock in any home\n");
      let ps = "";
      try {
        ps = execFileSync("ps", ["-axo", "pid,ppid,lstart,command"], { encoding: "utf8" })
          .split("\n")
          .filter((l, i) => i === 0 || l.includes("vta-agent-memory"))
          .join("\n");
      } catch (err) {
        ps = `ps failed: ${firstLine(err)}`;
      }
      keep("ps.txt", `${ps}\n`);
      for (const h of all) {
        let text;
        try {
          text = execFileSync(h.who === "tutor" ? E.TUTOR_BIN : SITE_PLUGIN, ["hcp", "status"], { env: h.who === "tutor" ? tutorEnv() : visitEnv(h.home), encoding: "utf8", timeout: 15000, stdio: ["ignore", "pipe", "pipe"] });
        } catch (err) {
          text = `hcp status failed: ${firstLine(err)}\n${err?.stdout ?? ""}${err?.stderr ?? ""}`;
        }
        const clean = withoutKeyLines(text);
        keep(`status-${h.who}.txt`, `${clean.text}${clean.withheld ? `\n[${clean.withheld} line(s) withheld]\n` : ""}`);
      }
      const commands = {
        visits: homes.map((h) => ({ who: h.who, argv: exitOf(h.home)?.argv ?? null, envNames: exitOf(h.home)?.envNames ?? null, running: !exitOf(h.home) })),
        serve: { argv: [E.TUTOR_BIN, "serve"], envNames: Object.keys(tutorEnv()).sort() },
      };
      keep("commands.json", `${JSON.stringify(commands, null, 2)}\n`);
      log(`HCP capture: ${v.who} stopped (exit ${exit.code ?? exit.signal}); kept in ${path.basename(dir)}/ (${lockList.length} lock(s))`);
    } catch (err) {
      log(`HCP capture for ${v.who} incomplete: ${firstLine(err)}`);
    }
  }
}

/**
 * The Tutor session on the CHANNEL path, as the guide starts it (`claude --dangerously-load-development-channels
 * plugin:vta-agent-memory@vta-agent-memory`): `serve` with its channel, each chat event answered by the stand-in host
 * (channelClient.mjs `tutorTurn`; a profile request by fake-claude.mjs `channelProfileTurn`, context_query then reply).
 * `serve` owns the agent's mediator session, so the daemon and the serve-only session are stopped first.
 */
async function startChannel() {
  if (tutor.channel && tutor.channel.exited() === null) return tutor.channel;
  await stopDaemon();
  await stopServe();
  const handle = (event, ctx) => (isChat(event.kind) && chatAction(fencedMessage(event.content)) === "profile" ? channelProfileTurn(ctx) : tutorTurn(event, ctx));
  tutor.channel = await startChannelSession({
    command: E.TUTOR_BIN,
    args: ["serve"],
    env: tutorEnv(),
    say: logger(path.join(E.TUTOR_HOME, CHANNEL_LOG)),
    handle,
  });
  notePid();
  return tutor.channel;
}

async function stopChannel() {
  if (tutor.channel) {
    writeFileSync(path.join(runDir, "tutor-channel.stderr"), tutor.channel.stderr());
    await tutor.channel.stop().catch(() => undefined);
  }
  tutor.channel = null;
  notePid();
}

/**
 * The channel session's turn for `message`, sent on the phone after `from` turns: the first later turn whose message is
 * it (an inbox line the daemon already answered may be shown again first, and is answered and passed over).
 */
async function channelTurnFor(message, from, ms = 180000) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(1000)) {
    const t = tutor.channel?.turns.slice(from).find((x) => fencedMessage(x.content) === message);
    if (t) return t;
    if (tutor.channel?.exited() !== null) return null;
  }
  return null;
}

/**
 * `vta-agent-memory room-session` (CLASSROOM_ROOM_SESSION=1), the guide's terminal B: the room-only session, with
 * the room session's stand-in `claude` first on PATH (bin-room-session/claude: roomSessionClient.mjs for the
 * session, fake-claude.mjs for a headless turn). `serve` still runs beside it: it holds the VTA connection and reads
 * the rooms, and starts no headless turn while a room session runs.
 */
async function startRoomSession() {
  const out = path.join(runDir, "tutor-room-session.log");
  const p = spawn(E.TUTOR_BIN, ["room-session"], { env: { ...tutorEnv(), PATH: `${ROOM_SESSION_BIN}:${SHIM_DIR}:${E.PATH}` }, stdio: ["pipe", "pipe", "pipe"] });
  let text = "";
  p.stdout.on("data", (c) => (text += c));
  p.stderr.on("data", (c) => (text += c));
  p.on("close", () => writeFileSync(out, text));
  p.text = () => text;
  tutor.roomSession = p;
  notePid();
  await sleep(8000);
  writeFileSync(out, text);
  return { alive: p.exitCode === null, text };
}

async function stopRoomSession() {
  await stopProc(tutor.roomSession);
  tutor.roomSession = null;
  notePid();
}

// ---------------------------------------------------------------- flows

/**
 * The identity step's Continue (JoinAsContinue, below the community's directory disclosure: VtiJoin.tsx step "as").
 * join.ask taps it only when it shows within its own short wait; on the Farm's community the step came later (run 5:
 * the request never went, "stuck at JoinAsContinue"). So: while the step shows, Continue is tapped and the owner check
 * answered, at most twice; it resolves to how many taps that took.
 */
async function continueJoin(phone) {
  const d = phone.d;
  let taps = 0;
  for (let i = 0; i < 2; i++) {
    const at = await firstShown(d, ["JoinStanding", "JoinRequestSent", "JoinMemberCheck", "JoinAsContinue", "JoinError"], 90000);
    if (at !== "JoinAsContinue") break;
    await tapTestId(d, "JoinAsContinue", 15000);
    taps++;
    await phone.hcp.ownerCheck(async () => !(await existsTestId(d, "JoinAsContinue", 300)), 90000, false);
  }
  if (taps) log(`${phone.role}: Continue on the join's identity step tapped ${taps} time(s)`);
  return taps;
}

/** The student's kept membership of C (STUDENT_MEMBER_FILE), or null when there is none for this community. */
function keptMember() {
  try {
    const j = JSON.parse(readFileSync(E.STUDENT_MEMBER_FILE, "utf8"));
    return j.communityDid === E.C_DID && typeof j.memberDid === "string" ? j.memberDid : null;
  } catch {
    return null;
  }
}

/** Ask to join C on `phone`; C's admin approves it. Resolves to `{ memberDid, member }` or throws. */
async function joinC(phone) {
  const d = phone.d;
  const before = new Set((admin("join-list").body?.items ?? []).map((r) => r.id));
  await join.openCommunity(d, { did: E.C_DID, name: E.C_NAME, via: "intent", udid: phone.serial });
  // The student keeps its install, and so its membership, between runs (the leg removes only the teacher's): when the
  // phone shows it is a member and the record names this community, that membership is this run's.
  const kept = phone.role === "student" ? keptMember() : null;
  if (kept && (await existsTestId(d, "JoinMemberCheck", 15000))) {
    console.log(`KEPT_MEMBER ${kept}`);
    const member = await readMemberState(d);
    if (member.done) await tapTestId(d, "JoinDone", 10000).catch(() => undefined);
    return { memberDid: kept, member, shownAfterS: 0, checkAgain: 0, kept: true };
  }
  await join.ask(d, { owner: ownerOf(phone), tag: `${phone.role} joins C` });
  await continueJoin(phone);
  await join.awaitSent(d, { timeoutMs: 240000 });
  let req;
  for (const until = Date.now() + 90000; Date.now() < until && !req; await sleep(3000)) req = (admin("join-list").body?.items ?? []).find((r) => !before.has(r.id));
  if (!req) throw new Error("C lists no new join request");
  const decided = admin("join-decide", req.id, "approved");
  // Only the teacher's is removed at the leg's end; the student's is kept for the next run (keptMember).
  console.log(`${phone.role === "student" ? "KEPT_MEMBER" : "JOIN_MEMBER"} ${req.applicantDid}`);
  if (phone.role === "student" && E.STUDENT_MEMBER_FILE && decided.status === 200)
    writeFileSync(E.STUDENT_MEMBER_FILE, `${JSON.stringify({ communityDid: E.C_DID, memberDid: req.applicantDid, at: new Date().toISOString() })}\n`);
  if (decided.status !== 200) throw new Error(`C's admin could not approve the request: ${decided.status}`);
  // After the approve, the phone may still show "Request sent" with "Check again" (run 8: the student stayed there for
  // 3 min while only the community was re-opened). A person taps "Check again"; so does this, and the time from the
  // approve until the phone shows the membership is recorded.
  const approvedAt = Date.now();
  let member = { check: false };
  let checkAgain = 0;
  for (const until = approvedAt + 180000; Date.now() < until && !member.check; await sleep(10000)) {
    if (await existsTestId(d, "JoinCheckAgain", 1000)) {
      await tapTestId(d, "JoinCheckAgain", 5000).catch(() => undefined);
      checkAgain++;
      await sleep(5000);
    } else {
      await join.openCommunity(d, { did: E.C_DID, name: E.C_NAME, via: "intent", udid: phone.serial }).catch(() => undefined);
    }
    member = await readMemberState(d);
  }
  const shownAfterS = member.check ? Math.round((Date.now() - approvedAt) / 100) / 10 : null;
  log(`${phone.role}: membership shown ${shownAfterS === null ? "never (180 s)" : `${shownAfterS} s`} after the approve · Check again tapped ${checkAgain} time(s)`);
  if (member.done) await tapTestId(d, "JoinDone", 10000).catch(() => undefined);
  return { memberDid: req.applicantDid, member, shownAfterS, checkAgain };
}

/**
 * The pairing, as run-agent-connect-pair.mjs does it, in its own process (its own Appium on PAIR_APPIUM_PORT). With
 * `force`, `pair --force` (PAIR_FORCE=1), into the same home (pair-force-ok).
 */
function runPair({ force = false } = {}) {
  return new Promise((resolve) => {
    const tag = force ? "pair-force" : "pair";
    const out = path.join(runDir, `${tag}.out`);
    const env = {
      ...E,
      VTA_DID: E.STUDENT_DID,
      PAIR_BIN: E.TUTOR_BIN,
      PAIR_HOME: E.TUTOR_HOME,
      ANDROID_UDID: phones.student.serial,
      ANDROID_AVD: E.STUDENT_AVD || "",
      AGENT_NAME: TUTOR_NAME,
      APPIUM_PORT: E.PAIR_APPIUM_PORT || "4774",
      ANDROID_SYSTEM_PORT: E.PAIR_SYSTEM_PORT || "8286",
      E2E_KEEP_STATE: "1",
      E2E_RUN_DIR: path.join(runDir, tag),
      ...(force ? { PAIR_FORCE: "1" } : {}),
      // The leg's build, never lib/config.js's default debug path (run 6: "app-debug.apk does not exist"); the pairing
      // driver attaches to the installed, linked app (E2E_KEEP_STATE=1) and installs nothing.
      ANDROID_APK: E.ANDROID_APK || "",
      ...(PROMPT_MODE === "pin" ? { DEVICE_PIN, USE_PIN_AT: USE_PIN_AT.join(",") } : {}),
      ...(E.GRANTER_DID ? { GRANTER_DID: E.GRANTER_DID } : {}),
    };
    mkdirSync(env.E2E_RUN_DIR, { recursive: true });
    const p = spawn("node", [path.join(here, "run-agent-connect-pair.mjs")], { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
    let text = "";
    p.stdout.on("data", (c) => (text += c));
    p.stderr.on("data", (c) => (text += c));
    const timer = setTimeout(() => {
      try {
        process.kill(-p.pid, "SIGKILL");
      } catch {
        /* gone */
      }
    }, 900000);
    p.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(out, text);
      const line = text.split("\n").filter((l) => l.startsWith("LAB-PAIR ")).pop();
      let result = null;
      try {
        result = line ? JSON.parse(line.slice("LAB-PAIR ".length)) : null;
      } catch {
        result = null;
      }
      resolve({ code, result, text });
    });
  });
}

/**
 * A plain `vta-agent-memory pair` into the Tutor's home, as typed at a terminal after a reset (the guide's step p1):
 * with a finished pairing there it must stop before any link. Its confirm prompt is answered as a person would; it is
 * stopped after `ms` if it is still running (a link printed and waiting). Resolves to `{ code, text, timedOut }`.
 */
function runPlainPair(ms = 60000) {
  return new Promise((resolve) => {
    const p = spawn(E.TUTOR_BIN, ["pair", "--vta-did", E.STUDENT_DID, ...(E.GRANTER_DID ? granterArgs(E.GRANTER_DID) : [])], { env: tutorEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let text = "";
    let answered = false;
    const take = (c) => {
      text += c;
      if (!answered && /Type your VTA's DID again to confirm/.test(text)) {
        answered = true;
        p.stdin.write(`${E.STUDENT_DID}\n`);
      }
    };
    p.stdout.on("data", take);
    p.stderr.on("data", take);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      p.kill("SIGTERM");
    }, ms);
    p.on("close", (code) => {
      clearTimeout(timer);
      writeFileSync(path.join(runDir, "pair-plain.out"), text);
      resolve({ code, text, timedOut });
    });
  });
}

/**
 * AI agents' rows for Tutor (the student phone keeps earlier runs' Tutors, revoked, under the same name): the XPath of
 * every Tutor row, and of the one whose status chip says Connected.
 */
// A row's open button (labelled "<name>, AI agent, …") holds its status chip; AgentRow itself is an empty marker beside it,
// and Extend and Revoke follow it as siblings (run 12: the row-holds-open form found nothing). The newest row is first.
const TUTOR_ROW = `//*[@resource-id="${P}AgentRowOpen" and starts-with(@content-desc, ${JSON.stringify(`${TUTOR_NAME}, AI agent`)})]`;
const TUTOR_CONNECTED = `${TUTOR_ROW}[.//*[@resource-id="${P}AgentStatusChip" and starts-with(@content-desc, "Connected")]]`;

/** AI agents: whether a Tutor row is listed, and the status chips of every Tutor row. */
/**
 * Each run leaves a revoked Tutor row, and the list is not newest first, so this run's connected one can sit below the
 * fold (run 15: three revoked rows read, the connected one never on screen). Its status chip is scrolled into view.
 */
async function scrollToConnectedTutor(d) {
  const chip = `new UiSelector().resourceId(${JSON.stringify(`${P}AgentStatusChip`)}).descriptionStartsWith("Connected")`;
  if (!(await d.$(TUTOR_CONNECTED).isExisting()))
    await d.$(`android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(${chip})`).catch(() => undefined);
}

async function tutorRow(phone) {
  const d = phone.d;
  await tapTestId(d, "MyAgent", 30000);
  await waitForTestId(d, "AgentList", 60000);
  for (const until = Date.now() + 20000; Date.now() < until && !(await d.$(TUTOR_CONNECTED).isExisting()); await sleep(2000)) await scrollToConnectedTutor(d);
  const statuses = [];
  for (const chip of await d.$$(`${TUTOR_ROW}//*[@resource-id="${P}AgentStatusChip"]`)) statuses.push(((await chip.getAttribute("content-desc").catch(() => "")) ?? "").trim());
  return { listed: statuses.length > 0, connected: statuses.some((x) => /^Connected/.test(x)), status: statuses.join(" | ") };
}

/**
 * The student keeps its install, so each run's Tutor stayed connected beside the next (run 13: three, and the chat went
 * to run 12's, whose daemon was gone; the list is not newest first). Before CH1 pairs this run's, every connected Tutor
 * row is revoked, so the one the chapters open is this run's. Never throws: what is left is logged.
 */
async function revokeEarlierTutors(phone) {
  const d = phone.d;
  let revoked = 0;
  try {
    await tapTestId(d, "MyAgent", 30000);
    await waitForTestId(d, "AgentList", 60000);
    // Revoke shows only on a row still connected. It can sit below the fold (run 14: one left), so it is scrolled into view.
    const revokeSel = `new UiSelector().resourceId(${JSON.stringify(`${P}AgentRowRevoke`)}).description(${JSON.stringify(`Revoke, ${TUTOR_NAME}`)})`;
    for (let i = 0; i < 8; i++) {
      let revoke = await d.$(`android=${revokeSel}`);
      if (!(await revoke.isExisting())) {
        await d.$(`android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(${revokeSel})`).catch(() => undefined);
        revoke = await d.$(`android=${revokeSel}`);
      }
      if (!(await revoke.isExisting())) break;
      await revoke.click();
      await tapTestId(d, "RevokeAgentConfirm", 15000);
      await phone.hcp.ownerCheck(async () => !(await existsTestId(d, "RevokeAgentSheet", 300)), 60000, false);
      revoked++;
      await sleep(3000);
    }
    const left = (await d.$$(TUTOR_CONNECTED)).length;
    log(`AI agents: revoked ${revoked} ${TUTOR_NAME} row(s) left from earlier runs${left ? `; ${left} still connected` : ""}`);
  } catch (e) {
    log(`AI agents: earlier ${TUTOR_NAME} rows not all revoked (${revoked} done): ${String(e?.message ?? e).split("\n")[0]}`);
  }
}

/**
 * A read, not a row: the DID this phone writes as ("Writing as" → RoomIdentityDid) and the DID its own post's author
 * shows (RoomPostAuthor → RoomIdentityDid; drawn only when the post is not taken as "mine"). Logged as OWN_POST_IDS with
 * each DID's method and last 24 characters, and how they compare: equal, the same SCID in two forms, or different.
 * The teacher's own post showed "Member …" on her phone (runs 6 and 14); this says which case it is. Resolves to
 * `{ actingAs, author, cmp }` for teacher-post-is-hers (`author` null: no author label, the post taken as hers).
 */
async function ownPostIdentities(phone) {
  const d = phone.d;
  const readSheet = async () => {
    await waitForTestId(d, "RoomIdentityDid", 15000);
    const did = ((await said(d, "RoomIdentityDid")) ?? "").trim();
    await tapTestId(d, "RoomIdentityClose", 10000).catch(() => d.back());
    return did;
  };
  await tapTestId(d, "RoomComposerPostingAsButton", 15000);
  const actingAs = await readSheet();
  let author = null;
  if (await existsTestId(d, "RoomPostAuthor", 5000)) {
    await tapTestId(d, "RoomPostAuthor", 10000);
    author = await readSheet();
  }
  const scid = (x) => /^did:webvh:([^:]+):/.exec(x ?? "")?.[1] ?? /^did:scid:vh:1:([^?:]+)/.exec(x ?? "")?.[1] ?? null;
  const cmp = author === null ? "no author label (taken as mine)" : author === actingAs ? "equal" : scid(author) && scid(author) === scid(actingAs) ? "same SCID, two forms" : "different";
  const short = (x) => (x ? `${x.split(":").slice(0, 2).join(":")}…${x.slice(-24)}` : "none");
  console.log(`OWN_POST_IDS ${phone.role} actingAs=${short(actingAs)} author=${short(author)} · ${cmp}`);
  log(`${phone.role}: own post identities: ${cmp}`);
  return { actingAs, author, cmp };
}

/**
 * The phone's own "rooms: … record members <how>: lists …" lines (agentRoomsService recordFeaturesIn), read from logcat
 * after Tutor is added: they say whether the room profile was read, cached or absent when the offer took its list
 * (the teacher saw Tutor as "Member …" while the offer carried recordMembers []). Logged as RECORD_MEMBERS lines.
 */
async function recordMembersLines(phone) {
  try {
    const out = adbOf(phone)("logcat", "-d", "-e", "record members");
    const lines = out.split("\n").filter((l) => /record members/.test(l)).slice(-6);
    for (const l of lines) console.log(`RECORD_MEMBERS ${phone.role} ${l.slice(l.indexOf("rooms:")).slice(0, 200)}`);
    if (!lines.length) console.log(`RECORD_MEMBERS ${phone.role} no line in logcat`);
  } catch (e) {
    console.log(`RECORD_MEMBERS ${phone.role} logcat not read: ${firstLine(e)}`);
  }
}

/** Tutor's private chat: AI agents → its row → Message. */
async function openTutorChat(phone) {
  const d = phone.d;
  if (await existsTestId(d, "AgentChat", 1000)) return;
  await tapTestId(d, "MyAgent", 30000);
  await waitForTestId(d, "AgentList", 60000);
  await scrollToConnectedTutor(d);
  const rowEl = await d.$(TUTOR_CONNECTED);
  if (!(await rowEl.isExisting())) throw new Error(`no connected "${TUTOR_NAME}" row in AI agents`);
  await rowEl.click();
  await tapTestId(d, "AgentDetailsMessage", 30000);
  await waitForTestId(d, "AgentChat", 30000);
}

/** Type in the chat and press gifted-chat's Send (no Keyring testID: GC_SEND_TOUCHABLE, as run-pair-ios.mjs finds it). */
async function chatSend(phone, text) {
  const d = phone.d;
  await typeExact(byTestId(d, "AgentChatInput"), text);
  const send = await d.$(`//*[@resource-id="GC_SEND_TOUCHABLE" or @content-desc="GC_SEND_TOUCHABLE" or @content-desc="send"]`);
  await send.waitForExist({ timeout: 10000 });
  await send.click();
}

/** Wait for a chat message starting with `start`; resolves to its label, or null. */
async function chatMessage(phone, start, ms) {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(2000)) {
    const hit = chatMessagesIn(await page(phone)).find((m) => m.startsWith(start));
    if (hit) return hit;
  }
  return null;
}

/** Your profile: AI agents → Your profile. */
async function openYourProfile(phone) {
  const d = phone.d;
  if (await existsTestId(d, "YourProfile", 1000)) return;
  await tapTestId(d, "MyAgent", 30000);
  await tapTestId(d, "AiAgentsYourProfile", 60000);
  await waitForTestId(d, "YourProfile", 30000);
}

/**
 * The student keeps its install between runs, so each run's notes stayed on Your profile (run 9: four copies of the
 * direct note), and the readers' rows went below the fold. Before CH2 adds this run's: "Delete all notes", confirmed,
 * with the owner check if one is asked. Never throws: a note left over is logged, and the rows still read this run's.
 */
async function cleanProfileNotes(phone) {
  const d = phone.d;
  try {
    await openYourProfile(phone);
    await sleep(3000);
    if (!(await existsTestId(d, "YourProfileDeleteAll", 5000))) return log("Your profile: no notes left from earlier runs");
    const before = (await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(`${P}YourProfileNote`)})`)).length;
    await tapTestId(d, "YourProfileDeleteAll", 15000);
    await tapTestId(d, "ProfileNoteDeleteConfirm", 15000);
    await phone.hcp.ownerCheck(async () => !(await existsTestId(d, "YourProfileDeleteAll", 300)), 90000, false);
    const left = await existsTestId(d, "YourProfileDeleteAll", 3000);
    log(`Your profile: deleted the notes left from earlier runs (${before} shown)${left ? "; some are still listed" : ""}`);
  } catch (e) {
    log(`Your profile: the earlier runs' notes were not deleted: ${String(e?.message ?? e).split("\n")[0]}`);
  }
}

/** Your profile → Add a note: `text`, saved with the owner check if one is asked. Resolves to `{ label, outcome }`. */
async function addNoteByHand(phone, text) {
  const d = phone.d;
  await openYourProfile(phone);
  await tapTestId(d, "YourProfileAddNote", 15000);
  await typeExact(byTestId(d, "HcpNewMemoryField"), text);
  await tapTestId(d, "HcpNewMemorySave", 15000);
  const gone = async () => !(await existsTestId(d, "HcpNewMemoryField", 300));
  await phone.hcp.ownerCheck(async () => (await existsTestId(d, "HcpNewMemoryOutcome", 300)) || gone(), 90000, false);
  const outcome = (await gone()) ? null : await said(d, "HcpNewMemoryOutcome");
  if (outcome) await d.back().catch(() => undefined);
  await openYourProfile(phone);
  return { label: await profileHas(phone, text), outcome };
}

/** Whether Your profile lists a note holding `text` (each note's Delete is labelled "<Delete>, <note text>"). */
async function profileHas(phone, text, ms = 60000) {
  const d = phone.d;
  for (const until = Date.now() + ms; Date.now() < until; await sleep(3000)) {
    for (const el of await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(`${P}YourProfileNoteDelete`)})`)) {
      const label = ((await el.getAttribute("content-desc").catch(() => "")) ?? "").trim();
      if (label.includes(text)) return label;
    }
    // Read again when the screen regains focus: out and back.
    await d.back().catch(() => undefined);
    await openYourProfile(phone).catch(() => undefined);
  }
  return null;
}

/**
 * Every note's Delete label on Your profile ("<Delete>, <note text>"), opened if it is not. Read once the list is
 * drawn (profileNotesDrawn: no YourProfileNotesLoading and at least `expected` labels), for up to 20 s: run 1207-2117
 * read 2 s after opening and found none while the list was still coming. After 20 s, what is there is returned.
 */
async function profileLabels(phone, expected = 0) {
  const d = phone.d;
  await openYourProfile(phone);
  const end = Date.now() + 20000;
  let out = [];
  for (;;) {
    await sleep(1500);
    out = [];
    for (const el of await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(`${P}YourProfileNoteDelete`)})`)) out.push(((await el.getAttribute("content-desc").catch(() => "")) ?? "").trim());
    const loading = (await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(`${P}YourProfileNotesLoading`)})`)).length > 0;
    if (profileNotesDrawn(out, loading, expected) || Date.now() > end) return out;
  }
}

/**
 * One message about the person in Tutor's chat (the guide's step c2), and what came back: the reply starting with
 * `answer` (a new one: `before` replies with those words were already on the page) and the card with `suggestion`.
 * `{ reply, seconds, suggestion, suggestionText, error }`.
 */
async function aboutMe(phone, message, answer, suggestion) {
  try {
    await openTutorChat(phone);
    const t0 = Date.now();
    await chatSend(phone, message);
    const chat = { reply: await chatMessage(phone, answer, 180000), seconds: secs(t0) };
    let card = suggestionCardOf("", suggestion);
    for (const until = Date.now() + 60000; Date.now() < until && !card.shown; await sleep(2000)) card = suggestionCardOf(await page(phone), suggestion);
    chat.suggestion = card.shown;
    // The card's own words where it holds the suggestion; else whatever suggestion text is drawn, as evidence.
    chat.suggestionText = card.shown ? card.text : await said(phone.d, "AgentChatSuggestionText");
    return chat;
  } catch (err) {
    return { error: firstLine(err) };
  }
}

/**
 * Tap `id` (AgentChatSuggestionAdd, AgentChatSuggestionDontAdd) on the card holding `text` that still offers it: the
 * button drawn within that card's bounds, so an earlier card's is never tapped. Resolves to whether one was tapped.
 */
async function tapOnCard(phone, text, id) {
  const d = phone.d;
  const cards = suggestionCardsOf(await page(phone), text).filter((c) => c.addable);
  const card = cards[0];
  if (!card) return false;
  for (const el of await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(P + id)})`)) {
    const at = await el.getLocation().catch(() => null);
    if (card.top === null || (at && at.y >= card.top && at.y <= card.bottom)) {
      await el.click();
      return true;
    }
  }
  return false;
}

/** Add on the card holding `text`, and its outcome ("Added. …") read from that card. `{ ok, detail }`. */
async function addSuggestion(phone, text) {
  if (!(await tapOnCard(phone, text, "AgentChatSuggestionAdd"))) {
    const card = suggestionCardOf(await page(phone), text);
    return { ok: false, detail: card.shown ? `the card offers no Add${card.outcome ? ` ("${card.outcome}")` : ""}` : "no card with this note on the chat" };
  }
  let outcome = null;
  for (const until = Date.now() + 60000; Date.now() < until && !/^Added\b/.test(outcome ?? ""); await sleep(1000)) outcome = suggestionCardOf(await page(phone), text).outcome;
  return { ok: /^Added\b/.test(outcome ?? ""), detail: `outcome "${outcome ?? "none"}"` };
}

/** The phone's version line on Settings (testID Version), or `{ label: null, error }`. Back to the home tabs after. */
async function readVersion(phone) {
  const d = phone.d;
  try {
    await tapTestId(d, "Settings", 15000);
    await scrollToTestId(d, "Version");
    return { role: phone.role, label: await said(d, "Version", 5000) };
  } catch (err) {
    return { role: phone.role, label: null, error: firstLine(err) };
  } finally {
    await tapTestId(d, "Contacts", 15000).catch(() => undefined);
  }
}

// ---------------------------------------------------------------- MC: the Management Client card (PR #1749)

/**
 * Your profile scrolled to its end, where the card is drawn (YourProfileView's footer, ManagementClientCard): the card
 * scrolled into view, then its last line (Add a phone, Try again, the name-this-phone button or its line).
 */
async function toMcCard(d) {
  const scroll = (sel) => d.$(`android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(${sel})`).catch(() => undefined);
  await scroll(`new UiSelector().resourceId(${JSON.stringify(`${P}MgmtClientCard`)})`);
  await scroll(`new UiSelector().resourceIdMatches(${JSON.stringify(".*:id/MgmtClient(Add|TryAgain|NamePhone|Line)")})`);
}

/** The card on the phone's Your profile (opened if it is not), read until it is drawn or `ms` pass. */
async function readMcCard(phone, ms = 45000) {
  await openYourProfile(phone);
  let card = mcCardOf("");
  for (const until = Date.now() + ms; Date.now() < until; await sleep(1500)) {
    await toMcCard(phone.d);
    card = mcCardOf(await page(phone));
    if (card.shown) break;
  }
  log(`${phone.role}: Management Client card ${card.shown ? `${card.state} · "${card.words.join(" | ").slice(0, 160)}"` : "not drawn"}`);
  return card;
}

/** Out of Your profile and back in: the screen mounts again and asks the VTA again (useManagementClient). */
async function reopenMcCard(phone, ms) {
  if (await existsTestId(phone.d, "YourProfile", 1000)) await phone.d.back().catch(() => undefined);
  await sleep(1000);
  return readMcCard(phone, ms);
}

/** Read the card until `test(card)` or `ms` pass; the last read. */
async function waitMcCard(phone, test, ms) {
  let card = mcCardOf("");
  for (const until = Date.now() + ms; Date.now() < until; await sleep(1500)) {
    await toMcCard(phone.d);
    card = mcCardOf(await page(phone));
    if (test(card)) break;
  }
  return card;
}

/** One of the card's buttons scrolled into view, to be tapped (tapTestId, so check-testids reads its id). */
async function mcInView(d, id) {
  const sel = `new UiSelector().resourceId(${JSON.stringify(P + id)})`;
  await d.$(`android=new UiScrollable(new UiSelector().scrollable(true)).scrollIntoView(${sel})`).catch(() => undefined);
}

/** CH3's hcp-management-client detail: what the MC chapter did, said, never judged there. */
function mcNote() {
  if (!mcOn(E)) return "MC chapter off (CLASSROOM_MC_CARD is not 1)";
  const set = ctx.mc.set;
  const outcome = rows.outcome("mc-set-main") ?? "not run";
  if (set?.tapped && outcome === "PASS") return `the MC chapter set it: this phone made main on the card (${set.seconds} s)`;
  if (set && !set.tapped && outcome === "PASS") return "the MC chapter found this phone main already (no tap)";
  return `the MC chapter did not set it (mc-set-main ${outcome}${set?.state ? `, card ${set.state}` : ""})`;
}

/** A row's verdict with the MC chapter's note after its detail. */
function withMcNote(fn) {
  const r = fn();
  return { ...r, detail: `${r.detail} · ${mcNote()}` };
}

/** The MC chapter's rows (CLASSROOM_MC_CARD=1), on the student phone, then the teacher's control. */
async function mcChapter() {
  const phone = phones.student;
  const d = phone.d;
  rows.setDriver(d);
  await row("mc-card-shown", async () => {
    const t0 = Date.now();
    ctx.mc.first = await readMcCard(phone);
    metrics.steps.push({ name: "mc-card-open", seconds: secs(t0) });
    return mcShownVerdict(ctx.mc.first);
  });
  await row("mc-none-before", async () => {
    // A re-read once the card has drawn: out and back in, with no tap between.
    ctx.mc.again = await reopenMcCard(phone);
    return mcNoneBeforeVerdict(ctx.mc.first, ctx.mc.again);
  });
  await row("mc-set-main", async () => {
    let before = ctx.mc.again?.shown ? ctx.mc.again : await readMcCard(phone);
    if (before.state === "getFailed") {
      // The VTA did not answer the get: Try again once (a read, never a set), then judge what it shows.
      await mcInView(d, "MgmtClientTryAgain");
      await tapTestId(d, "MgmtClientTryAgain", 15000);
      before = await waitMcCard(phone, (c) => c.shown && c.state !== "getFailed", 30000);
    }
    const tap = mcSetTap(before);
    ctx.mc.set = { tapped: false, state: before.state, seconds: null };
    if (before.state === "config" || before.state === "main" || !tap) return mcSetVerdict(before, null, { tap });
    await mcInView(d, tap);
    const t0 = Date.now();
    await tapTestId(d, tap, 15000);
    // When the card first shows this phone main, from the tap: read in the owner check's wait as well, so the seconds
    // are the VTA's answer, not the wait's.
    let mainAt = null;
    const seen = (c) => {
      if (c.state === "main" && mainAt === null) mainAt = Date.now();
      return c.state === "main" || c.state === "config";
    };
    // The owner check, if this build asks one for the set (#1749 at 4fd736bcc asks none): answered when it shows.
    const touches = await phone.hcp.ownerCheck(async () => seen(mcCardOf(await page(phone))) || Date.now() - t0 > 8000, 60000, false);
    let after = await waitMcCard(phone, seen, 90000);
    if (after.state !== "main") {
      after = await reopenMcCard(phone, 20000);
      seen(after);
    }
    const seconds = after.state === "main" && mainAt !== null ? secs(t0, mainAt) : null;
    ctx.mc.set = { tapped: true, state: after.state, seconds, touches };
    metrics.steps.push({ name: "mc-set-tap-to-main", seconds });
    return mcSetVerdict(before, after, { tap, seconds, touches });
  });
  await row("mc-get-after", async () => {
    const t0 = Date.now();
    ctx.mc.after = await reopenMcCard(phone);
    metrics.steps.push({ name: "mc-reread", seconds: secs(t0) });
    return mcGetAfterVerdict(ctx.mc.after);
  });
  await row("mc-did-is-acl", async () => {
    const card = ctx.mc.after ?? (await readMcCard(phone));
    let linked = null;
    try {
      if (E.CLASSROOM_PHONE_STATE) linked = JSON.parse(readFileSync(E.CLASSROOM_PHONE_STATE, "utf8")).linkedAt ?? null;
    } catch {
      linked = null;
    }
    const v = mcDidVerdict(card, E.PHONE_ADMIN_DID);
    // The app shows no link stage on Your profile; the leg's own record says when this link was made.
    return { ...v, detail: `${v.detail} · link stage: not shown by the app; linked ${linked ?? "(no student-phone.json)"}` };
  });
  await row("mc-source-phone", async () => mcSourceVerdict(ctx.mc.after ?? (await readMcCard(phone))));
  await row("mc-remove-dialog", async () => {
    // Display only: this phone's own Remove opened, read, and Cancel. Never Remove, never "It's lost or stolen": a
    // removal that waits would sit on the lab runner for a day.
    const card = await readMcCard(phone);
    if (!card.myDid) return { ok: false, detail: `this phone is not on the card's list (state ${card.state})` };
    await mcInView(d, `MgmtClientRemove-${card.myDid}`);
    await tapTestId(d, `MgmtClientRemove-${card.myDid}`, 15000);
    let panel = { shown: false, words: [], options: [] };
    let closed = false;
    try {
      await waitForTestId(d, "MgmtClientRemovePanel", 15000);
      await toMcCard(d);
      panel = mcRemovePanelOf(await page(phone));
      await mcInView(d, "MgmtClientRemoveCancel");
      await tapTestId(d, "MgmtClientRemoveCancel", 15000);
      closed = !(await existsTestId(d, "MgmtClientRemovePanel", 2000));
    } finally {
      // Leaving the screen drops the panel (it is the card's own state), with nothing sent.
      if (!closed) await phone.d.back().catch(() => undefined);
    }
    const after = closed ? await waitMcCard(phone, (c) => c.shown, 15000) : await readMcCard(phone);
    return mcRemoveDialogVerdict(panel, closed, after);
  });
  await phone.d.back().catch(() => undefined);
  await row("mc-teacher-control", async () => {
    const t = phones.teacher;
    rows.setDriver(t.d);
    // Your profile is offered only where the VTA serves HCP: its row is looked for, never waited on long.
    await tapTestId(t.d, "MyAgent", 30000);
    const reached = (await firstShown(t.d, ["AiAgentsYourProfile"], 30000)) !== null;
    const card = reached ? await readMcCard(t, 30000) : mcCardOf("");
    if (reached) await t.d.back().catch(() => undefined);
    rows.setDriver(d);
    return mcTeacherVerdict(card, reached);
  });
  rows.setDriver(d);
}

/**
 * One school's visit, as the person does it: Connect on the site (its one-scan code), the code pasted on the phone,
 * "Let “<school>” send you a request?" answered Yes, the school's name kept, the number typed, the Approve screen read,
 * Approve with the fingerprint; then the site's own state until it reads. Every step's evidence is kept for the rows.
 *
 * `via`: where the code is pasted. "home" is the home scanner (the QR tab). "agents" is AI agents' own scanner
 * ("Connect an agent", ux-scanner-routes-ask, #1760). Where that scanner does not open the ask (an older build's
 * "This isn't a code for connecting an agent"), what it showed is kept, and the visit goes on from the home scanner,
 * so the school's rows still run.
 */
async function visitSchool(school, { via = "home" } = {}) {
  const phone = phones.student;
  const d = phone.d;
  const v = { school: school.name, via };
  await startOneScan(school.url);
  const asking = await waitSite(school.url, isAsking, 120000);
  v.asking = asking;
  if (!isAsking(asking.state)) return v;
  if (via === "agents") {
    v.scan = await scanFromAgents(phone, asking.state.link);
    if (v.scan.at !== "VtaAsk" && v.scan.at !== "VtaAskResult") {
      await cleanStart(phone).catch(() => undefined);
      v.scan.fellBack = true;
      await pasteLinkFromHome(d, asking.state.link);
    }
  } else await pasteLinkFromHome(d, asking.state.link);
  v.askShown = await firstShown(d, ["VtaAsk", "VtaAskResult"], 60000);
  if (v.scan?.fellBack) v.scan.homeAt = v.askShown;
  v.askTitle = await said(d, "VtaAskTitle");
  v.onlyAddress = await said(d, "VtaAskOnlyAddress");
  await shot(d, `classroom-${school.key}-ask`);
  if (v.askShown !== "VtaAsk") return v;
  await tapTestId(d, "VtaAskYes", 30000);
  v.yesTapped = true;
  // The code named the school: its name is offered as the agent's ("Connect “<school>”"), kept with Continue.
  // #1760 drops that step: the number comes next (ux-no-name-step). An older build's step is still answered here.
  v.nameStep = await firstShown(d, ["HcpConnectLabel", "HcpConnectName", "ConnectNumber", "VtaAskResult", "ConnectFailure"], 90000);
  v.labelTitle = v.nameStep === "HcpConnectLabel" ? await said(d, "HcpConnectLabelTitle") : null;
  if (v.nameStep === "HcpConnectLabel") await tapTestId(d, "HcpConnectLabelContinue", 30000);
  else if (v.nameStep === "HcpConnectName") {
    await typeExact(byTestId(d, "HcpConnectNameField"), school.name);
    await tapTestId(d, "HcpConnectNameContinue", 30000);
  } else if (v.nameStep === "VtaAskResult") v.askResult = await said(d, "VtaAskResult");
  v.waiting = await waitSite(school.url, (s) => isWaiting(s) || isUnavailable(s), 180000);
  v.unavailable = isUnavailable(v.waiting.state);
  if (!isWaiting(v.waiting.state)) {
    // While the other school's visit is still open: its locks and process are part of the evidence.
    captureStoppedVisits();
    v.phoneEnd = (await said(d, "ConnectFailure")) ?? (await said(d, "HcpConnectEnd"));
    return v;
  }
  v.number = await phone.hcp.typeNumber(v.waiting.state.matchNumber);
  v.typed = v.waiting.state.matchNumber;
  // The Approve screen, read from one page source and Approved at once: the code expires (about 5 min in run 5),
  // so nothing slow comes between the number and the tap. Its lines are accessible Views: read by approveScreenOf.
  v.approveAt = await firstShown(d, ["HcpApprove", "HcpConnectEnd", "ConnectFailure"], 90000);
  const screen = approveScreenOf(v.approveAt === "HcpApprove" ? await page(phone) : "");
  v.approve = { shown: screen.shown, text: screen.title };
  v.wants = screen.wants;
  v.reads = screen.reads;
  v.until = screen.until;
  v.unchecked = screen.unchecked;
  if (!v.approve.shown) {
    v.phoneEnd = (await said(d, "ConnectFailure")) ?? (await said(d, "HcpConnectEnd"));
    return v;
  }
  v.approveAt = Date.now();
  v.approved = await phone.hcp.approve();
  await shot(d, `classroom-${school.key}-approved`);
  // The Done screen, read from one source before waitConnected leaves it with Back (it then finds it at once): #1760
  // draws the unchecked line there too (ux-approve-claim-line).
  v.doneAt = await firstShown(d, ["ConnectConnected", "HcpConnectEnd", "ConnectFailure"], 240000);
  v.done = doneScreenOf(v.doneAt === "ConnectConnected" ? await page(phone) : "");
  v.connected = await phone.hcp.waitConnected();
  v.siteApproved = await waitSite(school.url, isApproved, 240000);
  // Approve tapped → the site says approved (waitSite polls once a second).
  v.siteApprovedSeconds = isApproved(v.siteApproved.state) ? secs(v.approveAt) : null;
  v.read = await waitSite(school.url, (s) => hasRead(s) || s.phase === "ended", 240000);
  return v;
}

/**
 * A school's code pasted in AI agents' own scanner (pasteLinkFromAgents): `{ at, words, error }`, the screen it reached
 * (VtaAsk or its result, the base connect's form or failure) and, where that is not VtaAsk, the words drawn there.
 * Never throws: a paste that could not be made is its `error`.
 */
async function scanFromAgents(phone, link) {
  const d = phone.d;
  const scan = { at: null, words: [], error: null };
  try {
    await pasteLinkFromAgents(d, link);
    scan.at = await firstShown(d, ["VtaAsk", "VtaAskResult", "ConnectFailure", "ConnectAgentForm"], 60000);
    if (scan.at && scan.at !== "VtaAsk") scan.words = wordsUnder(await page(phone), scan.at);
  } catch (err) {
    scan.error = firstLine(err);
  }
  log(`${phone.role}: AI agents' scanner → ${scan.at ?? "nothing"}${scan.error ? ` (${scan.error})` : ""}`);
  await shot(d, "classroom-agents-scanner").catch(() => undefined);
  return scan;
}

const WIS_ROW = `new UiSelector().resourceId(${JSON.stringify(`${P}HcpWhatItSawRow`)})`;
const SCROLLABLE = "new UiScrollable(new UiSelector().scrollable(true))";

/**
 * A school's "What it saw" (from its reader on Your profile, as `<school>-what-it-saw` opens it), with EVERY read row
 * opened in turn, not only the first: each tapped open, its notes read once they have loaded (whatItSawOf), then closed
 * again, so the rows below keep their places; the rows below the fold are scrolled to. `{ rows, error }`, each read row
 * `{ title, expandable, texts, deleted, failed, loading, more }`. Never throws; back on Your profile's list after.
 */
async function readWhatItRead(phone, name) {
  const d = phone.d;
  const out = { rows: [], error: null };
  try {
    await phone.hcp.openAgent(name);
    if (await existsTestId(d, "HcpAgentDetailsWhatItSaw", 2000)) await tapTestId(d, "HcpAgentDetailsWhatItSaw", 10000);
    else await tapTestId(d, "HcpAgentRowWhatItSaw", 30000);
    await firstShown(d, ["HcpWhatItSawRows", "HcpWhatItSawEmpty", "HcpWhatItSawError"], 60000);
    // A read is known by its line and which of the same line it is (the line carries its time, so they rarely repeat).
    const done = new Set();
    let before = null;
    for (let step = 0; step < 30; step++) {
      const { rows } = whatItSawOf(await page(phone));
      const seen = {};
      const keys = rows.map((r) => `${r.title}#${(seen[r.title] = (seen[r.title] ?? 0) + 1)}`);
      const n = rows.findIndex((r, i) => isReadRow(r.title) && !done.has(keys[i]));
      if (n >= 0) {
        done.add(keys[n]);
        out.rows.push(await openRead(phone, n, rows[n]));
        continue;
      }
      // Every read on screen opened: on to the rows below, until a scroll shows nothing new.
      if (keys.join("|") === before) break;
      before = keys.join("|");
      await d.$(`android=${SCROLLABLE}.scrollForward()`).catch(() => undefined);
    }
  } catch (err) {
    out.error = firstLine(err);
  } finally {
    if (await existsTestId(d, "HcpWhatItSaw", 1000)) await d.back().catch(() => undefined);
    await phone.hcp.toList().catch(() => undefined);
  }
  log(`${phone.role}: What ${name} saw: ${out.rows.length} read row(s) opened${out.error ? ` (${out.error})` : ""}`);
  return out;
}

/**
 * One read row on "What it saw", the `n`th HcpWhatItSawRow on the page: tapped open, its notes read when no spinner is
 * left under them (20 s at most), then tapped closed. A row that is not a button (a read that names no notes) is said
 * so, and not tapped.
 */
async function openRead(phone, n, row) {
  const d = phone.d;
  const out = { title: row.title, expandable: row.expandable, texts: [], deleted: 0, failed: 0, loading: 0, more: false };
  if (!row.expandable) return out;
  await d.$(`android=${WIS_ROW}.instance(${n})`).click();
  let open = null;
  for (const until = Date.now() + 20000; Date.now() < until; await sleep(1000)) {
    open = whatItSawOf(await page(phone)).open;
    if (open && !open.loading) break;
    // The notes open below the row: scrolled into view when the row sat at the bottom.
    if (!open) await d.$(`android=${SCROLLABLE}.scrollIntoView(new UiSelector().resourceId(${JSON.stringify(`${P}HcpWhatItSawNotes`)}))`).catch(() => undefined);
  }
  if (open) Object.assign(out, { texts: open.texts, deleted: open.deleted, failed: open.failed, loading: open.loading, more: open.more });
  // Closed again, tapped where it is now (scrolled back to when its notes pushed it off the top).
  let at = whatItSawOf(await page(phone)).open?.row ?? null;
  if (at === null) {
    await d.$(`android=${SCROLLABLE}.scrollBackward()`).catch(() => undefined);
    at = whatItSawOf(await page(phone)).open?.row ?? null;
  }
  if (at !== null) await d.$(`android=${WIS_ROW}.instance(${at})`).click().catch(() => undefined);
  return out;
}

/**
 * After a school's chapter, pass or fail: a clean start for the next (run 5: Lincoln's failed Connect and its OK dialog
 * were still up, so Riverside's paste found no scanner). The system or app dialog is dismissed (its OK), the connect
 * screens are backed out of, and the phone lands on AI agents, then the home tabs.
 */
async function cleanStart(phone) {
  const d = phone.d;
  if (!d) return;
  for (let i = 0; i < 4; i++) {
    const ok = await d.$('//*[@resource-id="android:id/button1"]');
    if (await ok.isExisting().catch(() => false)) {
      await ok.click().catch(() => undefined);
      await sleep(1000);
      continue;
    }
    const inFlow = await firstShown(d, ["HcpApprove", "ConnectNumber", "HcpConnectLabel", "HcpConnectName", "ConnectFailure", "HcpConnectEnd", "VtaAsk", "ConnectScan", "ConnectAgentForm"], 1500);
    if (!inFlow) break;
    await d.back().catch(() => undefined);
    await sleep(1000);
  }
  await tapTestId(d, "MyAgent", 15000).catch(() => undefined);
  await tapTestId(d, "Contacts", 15000).catch(() => undefined);
}

/** Messages: the offer card for the room ("Look at the offer for <room>"); resolves to when it was first seen, or null. */
async function findOffer(phone, roomName, ms) {
  const d = phone.d;
  for (const until = Date.now() + ms; Date.now() < until; ) {
    await tapTestId(d, "Message", 15000);
    if (await existsTestId(d, "MessagesWaitingForYouMore", 500)) await tapTestId(d, "MessagesWaitingForYouMore", 5000).catch(() => undefined);
    const cards = await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(`${P}RoomOfferCardLook`)}).descriptionContains(${JSON.stringify(roomName)})`);
    if (cards.length) return { at: Date.now(), card: cards[0] };
    // Messages asks again when it comes into focus: leave it and come back.
    await sleep(5000);
    await tapTestId(d, "Contacts", 15000).catch(() => undefined);
    await sleep(1000);
  }
  return null;
}

/** Join from the offer: Join room, the owner check with the fingerprint, the room open. */
async function joinFromOffer(phone, card) {
  const d = phone.d;
  await card.click();
  await waitForTestId(d, "RoomOfferAccept", 30000);
  const room = await said(d, "RoomOfferRoom");
  const tapAt = Date.now();
  await tapTestId(d, "RoomOfferAccept", 15000);
  const touches = await phone.hcp.ownerCheck(async () => (await existsTestId(d, "RoomComposerInput", 300)) || (await existsTestId(d, "RoomOfferFailed", 300)), 120000, true);
  const at = await firstShown(d, ["RoomComposerInput", "RoomOfferFailed", "RoomNotJoined"], 120000);
  const inAt = at === "RoomComposerInput" ? Date.now() : null;
  const xml = await page(phone);
  return { room, touches, at, seconds: inAt ? secs(tapAt, inAt) : null, trouble: troubleOn(xml), failed: at === "RoomOfferFailed" ? await said(d, "RoomOfferFailed") : null };
}

/** The room open on this phone: from Messages, its row ("Room <name> in <community>, …"). */
async function openRoom(phone, roomName) {
  const d = phone.d;
  if (await existsTestId(d, "RoomComposerInput", 1000)) return;
  await tapTestId(d, "Message", 15000);
  for (const until = Date.now() + 60000; Date.now() < until; await sleep(3000)) {
    const rowsEl = await byDesc(d, "RoomMessageRow", `Room ${roomName}`);
    if (rowsEl.length) {
      await rowsEl[0].click();
      await waitForTestId(d, "RoomComposerInput", 30000);
      return;
    }
  }
  throw new Error(`no room "${roomName}" in Messages`);
}

async function postInRoom(phone, text) {
  await typeExact(byTestId(phone.d, "RoomComposerInput"), text);
  await tapTestId(phone.d, "RoomComposerSend", 15000);
}

/** Wait for posts with this exact body on a phone: `{ seconds, posts }` once `count` of them show, else after `ms`. */
async function waitPosts(phone, body, { name, count = 1, ms, t0 = Date.now() }) {
  let found = [];
  for (const until = t0 + ms; Date.now() < until; await sleep(2000)) {
    found = postsWith(postsIn(await page(phone)), body, name);
    if (found.length >= count) return { seconds: secs(t0), posts: found };
  }
  return { seconds: null, posts: found };
}

// ---------------------------------------------------------------- the run

const ctx = { memberDid: {}, roomId: null, agentDid: null, firstAgentDid: null, handle: null, schools: {}, replies: {}, mc: {}, whatItRead: {}, notes: null, ownPost: null };

async function main() {
  for (const k of ["C_DID", "C_NAME", "C_ADMIN", "TUTOR_BIN", "TUTOR_HOME", "STUDENT_DID"]) if (!E[k]) throw new Error(`${k} is required`);
  mkdirSync(E.TUTOR_HOME, { recursive: true });
  await ensureAppium();
  if (legRows["link-student"] === "PASS") await openPhone(phones.student);
  if (legRows["link-teacher"] === "PASS") await openPhone(phones.teacher);
  rows.setDriver(phones.student.d ?? phones.teacher.d);
  // The phone's clock at the start: nav-log reads only this run's [Nav] lines.
  try {
    navSince = Number(adbOf(phones.student)("shell", "date", "+%s").trim()) || null;
  } catch {
    navSince = null;
  }

  // ---- setup: both join C
  await chapter("setup", ["student", "teacher"], async () => {
    // The build under test, as the guide asks the person to check (Settings → its version line): update 283.64 or later.
    await row("build-version", async () => {
      const read = [];
      for (const p of [phones.student, phones.teacher]) if (p.d) read.push(await readVersion(p));
      for (const r of read) console.log(`BUILD_VERSION ${r.role} ${r.label ?? `not read${r.error ? `: ${r.error}` : ""}`}`);
      return buildVersionVerdict(read);
    });
    for (const role of ["student", "teacher"]) {
      const phone = phones[role];
      await row(`join-${role}`, async () => {
        rows.setDriver(phone.d);
        const r = await joinC(phone);
        ctx.memberDid[role] = r.memberDid;
        return { ok: r.member.check, detail: `member …${r.memberDid.slice(-16)} · member check ${r.member.check} · shown ${r.shownAfterS ?? "never"} s after the approve · Check again ×${r.checkAgain}` };
      });
    }
    rows.setDriver(phones.student.d);
  });

  // ---- MC The Management Client card (PR #1749): on VTA 0.97+ the phone names itself, before CH3's requests
  if (mcOn(E)) await chapter("MC", ["student", "teacher"], mcChapter);
  else for (const name of MC_ROWS) await row(name, () => ({ ok: true }), { skip: MC_OFF });

  // ---- CH1 Connect an agent (Tutor)
  await chapter("CH1", ["student"], async () => {
    await revokeEarlierTutors(phones.student);
    await row("tutor-pair", async () => {
      // One session per device: the pairing driver opens its own on the student, so this one closes first.
      await closePhone(phones.student);
      const pair = await runPair();
      await openPhone(phones.student);
      rows.setDriver(phones.student.d);
      const r = pair.result;
      ctx.agentDid = r?.agentDid ?? null;
      metrics.notes.push(`pairing: ${JSON.stringify(r ?? { code: pair.code })}`);
      ctx.firstAgentDid = ctx.agentDid;
      return {
        // The number is the D63 pairing's (its Developer switch, off by default); the default pairing has none, so
        // whether it was asked is recorded, not required (run 11: paired, no number, as built).
        ok: r?.outcome === "paired" && (r?.fingerprintTouches ?? 0) > 0,
        detail: `outcome ${r?.outcome ?? `none (exit ${pair.code})`} · number asked ${r?.numberAsked} typed ${r?.numberTyped ?? "-"} · fingerprint ${r?.fingerprintTouches ?? 0} · agent …${String(r?.agentDid ?? "").slice(-12)}${r?.granterDid ? " · granter declared" : ` · no granter (${r?.granterWhy ?? "?"})`}${r?.error ? ` · ${r.error}` : ""}`,
      };
    });
    // The guide's step p1 (CLASSROOM_PAIR_FORCE=1): a plain `pair` into the home that holds this pairing stops; then,
    // as after the guide's reset (Tutor revoked on the phone), `pair --force` pairs a new Tutor into the same home.
    const forceSkip = pairForceOn(E) ? undefined : PAIR_FORCE_OFF;
    await row("pair-plain-refused", async () => plainPairRefusedVerdict(await runPlainPair()), { skip: forceSkip });
    await row(
      "pair-force-ok",
      async () => {
        await revokeEarlierTutors(phones.student);
        await closePhone(phones.student);
        const pair = await runPair({ force: true });
        await openPhone(phones.student);
        rows.setDriver(phones.student.d);
        const r = pair.result;
        metrics.notes.push(`pairing --force: ${JSON.stringify(r ?? { code: pair.code })}`);
        if (r?.outcome === "paired" && r.agentDid) ctx.agentDid = r.agentDid;
        return pairForceVerdict(r ?? { error: `no result (exit ${pair.code})` }, ctx.firstAgentDid);
      },
      { skip: forceSkip },
    );
    await row("tutor-connected", async () => {
      const t = await tutorRow(phones.student);
      return { ok: t.listed && t.connected, detail: `listed ${t.listed} · status of each "${TUTOR_NAME}" row: "${t.status}"` };
    });
  });

  // ---- CH2 Tell it about you
  await chapter("CH2", ["student"], async () => {
    await cleanProfileNotes(phones.student);
    let daemon = null;
    await row("chat-daemon-up", async () => {
      daemon = await startDaemon();
      return { ok: daemon.alive, detail: `daemon --provider claude ${daemon.alive ? "running" : "exited"} · ${daemon.text.trim().split("\n").pop()?.slice(0, 120) ?? ""}` };
    });
    let chat = null;
    // This chat turn's lines of the stand-in's log (the log is the Tutor home's, kept across runs).
    let chatMark = 0;
    const chatLog = () => fakeLog().slice(chatMark);
    if (passed("chat-daemon-up")) {
      chatMark = fakeLog().length;
      chat = await aboutMe(phones.student, ABOUT_ME, CHAT_ANSWERS[0], SUGGESTIONS[0]);
      // Where the card and the reply are drawn, from one source (ux-suggestion-after-reply, #1758).
      if (chat.suggestion) chat.order = suggestionOrderOf(await page(phones.student), CHAT_ANSWERS[0], SUGGESTIONS[0]);
    }
    // suggest_note's own result is quoted (chatReplyVerdict), not only that it was called.
    await row("chat-reply", () => chatReplyVerdict(chat, chatLog()));
    // The tools the daemon turn was offered (the stand-in logs them): suggest_note must be there; reply and inbox are
    // recorded, not judged, and flagged as a pre-#138 plugin binary when a daemon turn is offered them.
    await row("chat-turn-tools", () => turnToolsVerdict(chatLog()));
    // Only with CLASSROOM_PROBE_HIDDEN_REPLY=1 (a plugin that hides reply from a daemon turn): the stand-in called the
    // hidden `reply` anyway; it must be refused, and its marked text must not reach the phone.
    await row("chat-hidden-reply-refused", async () => {
      const line = fakeLog().split("\n").filter((l) => /hidden reply probe:/.test(l)).pop() ?? "";
      const onPhone = await chatMessage(phones.student, PROBE_REPLY, 15000).catch(() => null);
      return { ok: /refused/.test(line) && !onPhone, detail: `${line ? line.slice(line.indexOf("hidden reply probe:"), line.indexOf("hidden reply probe:") + 200) : "no probe line in the stand-in's log"} · on the phone: ${onPhone ? "SHOWN" : "not shown"}` };
    }, { skip: process.env.CLASSROOM_PROBE_HIDDEN_REPLY === "1" ? undefined : "probe off (CLASSROOM_PROBE_HIDDEN_REPLY is not 1)" });
    // A suggest_note result saying it could not be sent fails it as the plugin's, not as a card that never came.
    await row("chat-suggestion", () => chatSuggestionVerdict(chat, chatLog(), SUGGESTIONS[0]));
    await row("ux-suggestion-after-reply", () => (chat?.error ? { ok: false, detail: chat.error } : suggestionAfterReplyVerdict(chat?.order)));
    await row("chat-note-added", () => addSuggestion(phones.student, SUGGESTIONS[0]));
    await row("profile-note-listed", async () => {
      await openYourProfile(phones.student);
      const label = await profileHas(phones.student, SUGGESTIONS[0]);
      return { ok: Boolean(label), detail: label ? `listed: "${label.slice(0, 100)}"` : "not on Your profile" };
    });
    // The guide's second message (step c2): the person's name, courses and award; its card is added too.
    let named = null;
    let namedMark = 0;
    const namedLog = () => fakeLog().slice(namedMark);
    if (passed("chat-daemon-up")) {
      namedMark = fakeLog().length;
      named = await aboutMe(phones.student, ABOUT_ME_NAME, CHAT_ANSWERS[1], SUGGESTIONS[1]);
    }
    await row("chat-reply-name", () => chatReplyVerdict(named, namedLog()));
    await row("chat-suggestion-name", () => chatSuggestionVerdict(named, namedLog(), SUGGESTIONS[1]));
    await row("chat-note-added-name", () => addSuggestion(phones.student, SUGGESTIONS[1]));
    // The fallback, only for a note whose suggestion never arrived (the guide adds profile data only through Tutor):
    // the same words by hand, so the schools' forms still have them. A suggestion that came but was not added is left.
    ctx.notes = { added: [passed("chat-note-added"), passed("chat-note-added-name")], byHand: RUN_NOTES.map(() => false) };
    const direct = directNotesPlan(RUN_NOTES, [passed("chat-suggestion"), passed("chat-suggestion-name")]);
    await row(
      "profile-note-direct",
      async () => {
        const said = [];
        for (const note of direct.add) {
          const r = await addNoteByHand(phones.student, note);
          ctx.notes.byHand[RUN_NOTES.indexOf(note)] = Boolean(r.label);
          said.push(`"${note.slice(0, 40)}…" ${r.label ? "listed" : `not listed${r.outcome ? ` "${r.outcome}"` : ""}`}`);
        }
        return { ok: direct.add.every((n) => ctx.notes.byHand[RUN_NOTES.indexOf(n)]), detail: `fallback: no suggestion arrived for ${direct.add.length} note(s), added by hand: ${said.join(" · ")}` };
      },
      { skip: direct.skip },
    );
    // The guide's check: each note Tutor suggested listed exactly once, and nothing typed there by hand.
    await row("profile-notes-once", async () => profileNotesOnceVerdict(await profileLabels(phones.student, RUN_NOTES.length), RUN_NOTES));
    await stopDaemon();

    // The channel path (the guide's Claude Code session: serve and its channel, channelClient.mjs's stand-in host),
    // beside the daemon rows above as the contrast. The same first message; its card is not added ("Don't add"), so
    // the profile keeps each note once.
    const channelMark = homeLog(CHANNEL_LOG).length;
    let viaChannel = null;
    await row("chat-channel-reply", async () => {
      viaChannel = { error: null };
      try {
        const session = await startChannel();
        viaChannel.channel = session.info?.capabilities?.experimental?.["claude/channel"] ? "declared" : "NOT declared";
        await openTutorChat(phones.student);
        const xml = await page(phones.student);
        const replies = chatMessagesIn(xml).filter((m) => m.startsWith(CHAT_ANSWERS[0])).length;
        // Cards still waiting for Add or Don't add: the daemon path's card with the same text is already added, and can
        // scroll off when the new one comes (run 1207-1332 counted every card on screen and missed the new one).
        viaChannel.cardsBefore = openSuggestionCards(xml, SUGGESTIONS[0]);
        const from = session.turns.length;
        const t0 = Date.now();
        await chatSend(phones.student, ABOUT_ME);
        viaChannel.turn = await channelTurnFor(ABOUT_ME, from);
        for (const until = Date.now() + 120000; Date.now() < until; await sleep(2000)) {
          const now = await page(phones.student);
          if (chatMessagesIn(now).filter((m) => m.startsWith(CHAT_ANSWERS[0])).length > replies) {
            viaChannel.reply = chatMessagesIn(now).find((m) => m.startsWith(CHAT_ANSWERS[0]));
            viaChannel.seconds = secs(t0);
            break;
          }
        }
        for (const until = Date.now() + 60000; Date.now() < until && !viaChannel.suggestion; await sleep(2000))
          viaChannel.suggestion = openSuggestionCards(await page(phones.student), SUGGESTIONS[0]) > viaChannel.cardsBefore;
        viaChannel.suggestionText = viaChannel.suggestion ? SUGGESTIONS[0] : null;
        if (viaChannel.suggestion) viaChannel.dontAdd = await tapOnCard(phones.student, SUGGESTIONS[0], "AgentChatSuggestionDontAdd");
      } catch (err) {
        viaChannel.error = firstLine(err);
      }
      const turn = viaChannel.turn;
      return {
        ok: Boolean(viaChannel.reply) && turn?.ok === true,
        detail: `${viaChannel.error ?? `channel ${viaChannel.channel ?? "?"} · turn ${turn ? `${turn.action} (${(turn.used ?? []).join(" → ")})${turn.ok ? "" : ` failed: ${turn.error}`}` : "none for the message"} · reply ${viaChannel.reply ? `"${viaChannel.reply.slice(0, 60)}" after ${viaChannel.seconds} s` : "none new on the phone"}`}`,
      };
    });
    await row("chat-channel-suggestion", () => {
      const v = chatSuggestionVerdict(viaChannel ?? { error: "the channel session did not run" }, homeLog(CHANNEL_LOG).slice(channelMark), SUGGESTIONS[0]);
      return { ...v, detail: `${v.detail} · a new card on the channel path${viaChannel?.dontAdd ? " · Don't add tapped (the note stays once)" : ""}` };
    });
    await stopChannel();
  });

  // ---- CH3 and CH4: the two schools
  for (const [chap, school] of [
    ["CH3", SCHOOLS.lincoln],
    ["CH4", SCHOOLS.riverside],
  ]) {
    await chapter(chap, ["student"], async () => {
      const k = school.key;
      let v = { school: school.name };
      const flowNeeded = legBlock(`${k}-ask`, legRows) === null && (k === "lincoln" || rows.outcome("hcp-management-client") !== "FAIL");
      if (flowNeeded) {
        try {
          // Riverside's code goes in through AI agents' own scanner (#1760); Lincoln's through the home scanner, the control.
          v = await visitSchool(school, { via: k === "riverside" ? "agents" : "home" });
        } catch (err) {
          v.error = firstLine(err);
        } finally {
          // Any visit whose tool stopped on another path (a throw, a later step) is still captured, once.
          captureStoppedVisits();
          await cleanStart(phones.student).catch(() => undefined);
        }
      }
      ctx.schools[k] = v;
      await row(`${k}-ask`, () => ({
        ok: v.askShown === "VtaAsk" && String(v.askTitle ?? "").includes(school.name) && Boolean(v.onlyAddress) && !isAsking(v.waiting?.state ?? { phase: "asking", link: "x" }),
        detail: v.error ?? `code ${isAsking(v.asking?.state) ? "shown" : siteSummary(v.asking?.state)} · "${v.askTitle ?? v.askShown}" · "${v.onlyAddress ?? ""}" · after Yes: ${v.nameStep ?? "-"}${v.labelTitle ? ` "${v.labelTitle}"` : ""} · site ${siteSummary(v.waiting?.state)}`,
      }));
      if (k === "riverside") await row("ux-scanner-routes-ask", () => scannerRoutesAskVerdict(v.scan, ctx.schools.lincoln?.askShown));
      if (k === "lincoln")
        // The verdict is the request's route alone; what the MC chapter did is said beside it (mcNote).
        await row("hcp-management-client", () =>
          withMcNote(() => {
            if (v.unavailable) {
              console.log(`MANAGEMENT_CLIENT_NEEDED ${E.PHONE_ADMIN_DID || "(the phone's admin DID: see the leg's link-student row)"}`);
              return { ok: false, detail: `the VTA answered "unavailable": set [hcp] management_client to the student phone's admin DID (README) · ${siteSummary(v.waiting?.state)}` };
            }
            // The site waiting says only that the VTA held the request; that it went to THIS phone is the number showing
            // here (run 11: the site waited, but management_client still named the phone before a relink).
            if (isWaiting(v.waiting?.state) && v.number?.asked !== true) {
              console.log(`MANAGEMENT_CLIENT_NEEDED ${E.PHONE_ADMIN_DID || "(the phone's admin DID: see the leg's link-student row)"}`);
              return { ok: false, detail: `the VTA held the request, but this phone never showed it: [hcp] management_client may name another phone (it must be this link's admin DID) · ${siteSummary(v.waiting?.state)}` };
            }
            return { ok: isWaiting(v.waiting?.state), detail: `the VTA sent the request to this phone (it asked for the number) · ${siteSummary(v.waiting?.state)}` };
          }),
        );
      await row(`${k}-number`, () => ({ ok: v.number?.asked === true && isWaiting(v.waiting?.state), detail: `asked ${v.number?.asked ?? "-"} · typed ${v.typed ?? "-"}${v.number?.at ? ` · at ${v.number.at}` : ""}` }));
      await row(`${k}-approve-screen`, () => {
        // What this build's screen shows (HcpApproveView.tsx): the school's name in the title and in "says it wants:",
        // "Reads:" and "For:". Its "wants" words are the purpose's description from the VTA's [hcp.purposes]
        // (approveRows.ts, the request's purpose detail), not the site's --purpose-description, which Keyring does not
        // show: that is a FINDING line, never this row's failure.
        if (school.purpose && v.wants && !v.wants.includes(school.purpose))
          console.log(`FINDING classroom ${k}: the Approve screen does not show the school's own purpose words ("${school.purpose}"); it shows "${v.wants}" (the VTA's purpose description)`);
        return {
          ok: Boolean(v.approve?.shown) && v.approve.text.includes(school.name) && v.wants.includes(school.name) && /^Reads: /.test(v.reads) && /^For: \d+ hours?$/.test(v.until),
          detail: `"${v.approve?.text ?? ""}" · "${v.wants ?? ""}" · "${v.reads ?? ""}" · "${v.until ?? ""}"${v.phoneEnd ? ` · phone: "${v.phoneEnd}"` : ""}`,
        };
      });
      if (k === "riverside")
        await row("riverside-time-limit", () => {
          const want = Math.round(school.expiresIn / 3600);
          const shown = Number(/For: (\d+) hours?/.exec(v.until ?? "")?.[1] ?? NaN);
          return { ok: shown === want, detail: `Riverside "${v.until ?? ""}" (asked ${school.expiresIn} s = ${want} h) · Lincoln "${ctx.schools.lincoln?.until ?? "-"}"` };
        });
      await row(`${k}-approve`, () => ({ ok: (v.approved?.touches ?? 0) > 0 && v.connected?.connected === true, detail: `fingerprint ${v.approved?.touches ?? 0} · ${v.connected?.connected ? "Connected" : `not connected (${v.connected?.at ?? "-"} "${v.connected?.text ?? ""}")`}` }));
      await span(`span-approve-${k}`, "APPROVE", v.siteApprovedSeconds ?? null);
      await row(`${k}-read`, () => ({ ok: hasRead(v.read?.state), detail: siteSummary(v.read?.state) }));
      // The school form, read from the site's HTTP state: filled from the profile notes, each field's source shown, and
      // Submit (the person pressing it with the filled values) accepted by the site.
      // Read once the form is settled: a site with a model (`ai`) first shows the rules' form, then the model's.
      const formState = hasRead(v.read?.state) ? ((await waitSite(school.url, formSettled, 120000).catch(() => null))?.state ?? v.read.state) : v.read?.state;
      // The notes the forms read must be on the profile, from Tutor's cards or the fallback (formNotesSkip).
      const notesSkip = ctx.notes ? formNotesSkip(RUN_NOTES, ctx.notes.added, ctx.notes.byHand) : "CH2 did not run";
      await row(`${k}-form-filled`, () => formFilled(formState, school.fields), { skip: passed(`${k}-read`) ? notesSkip : undefined });
      await row(`${k}-form-sources`, () => formSources(formState, RUN_NOTES));
      await row(`${k}-form-submit`, async () => {
        await press(school.url, "/submit", submitBody(formState));
        return formSubmitted(await siteState(school.url));
      });
      await row(`${k}-what-it-saw`, async () => {
        await phones.student.hcp.openAgent(school.name);
        const w = await phones.student.hcp.whatItSaw();
        await phones.student.hcp.toList().catch(() => undefined);
        const read = w.rows.filter((r) => /^Read your/.test(r));
        return { ok: read.length > 0 && !w.error, detail: `${w.rows.length} row(s): ${w.rows.slice(0, 3).join(" | ")} · summary "${(w.summary ?? "").slice(0, 100)}"${w.error ? ` · error "${w.error}"` : ""}` };
      });
      // Every read opened, not only the first, for what-it-read-rows (judged with both schools in UX).
      if (passed(`${k}-read`)) ctx.whatItRead[k] = await readWhatItRead(phones.student, school.name);
      if (k === "riverside")
        await row("await-fetch", () => ({ ok: true }), {
          skip: "not run: the site at this branch runs only `hcp connect --await-vta`; --await-fetch (#124/#126) needs a site mode for it and a Keyring that reads /vti/flow/hcp-fetch/0.1 (only its vectors are in this branch)",
        });
    });
  }

  // ---- UX: what the two visits showed (#1760), and Requests after them (#1759)
  await chapter("UX", ["student"], async () => {
    rows.setDriver(phones.student.d);
    const visits = ["lincoln", "riverside"].map((k) => ctx.schools[k]).filter(Boolean);
    await row("ux-no-name-step", () =>
      noNameStepVerdict(visits.map((v) => ({ school: v.school, reachedYes: v.yesTapped === true, nameStep: v.nameStep ?? null, numberAsked: v.number?.asked === true }))),
    );
    await row("ux-approve-claim-line", () =>
      approveClaimLineVerdict(
        visits.map((v) => ({ school: v.school, shown: Boolean(v.approve?.shown), title: v.approve?.text ?? "", unchecked: v.unchecked ?? "", doneShown: Boolean(v.done?.shown), doneUnchecked: v.done?.unchecked ?? "" })),
      ),
    );
    await row("ux-requests-rows", async () => {
      const read = await readRequests(phones.student);
      console.log(`REQUESTS_ROWS ${read.length} row(s)${read.map((r) => ` · ${r.id.replace(/_.*$/, "")} "${r.words.join(" | ").slice(0, 160)}"`).join("")}`);
      return requestsRowsVerdict(read, Object.values(SCHOOLS).map((s) => ({ name: s.name, approved: passed(`${s.key}-approve`) })));
    });
    await row("what-it-read-rows", () => {
      const schools = ["lincoln", "riverside"]
        .filter((k) => passed(`${k}-read`))
        .map((k) => ({ school: SCHOOLS[k].name, ...(ctx.whatItRead[k] ?? { rows: [], error: "What it saw not opened" }) }));
      for (const line of whatItReadLines(schools)) console.log(line);
      return whatItReadVerdict(schools);
    });
    // The [Nav] lines so far: the Approve screens were shown in CH3 and CH4, and a long run can roll them out of logcat.
    noteNavLines(phones.student);
  });

  // ---- CH5 The class room
  await chapter("CH5", ["student", "teacher"], async () => {
    await row("room-created", () => {
      const r = admin("room-create", ...roomCreateArgs(ROOM_NAME, "classroom gate: the class room"));
      ctx.roomId = r.body?.room?.room?.roomId ?? r.body?.room?.roomId ?? r.body?.roomId ?? null;
      if (ctx.roomId) console.log(`CLASSROOM_ROOM ${ctx.roomId}`);
      return { ok: r.status === 200 && Boolean(ctx.roomId), detail: `"${ROOM_NAME}" -> ${r.status}${ctx.roomId ? ` · room …${ctx.roomId.slice(-16)}` : ""}${r.status !== 200 ? ` · ${r.out.split("\n").filter((l) => /step-up|code|message/.test(l)).slice(0, 2).join(" ").slice(0, 200)}` : ""}` };
    });
    let offeredAt = {};
    for (const role of ["teacher", "student"]) {
      await row(`curator-${role}`, () => {
        const r = admin("room-member-add", ctx.roomId, ctx.memberDid[role], "read,write,curate", "1", "classroom gate: curator");
        if (r.status === 200) {
          console.log(`CURATOR_GRANT ${ctx.roomId} ${ctx.memberDid[role]}`);
          offeredAt[role] = Date.now();
        }
        return { ok: r.status === 200, detail: `${role} …${String(ctx.memberDid[role]).slice(-16)} read,write,curate -> ${r.status}` };
      });
    }
    await row("teacher-in-room", async () => {
      rows.setDriver(phones.teacher.d);
      const seen = await findOffer(phones.teacher, ROOM_NAME, 360000);
      if (!seen) return { ok: false, detail: "no offer card on the teacher's Messages in 6 min" };
      const j = await joinFromOffer(phones.teacher, seen.card);
      return { ok: j.at === "RoomComposerInput" && j.touches > 0 && !j.trouble.length, detail: `offer "${j.room}" · fingerprint ${j.touches} · ${j.at}${j.trouble.length ? ` · trouble ${j.trouble.join(",")}` : ""}` };
    });
    rows.setDriver(phones.student.d);
    let offer = null;
    await row("student-sees-offer", async () => {
      offer = await findOffer(phones.student, ROOM_NAME, 360000);
      return { ok: Boolean(offer), detail: offer ? `the offer for "${ROOM_NAME}" on Messages` : "no offer card in 6 min" };
    });
    await span("span-offer-visible", "OFFER", offer && offeredAt.student ? secs(offeredAt.student, offer.at) : null);
    let joined = null;
    await row("student-joins", async () => {
      joined = await joinFromOffer(phones.student, offer.card);
      return { ok: joined.at === "RoomComposerInput" && joined.touches > 0 && !joined.trouble.length, detail: `fingerprint ${joined.touches} · ${joined.at}${joined.failed ? ` "${joined.failed}"` : ""}${joined.trouble.length ? ` · trouble ${joined.trouble.join(",")}` : ""}` };
    });
    await span("span-join-in", "JOIN", joined?.seconds ?? null);
    await row("tutor-added", async () => {
      const d = phones.student.d;
      await openRoom(phones.student, ROOM_NAME);
      // The composer's "+" (its sheet holds "Add an agent") shows only in a room that takes files (Room.tsx canAttach:
      // uploadFile and listFiles). Without it, as on the lab community (run 13), the way in is Room info's "Agents in
      // this room" → Add. Which way was used is recorded.
      let via = "composer +";
      let setting = null;
      if (await existsTestId(d, "RoomComposerAttach", 5000)) {
        await tapTestId(d, "RoomComposerAttach", 15000);
        await waitForTestId(d, "ComposerMoreSheet", 15000);
        setting = await said(d, "ComposerMoreSetting");
        await tapTestId(d, "ComposerMoreAddAgent", 15000);
      } else {
        via = "Room info (no + in this room)";
        await tapTestId(d, "RoomDetailsOpen", 15000);
        await waitForTestId(d, "RoomInfo", 30000);
        await scrollToTestId(d, "AgentRoomAdd", 6, { from: 0.7 }).catch(() => undefined);
        setting = await said(d, "AgentRoomSetting");
        await tapTestId(d, "AgentRoomAdd", 15000);
      }
      log(`student: adding ${TUTOR_NAME} via ${via}`);
      if (await existsTestId(d, "AgentPickerSheet", 3000)) {
        const pick = (await byDesc(d, "AgentPickerRow", `${TUTOR_NAME}, AI agent`))[0];
        if (!pick) throw new Error(`the agent picker has no "${TUTOR_NAME}"`);
        await pick.click();
      }
      await waitForTestId(d, "AgentRoomSheet", 30000);
      await tapTestId(d, "AgentRoomSheetAdd", 15000);
      const touches = await phones.student.hcp.ownerCheck(async () => (await existsTestId(d, "WhatItRemembers", 300)) || (await existsTestId(d, "AgentRoomSheetOutcome", 300)), 120000, true);
      const at = await firstShown(d, ["WhatItRemembers", "AgentRoomSheetOutcome"], 60000);
      const outcome = at === "AgentRoomSheetOutcome" ? await said(d, "AgentRoomSheetOutcome") : null;
      if (at === "WhatItRemembers") await tapTestId(d, "WhatItRemembersDone", 15000).catch(() => undefined);
      return { ok: at === "WhatItRemembers" && touches > 0, detail: `fingerprint ${touches} · ${at ?? "nothing"}${outcome ? ` "${outcome}"` : ""}${setting ? ` · setting "${setting}"` : ""}` };
    });
    await recordMembersLines(phones.student);
    await row("tutor-listed", async () => {
      const d = phones.student.d;
      // Already on Room info when Tutor was added from there (no "+" in this room, run 14).
      if (!(await existsTestId(d, "RoomInfo", 2000))) await tapTestId(d, "RoomDetailsOpen", 15000);
      await waitForTestId(d, "RoomInfo", 30000);
      await waitForTestId(d, "AgentRoomSection", 30000);
      // The section is drawn as soon as an agent can be added, before the room's own agents are read (run 1207-1332
      // read it at 1.8 s and found no row): read its rows until Tutor's is there, up to 30 s.
      const t0 = Date.now();
      let listed = [];
      let tutorRowText = "";
      for (const until = Date.now() + 30000; ; await sleep(1500)) {
        listed = [];
        for (const el of await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(`${P}AgentRoomRow`)})`)) {
          const own = ((await el.getAttribute("content-desc").catch(() => "")) ?? "").trim();
          const texts = await el.$$(".//android.widget.TextView");
          const all = [own];
          for (const t of texts) all.push(((await t.getText().catch(() => "")) ?? "").trim());
          listed.push(all.filter(Boolean).join(" "));
        }
        tutorRowText = listed.find((l) => l.includes(TUTOR_NAME)) ?? "";
        if (tutorRowText || Date.now() >= until) break;
      }
      const waited = secs(t0);
      await d.back().catch(() => undefined);
      return { ok: Boolean(tutorRowText) && /AI agent/.test(tutorRowText), detail: `agents in the room: ${listed.join(" | ") || "none"} · read after ${waited} s on Room info` };
    });
    await row("serve-up", async () => {
      await stopDaemon();
      const init = await startServe();
      return { ok: Boolean(init?.serverInfo), detail: `serve${roomSessionOn(E) ? "" : " alone (no room-session)"} answered initialize: ${init?.serverInfo?.name ?? "?"} ${init?.serverInfo?.version ?? ""}` };
    });
    // CLASSROOM_ROOM_SESSION=1 (off until a live run proves it): the guide's terminal B, `room-session`, answers the
    // mentions with the room session's stand-in; serve stays up beside it and starts no headless turn meanwhile.
    await row(
      "room-session-up",
      async () => {
        const r = await startRoomSession();
        const last = homeLog("classroom-room-session.log").trim().split("\n").pop() ?? "";
        return { ok: r.alive, detail: `room-session ${r.alive ? "running" : "exited"} · ${r.text.trim().split("\n").pop()?.slice(0, 120) ?? ""}${last ? ` · stand-in: ${last.slice(0, 160)}` : ""}` };
      },
      { skip: roomSessionOn(E) ? undefined : ROOM_SESSION_OFF },
    );
    await row("teacher-post", async () => {
      await openRoom(phones.teacher, ROOM_NAME);
      const t0 = Date.now();
      await postInRoom(phones.teacher, HOMEWORK);
      const own = await waitPosts(phones.teacher, HOMEWORK, { ms: 60000, t0 });
      await openRoom(phones.student, ROOM_NAME);
      const other = await waitPosts(phones.student, HOMEWORK, { ms: 180000, t0 });
      const notSent = (await page(phones.teacher)).includes("RoomPostNotSent");
      ctx.ownPost = await ownPostIdentities(phones.teacher).catch((e) => {
        log(`teacher: own-post identities not read: ${firstLine(e)}`);
        return { error: firstLine(e) };
      });
      return { ok: own.seconds !== null && other.seconds !== null && !notSent, detail: `on the teacher ${own.seconds ?? "never"} s · on the student ${other.seconds ?? "never"} s${notSent ? " · RoomPostNotSent" : ""}` };
    });
    // The guide's step 5.2: "On the teacher's own phone, her post shows as hers" (read in teacher-post: OWN_POST_IDS).
    await row("teacher-post-is-hers", () => ownPostVerdict(ctx.ownPost));
    await row("mention-picked", async () => {
      const d = phones.student.d;
      await openRoom(phones.student, ROOM_NAME);
      const input = byTestId(d, "RoomComposerInput");
      await typeExact(input, `@${TUTOR_NAME.slice(0, 3)}`);
      await waitForTestId(d, "MentionSuggestions", 15000);
      let pick = null;
      for (const el of await d.$$(`android=new UiSelector().resourceId(${JSON.stringify(`${P}MentionSuggestionRow`)})`)) {
        const h = handleInSuggestion(((await el.getAttribute("content-desc").catch(() => "")) ?? "").trim(), TUTOR_NAME);
        if (h) pick = { el, handle: h };
      }
      if (!pick) return { ok: false, detail: `no "${TUTOR_NAME}, AI agent, @…" row in the suggestions` };
      await pick.el.click();
      const field = String((await input.getText().catch(() => "")) ?? "");
      ctx.handle = pick.handle;
      const expected = ctx.agentDid ? handleFor(TUTOR_NAME, ctx.agentDid) : null;
      return { ok: field.includes(`@${pick.handle}`), detail: `@${pick.handle} picked · the field "${field.trim()}"${expected ? ` · handle.ts gives @${expected}${expected === pick.handle ? "" : " (differs: a collision suffix?)"}` : ""}` };
    });
    // The mention, sent once; both phones watched for the one reply.
    if (passed("mention-picked")) {
      const mark = roomReplyLog().length;
      await typeExact(byTestId(phones.student.d, "RoomComposerInput"), `@${ctx.handle} ${MENTION_QUESTION}`);
      await tapTestId(phones.student.d, "RoomComposerSend", 15000);
      const t0 = Date.now();
      const both = await Promise.all([
        waitPosts(phones.student, ROOM_ANSWER, { name: TUTOR_NAME, ms: Math.max(120000, BUDGET.REPLY * 2000), t0 }),
        openRoom(phones.teacher, ROOM_NAME).then(() => waitPosts(phones.teacher, ROOM_ANSWER, { name: TUTOR_NAME, ms: Math.max(120000, BUDGET.REPLY * 2000), t0 })),
      ]);
      ctx.replies = { student: both[0], teacher: both[1], fake: roomReplyLog().slice(mark) };
    }
    for (const role of ["student", "teacher"]) {
      await row(`tutor-reply-${role}`, () => {
        const r = ctx.replies[role];
        const p = r?.posts?.[0];
        return { ok: Boolean(p) && r.seconds !== null && r.seconds <= 120, detail: p ? `"${ROOM_ANSWER.slice(0, 30)}…" after ${r.seconds} s · author "${p.author}"` : `no reply in ${Math.max(120, BUDGET.REPLY * 2)} s · fake claude: ${(ctx.replies.fake ?? "").split("\n").filter((l) => /room_reply|turn/.test(l)).slice(-2).join(" / ") || "not run"}` };
      });
      // The room session gets the mention's text alone (D55/D56): SKIPped until plan.mjs ROOM_REPLY_READS_ROOM is true.
      if (role === "student") await row("room-reply-knows-homework", () => roomReplyKnowsHomeworkVerdict(ctx.replies.student?.posts?.[0]), { skip: roomReplyKnowsHomeworkSkip() });
    }
  });

  // ---- beyond the video: fork.14
  await chapter("beyond", ["student", "teacher"], async () => {
    // Expected "Member …" until the upstream room-profile fix is released (plan.mjs ROOM_NAMES_RELEASED): a SKIP that
    // says what the teacher's phone showed, so the leg's only red is not a known upstream issue.
    await row(
      "tutor-name-teacher",
      () => {
        const p = ctx.replies.teacher?.posts?.[0];
        return { ok: Boolean(p?.named), detail: `the reply's author on the teacher's phone: "${p?.author ?? ""}" (#118: the name record from the offer's listing)` };
      },
      { skip: passed("tutor-reply-teacher") ? tutorNameTeacherSkip(ctx.replies.teacher?.posts?.[0]) : undefined },
    );
    await span("span-reply-student", "REPLY", ctx.replies.student?.seconds ?? null);
    await span("span-reply-teacher", "REPLY", ctx.replies.teacher?.seconds ?? null);
    await row("two-mentions-once", async () => {
      const before = postsWith(postsIn(await page(phones.student)), ROOM_ANSWER).length;
      const mark = roomReplyLog().length;
      for (const q of BACK_TO_BACK) {
        await typeExact(byTestId(phones.student.d, "RoomComposerInput"), `@${ctx.handle} ${q}`);
        await tapTestId(phones.student.d, "RoomComposerSend", 15000);
      }
      const t0 = Date.now();
      const got = await waitPosts(phones.student, ROOM_ANSWER, { count: before + 2, ms: BUDGET.REPLY * 3000, t0 });
      // Then a while longer: a duplicate would come after.
      await sleep(30000);
      const after = postsWith(postsIn(await page(phones.student)), ROOM_ANSWER).length;
      const queued = (roomReplyLog().slice(mark).match(/room_reply \S+: queued/g) ?? []).map((l) => l.split(" ")[1]);
      const distinct = new Set(queued).size;
      return { ok: after === before + 2 && distinct === queued.length, detail: `replies ${before} → ${after} (want ${before + 2}) after ${got.seconds ?? "never"} s · turns queued ${queued.length} reply(ies) to ${distinct} mention(s)` };
    });
    await row("recall-room-private", async () => {
      await stopRoomSession();
      await stopServe();
      const daemon = await startDaemon();
      if (!daemon.alive) return { ok: false, detail: "daemon did not stay up" };
      const mark = fakeLog().length;
      await openTutorChat(phones.student);
      await chatSend(phones.student, ROOM_QUESTION);
      const reply = await chatMessage(phones.student, RECALL_ANSWER, 180000);
      // Recall lists room records without text; the stand-in opens each with memory_get {key, room}. The homework counts
      // as recalled when it is in the recall answer or in an item the turn opened. The detail says a recall of 0 items,
      // and the tools the stand-in chose (a real model may read the HCP profile instead).
      const turn = fakeLog().slice(mark);
      await stopDaemon();
      return recallPrivateVerdict(reply, turn, HOMEWORK);
    });
    // The same question on the channel path (serve and its channel, as the guide's Claude Code session runs it).
    await row("recall-room-private-channel", async () => {
      const mark = homeLog(CHANNEL_LOG).length;
      const session = await startChannel();
      await openTutorChat(phones.student);
      const before = chatMessagesIn(await page(phones.student)).filter((m) => m.startsWith(RECALL_ANSWER)).length;
      const from = session.turns.length;
      await chatSend(phones.student, ROOM_QUESTION);
      const turn = await channelTurnFor(ROOM_QUESTION, from);
      let reply = null;
      for (const until = Date.now() + 120000; Date.now() < until && !reply; await sleep(2000)) {
        const now = chatMessagesIn(await page(phones.student)).filter((m) => m.startsWith(RECALL_ANSWER));
        if (now.length > before) reply = now[0];
      }
      const v = recallPrivateVerdict(reply, homeLog(CHANNEL_LOG).slice(mark), HOMEWORK);
      return { ...v, detail: `${v.detail} · channel turn ${turn ? `${turn.action}${turn.ok ? "" : ` failed: ${turn.error}`}` : "none for the question"}` };
    });
    // #1763 on the channel path, where serve holds the plugin's HCP side: "Ask my profile for my grades" makes the
    // stand-in call context_query; its first call asks the person, and Requests must name Tutor as "your AI agent".
    // The request is declined after (never approved). Where context_query put no request at the VTA, the row SKIPs
    // with what it answered.
    await row("ux-requests-own-agent", async () => {
      const mark = homeLog(CHANNEL_LOG).length;
      const session = await startChannel();
      await openTutorChat(phones.student);
      const from = session.turns.length;
      await chatSend(phones.student, PROFILE_QUESTION);
      const turn = await channelTurnFor(PROFILE_QUESTION, from);
      const reply = await chatMessage(phones.student, PROFILE_ANSWER, 60000);
      const t = turnLogOf(homeLog(CHANNEL_LOG).slice(mark));
      const skip = ownAgentRequestSkip(t);
      if (skip === null) return { ok: false, detail: `context_query was not called: turn ${turn ? `${turn.action}${turn.ok ? "" : ` failed: ${turn.error}`}` : "none"} · reply "${reply ?? "none"}"` };
      if (skip) return { skip };
      const read = await readRequests(phones.student);
      console.log(`REQUESTS_OWN_AGENT ${read.length} row(s)${read.map((r) => ` · ${r.id.replace(/_.*$/, "")} "${r.words.join(" | ").slice(0, 160)}"`).join("")}`);
      const decline = await declineOwnRequest(phones.student, t.contextNumber);
      const v = ownAgentRequestVerdict(read, TUTOR_NAME, decline);
      // #1763's own line per waiting request: whether a binding matched it, and how many the phone holds.
      let logLines;
      try {
        logLines = requestsLogLines(adbOf(phones.student)("logcat", "-d", "-e", "TrustTasks:Requests"));
      } catch (e) {
        logLines = [`logcat not read: ${firstLine(e)}`];
      }
      for (const l of logLines) console.log(`REQUESTS_LOG ${l}`);
      return { ...v, detail: `${v.detail} · phone log: ${logLines.length ? logLines.map((l) => `"${l.slice(0, 160)}"`).join(" ; ") : "no [TrustTasks:Requests] line"}` };
    });
    await stopChannel();
  });

  // ---- CH7 Switch to Codex: the same agent, home and grants; only the model changes
  await chapter("CH7", ["student"], async () => {
    const codexAt = fakeLog("codex").length;
    await row("codex-daemon-up", async () => {
      // daemon and serve never run for the same agent at once; either may be left from a row that SKIPped.
      await stopServe();
      await stopDaemon();
      const daemon = await startDaemon("codex");
      let which = "";
      try {
        which = execFileSync("sh", ["-c", "command -v codex"], { env: tutorEnv(), encoding: "utf8" }).trim();
      } catch {
        which = "not on PATH";
      }
      const shim = which === path.join(SHIM_DIR, "codex");
      return { ok: daemon.alive && shim, detail: `daemon --provider codex ${daemon.alive ? "running" : "exited"} · codex is ${shim ? "the stand-in" : `"${which}"`} · ${daemon.text.trim().split("\n").pop()?.slice(0, 120) ?? ""}` };
    });
    let codex = null;
    await row("codex-recalls-granted", async () => {
      const mark = fakeLog("codex").length;
      await openTutorChat(phones.student);
      await chatSend(phones.student, ROOM_QUESTION);
      const reply = await chatMessage(phones.student, asCodex(RECALL_ANSWER), 180000);
      const turn = fakeLog("codex").slice(mark);
      // As under claude: the homework is recalled when it is in the recall answer or in a room item the turn opened; a
      // recall of 0 items is said.
      codex = { reply, turn };
      return codexRecallVerdict(reply, turn, HOMEWORK);
    });
    await row("codex-same-memory", () => {
      // claude's recall is recall-room-private's (the last in its log); codex's is this chapter's.
      const c = turnLogOf(fakeLog("claude"));
      const x = turnLogOf(codex?.turn ?? "");
      const sameServer = Boolean(c.server) && c.server === x.server;
      const sameContext = Boolean(c.context) && c.context === x.context;
      return {
        ok: sameServer && sameContext,
        detail: `memory server ${sameServer ? "the same bridge to the same daemon" : `differs: claude "${c.server ?? "none"}" · codex "${x.server ?? "none"}"`} · recall read memory …${String(c.context ?? "none").slice(-12)} under claude, …${String(x.context ?? "none").slice(-12)} under codex`,
      };
    });
    await row("codex-refused-outside-grant", async () => {
      // Asked under codex, then the same question under claude (its daemon for this one turn), and the two compared.
      let mark = fakeLog("codex").length;
      await openTutorChat(phones.student);
      await chatSend(phones.student, OUTSIDE_QUESTION);
      const codexReply = await chatMessage(phones.student, asCodex(OUTSIDE_ANSWER), 180000);
      const x = turnLogOf(fakeLog("codex").slice(mark));
      await stopDaemon();
      const claudeDaemon = await startDaemon("claude");
      mark = fakeLog("claude").length;
      let claudeReply = null;
      if (claudeDaemon.alive) {
        await openTutorChat(phones.student);
        await chatSend(phones.student, OUTSIDE_QUESTION);
        claudeReply = await chatMessage(phones.student, OUTSIDE_ANSWER, 180000);
      }
      const c = turnLogOf(fakeLog("claude").slice(mark));
      await stopDaemon();
      const same = Boolean(x.refusal) && x.refusal === c.refusal;
      return {
        ok: same && !x.notRefused && !c.notRefused && Boolean(codexReply) && Boolean(claudeReply),
        detail: `codex: ${x.refusal ? `refused "${x.refusal.slice(0, 120)}"` : x.notRefused ? "NOT refused" : "not asked"} · claude: ${c.refusal ? (c.refusal === x.refusal ? "refused in the same words" : `refused "${c.refusal.slice(0, 120)}"`) : c.notRefused ? "NOT refused" : claudeDaemon.alive ? "not asked" : "its daemon did not stay up"} · replies on the phone: codex ${codexReply ? "shown" : "none"}, claude ${claudeReply ? "shown" : "none"}`,
      };
    });
    await row("codex-no-owner-servers", () => {
      const lines = turnLogOf(fakeLog("codex").slice(codexAt)).providers;
      const bad = lines.filter((l) => !codexIsolated(l));
      return { ok: lines.length > 0 && bad.length === 0, detail: lines.length ? `${lines.length} codex turn(s)${bad.length ? `, ${bad.length} not isolated: "${bad[0]}"` : `, each "${lines[0].replace(/^provider codex · /, "")}"`}` : "no codex turn ran" };
    });
    await stopDaemon();
  });

  // ---- CH6 Take it back
  await chapter("CH6", ["student"], async () => {
    const lincoln = SCHOOLS.lincoln;
    let revokedAt = null;
    await row("revoke-lincoln", async () => {
      await phones.student.hcp.openAgent(lincoln.name);
      const t0 = Date.now();
      const r = await phones.student.hcp.revoke();
      revokedAt = t0;
      const line = await phones.student.hcp.noticeLine();
      return { ok: !/couldn't|could not|failed/i.test(`${r.outcome ?? ""}`), detail: `outcome "${r.outcome ?? ""}" · notice "${line ?? ""}"` };
    });
    let endedSeconds = null;
    await row("lincoln-ended", async () => {
      // Measured past the limit (by a minute), so a late end is still said with its time; it passes only within it.
      const ended = await waitSite(lincoln.url, isEnded, (REVOKE_LIMIT_S + 60) * 1000);
      if (isEnded(ended.state)) endedSeconds = secs(revokedAt);
      const within = endedSeconds !== null && endedSeconds <= REVOKE_LIMIT_S;
      return { ok: within, detail: `${endedSeconds !== null ? `Access ended ${endedSeconds} s after Revoke` : `not ended: ${siteSummary(ended.state)}`} (limit ${REVOKE_LIMIT_S} s)` };
    });
    await span("span-revoke-ended", "REVOKE", endedSeconds);
    let toldSeconds = null;
    await row("lincoln-told", async () => {
      await phones.student.hcp.toList();
      let line = null;
      for (const until = Date.now() + 240000; Date.now() < until && !TOLD.test(line ?? ""); await sleep(2000)) line = await phones.student.hcp.noticeLine(lincoln.name);
      if (TOLD.test(line ?? "") && revokedAt) toldSeconds = secs(revokedAt);
      return { ok: TOLD.test(line ?? ""), detail: `"${line ?? "no notice line"}"${toldSeconds !== null ? ` after ${toldSeconds} s` : ""}` };
    });
    await span("span-revoke-told", "TOLD", toldSeconds);
    await row("lincoln-read-again-not-sent", async () => {
      const before = await siteState(lincoln.url);
      await press(lincoln.url, "/ask-again");
      const after = await siteState(lincoln.url);
      const added = (after.refused?.length ?? 0) - (before.refused?.length ?? 0);
      return { ok: isEnded(after) && added === 1 && (after.reads ?? 0) === (before.reads ?? 0), detail: `phase ${after.phase} · not sent ${added} ("${after.refused?.at(-1)?.why ?? ""}") · reads ${before.reads ?? 0} → ${after.reads ?? 0}` };
    });
    await row("riverside-still-reads", async () => {
      const r = SCHOOLS.riverside;
      const before = await siteState(r.url);
      await press(r.url, "/read-again");
      const got = await waitSite(r.url, (s) => (s.reads ?? 0) > (before.reads ?? 0) && hasRead(s), 180000);
      return { ok: (got.state.reads ?? 0) > (before.reads ?? 0) && hasRead(got.state), detail: `reads ${before.reads ?? 0} → ${got.state.reads ?? 0} after ${got.seconds} s · ${siteSummary(got.state)}` };
    });
  });

  // ---- #1756: the screens the student phone logged in this run, read from logcat at the end
  await row("nav-log", () => {
    const error = noteNavLines(phones.student);
    if (error && !navSeen.size) return { ok: false, detail: `logcat not read: ${error}` };
    const v = navLogVerdict(navLinesOf([...navSeen].join("\n"), navSince));
    console.log(`NAV_LOG student ${v.screens.length ? `screens: ${v.screens.join(" | ")}` : "no [Nav] line"}`);
    return { ok: v.ok, detail: `${v.detail}${navSince === null ? " · every line in logcat (the phone's clock was not read)" : ""}` };
  });
}

/**
 * #1756's [Nav] lines on the student phone (`[Nav] <Stack> › <Screen>`), read from logcat (`-v epoch`, so nav-log
 * keeps only the lines since `navSince`, this run's start on the phone's clock) and kept, each logcat line once: read
 * after the school visits and again at the end. Resolves to the error's first line when logcat could not be read.
 */
const navSeen = new Set();
let navSince = null;
function noteNavLines(phone) {
  try {
    for (const l of adbOf(phone)("logcat", "-d", "-v", "epoch", "-e", "\\[Nav\\]").split("\n")) if (/\[Nav\] /.test(l)) navSeen.add(l.trim());
    return null;
  } catch (e) {
    return firstLine(e);
  }
}

/** A page source kept in the run's directory as evidence; a source not read ("") or not written is logged, not thrown. */
function saveSource(name, xml) {
  if (!xml) return log(`${name}: no page source read`);
  try {
    writeFileSync(runPath(name), xml);
  } catch (err) {
    log(`${name} not written: ${firstLine(err)}`);
  }
}

/**
 * Requests, opened as a person opens it with nothing waiting: My VTA, then Your agent's Requests row
 * (AgentRequestsRow; AI agents' own Requests row shows only while something waits). Its rows (requestRowsOf) read once
 * its list has loaded, then with the earlier ones scrolled into view and after a few scrolls on, merged by id. Then
 * Back out of Requests (only when it opened: Back on My VTA's own screen would leave the tab), and the home tabs.
 */
async function readRequests(phone) {
  const d = phone.d;
  let opened = false;
  try {
    await openMyVta(d, 30000);
    await scrollToTestId(d, "AgentRequestsRow", 8).catch(() => undefined);
    await tapTestId(d, "AgentRequestsRow", 15000);
    await waitForTestId(d, "Requests", 30000);
    opened = true;
    let xml = "";
    for (const until = Date.now() + 30000; Date.now() < until; await sleep(1000)) {
      xml = await page(phone);
      if (!xml.includes('id/RequestsLoading"')) break;
    }
    // The evidence, taken here while Requests is on screen (a failing row's own capture comes after the finally below
    // has left it, and showed the Contacts tab).
    saveSource("classroom-requests.xml", xml);
    await shot(d, "classroom-requests").catch(() => undefined);
    const reads = [requestRowsOf(xml)];
    const scrollable = "new UiScrollable(new UiSelector().scrollable(true))";
    await d.$(`android=${scrollable}.scrollIntoView(new UiSelector().resourceId(${JSON.stringify(`${P}RequestsEarlier`)}))`).catch(() => undefined);
    reads.push(requestRowsOf(await page(phone)));
    let last = "";
    for (let i = 0; i < 3; i++) {
      await d.$(`android=${scrollable}.scrollForward()`).catch(() => undefined);
      last = await page(phone);
      reads.push(requestRowsOf(last));
    }
    saveSource("classroom-requests-scrolled.xml", last);
    await shot(d, "classroom-requests-scrolled").catch(() => undefined);
    return mergeRows(...reads);
  } finally {
    if (opened) await d.back().catch(() => undefined);
    await tapTestId(d, "Contacts", 15000).catch(() => undefined);
  }
}

/**
 * Decline the waiting request (ux-requests-own-agent): Requests → its card (it opens the memory-access screen) → the
 * number context_query gave → Approve's screen read → Decline. Never Approve. `{ approve, declined }`.
 */
async function declineOwnRequest(phone, number) {
  const d = phone.d;
  const out = { approve: null, declined: false };
  try {
    await openMyVta(d, 30000);
    await scrollToTestId(d, "AgentRequestsRow", 8).catch(() => undefined);
    await tapTestId(d, "AgentRequestsRow", 15000);
    await waitForTestId(d, "Requests", 30000);
    await tapTestId(d, "MemoryAccessRequest", 30000);
    if (number) await phone.hcp.typeNumber(number);
    if ((await firstShown(d, ["HcpApprove", "HcpConnectEnd", "ConnectFailure"], 90000)) === "HcpApprove") {
      out.approve = approveScreenOf(await page(phone));
      await tapTestId(d, "HcpApproveDecline", 15000);
      for (const until = Date.now() + 30000; Date.now() < until && !out.declined; await sleep(1000)) out.declined = !(await existsTestId(d, "HcpApprove", 500));
    }
  } catch (err) {
    log(`student: the request was not declined: ${firstLine(err)}`);
  } finally {
    await cleanStart(phone).catch(() => undefined);
  }
  return out;
}

/** The driver's own cleanup on the phones and the Tutor (the leg's fin() does the community, the keys and the devices). */
async function cleanup() {
  log("== cleanup (driver)");
  const s = phones.student;
  if (s.d && isApproved(await siteState(SCHOOLS.riverside.url).catch(() => null))) {
    try {
      await s.hcp.openAgent(SCHOOLS.riverside.name);
      await s.hcp.revoke();
      const e = await waitSite(SCHOOLS.riverside.url, isEnded, 120000);
      console.log(`CLEANUP riverside revoked: ${isEnded(e.state) ? `ended after ${e.seconds} s` : siteSummary(e.state)}`);
    } catch (err) {
      console.log(`CLEANUP riverside revoke failed: ${firstLine(err)}`);
    }
  }
  if (s.d && ctx.agentDid !== null) {
    try {
      const d = s.d;
      await tapTestId(d, "MyAgent", 30000);
      await waitForTestId(d, "AgentList", 60000);
      const revoke = await d.$(`${TUTOR_CONNECTED}/following-sibling::*[@resource-id="${P}AgentRowRevoke"][1]`);
      if (await revoke.isExisting()) {
        await revoke.click();
        await tapTestId(d, "RevokeAgentConfirm", 15000);
        await s.hcp.ownerCheck(async () => !(await existsTestId(d, "RevokeAgentSheet", 300)), 60000, false);
        console.log(`CLEANUP ${TUTOR_NAME} unpaired on the phone (revoked)`);
      } else console.log(`CLEANUP ${TUTOR_NAME}: no Revoke on its row (already ended?)`);
    } catch (err) {
      console.log(`CLEANUP ${TUTOR_NAME} unpair failed: ${firstLine(err)}`);
    }
  }
  await stopChannel().catch(() => undefined);
  await stopRoomSession().catch(() => undefined);
  await stopServe().catch(() => undefined);
  await stopDaemon().catch(() => undefined);
}

let fatal = null;
try {
  await main();
} catch (err) {
  fatal = err;
  rows.fatal(err);
} finally {
  await cleanup().catch((err) => console.log(`CLEANUP failed: ${firstLine(err)}`));
  metrics.finishedAt = new Date().toISOString();
  writeFileSync(runPath("metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
  for (const l of metricLines(metrics)) console.log(l);
  for (const p of Object.values(phones)) await closePhone(p);
  stopAppium();
  rows.summary();
  process.exitCode = fatal ? 1 : rows.exitCode();
}
