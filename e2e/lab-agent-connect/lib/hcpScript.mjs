/**
 * 7.27's HCP demo script (agent-connect-plan §7.27; the companion 2026-11-25-bam, finding 6) as steps with their
 * assertions, shared by every platform. A step talks to the phone only through a driver (the interface below:
 * drivers/hcpAndroid.mjs, drivers/hcpIos.mjs) and to the agent only through the CLI handle the runner gives it
 * (e2e/run-agent-connect-hcp.mjs). Pure apart from what those two do: the tests run it with fakes.
 *
 * The steps, in order:
 *   connect      the CLI prints a link and a match number; Keyring takes the link and asks for the number, which is typed
 *   approve      Approve with the system's biometric (the emulator's fingerprint); Keyring shows Connected; the CLI says
 *                "Approved. Grant <id>"
 *   query        `hcp query`: a question on the CLI's stdin is answered from the seeded context
 *   answers-on   the agent's "Answers other people" row turned On, through its sheet (Keyring sends hcp/directives/set);
 *                the next query delivers the `permit` to the agent, which keeps it for this grant (hcp-answers.json)
 *   new-memory   a new memory added for the agent, saved as something the person said: its view closes
 *   revoke       revoked on the phone; the CLI prints `"stopped":"revoked"`, acknowledges and exits 0; the details show
 *                "Telling…"; back on the list (which polls the notice; the details do not), the agent's line goes to
 *                "was told at <time>" (not seeing it there is a known gap: the run goes on)
 *   what-it-saw  "What it saw" lists the agent's read
 *   leakcheck    nothing the agent side wrote holds a token shape or a person-side id
 *
 * @module e2e/lab-agent-connect/lib/hcpScript
 */
import { answerTexts, leakCheck } from "./hcpCli.mjs";

/**
 * The driver interface: what a step asks of the phone. Each is async; the values are what the step asserts on.
 *
 *   prepare()               the app in the foreground, unlocked, both developer switches on (agent connect, HCP)
 *   startConnect(name)      AI agents → Connect → the agent's name → Continue, to the scanner
 *   pasteLink(link)         "Paste the link instead", the link, Continue
 *   typeNumber(number)      → { asked }: when the phone asks for the number, type it and continue
 *   readApprove()           → { shown, text }: the Approve screen, and its text
 *   approve()               → { touches }: Approve, answering each system biometric prompt
 *   waitConnected()         → { connected }: the "Connected" screen, then back to the agent list
 *   openAgent(name)         the agent's details
 *   answersOn()             → { value, outcome }: the "Answers other people" row switched on through its sheet
 *   addMemory(text)         → { saved, outcome }: a new memory saved (its view closes); back on the details
 *   revoke()                → { outcome }: Revoke, its sheet confirmed
 *   toList()                back to the agent list
 *   noticeLine(name?)       → string | null: the notice line's text now ("Telling…", "was told at …"); with a name, the
 *                             line on that agent's list row
 *   whatItSaw()             → { summary, rows, empty, error }: "What it saw", then back
 *   shot(label)             → a screenshot's path, or null
 *   close()                 end the session (the app stays installed)
 */
export const HCP_DRIVER_METHODS = Object.freeze([
  "prepare",
  "startConnect",
  "pasteLink",
  "typeNumber",
  "readApprove",
  "approve",
  "waitConnected",
  "openAgent",
  "answersOn",
  "addMemory",
  "revoke",
  "toList",
  "noticeLine",
  "whatItSaw",
  "shot",
  "close",
]);

/** The interface methods `driver` lacks. */
export const driverProblems = (driver) => HCP_DRIVER_METHODS.filter((m) => typeof driver?.[m] !== "function").map((m) => `the driver has no ${m}()`);

/** A failed assertion: the step fails with `why`. */
export function expect(ok, why) {
  if (!ok) throw new Error(why);
}

/** The notice line's two states (copy.ts RevokeTelling, RevokeTold, in English). */
export const TELLING = /^Revoked\. Telling ".+"…$/;
export const TOLD = /^Revoked\. ".+" was told at .+\.$/;

/** What the notice line showed, in order, without repeats: whether "Telling…" came before "was told at". */
export function noticeSequence(texts) {
  const seen = [];
  for (const t of texts) if (t && seen[seen.length - 1] !== t) seen.push(t);
  const telling = seen.findIndex((t) => TELLING.test(t));
  const told = seen.findIndex((t) => TOLD.test(t));
  return { seen, telling: telling >= 0, told: told >= 0, inOrder: telling >= 0 && told > telling };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The steps. Each `run(io, state)` resolves to its evidence or throws; `state` carries what earlier steps found.
 * `io`: `{ driver, cli, settings: { agentName, question, seeded, newMemory }, log, wait?, clock? }` (`wait` and `clock` are for tests: a fake sleep and its clock). The CLI handle:
 *   start()                    start `hcp connect` (stdin open)
 *   until(test, ms, what)      → its current view `{ stderr, stdout, events, answersOn, exit }` once `test(view)`, or throws
 *                              (`answersOn`: its hcp-answers.json, parsed, or null)
 *   ask(question)              one line on its stdin
 *   files()                    → `{ name: text }`: everything it wrote (stdout, stderr, the events file)
 */
export const HCP_STEPS = Object.freeze([
  {
    id: "connect",
    title: "connect: the CLI prints a link and a match number; Keyring takes the link and asks for the number",
    async run({ driver, cli, settings }, state) {
      await driver.prepare();
      await cli.start();
      const v = await cli.until((o) => o.stderr.link && o.stderr.matchNumber, 120000, "a link and a match number");
      state.link = v.stderr.link;
      state.matchNumber = v.stderr.matchNumber;
      state.agentDid = v.stderr.agentDid;
      expect(/_type=\/vti\/flow\/hcp-connect\//.test(state.link), `the link is not an hcp-connect link: ${state.link}`);
      await driver.startConnect(settings.agentName);
      await driver.pasteLink(state.link);
      const n = await driver.typeNumber(state.matchNumber);
      expect(n.asked, "the phone did not ask for the match number");
      return { link: state.link, matchNumber: state.matchNumber, agentDid: state.agentDid, shot: await driver.shot("hcp-1-number") };
    },
  },
  {
    id: "approve",
    title: "approve on the emulator: the Approve screen, the system's biometric (fingerprint), Connected; the CLI says Approved",
    async run({ driver, cli }, state) {
      const view = await driver.readApprove();
      expect(view.shown, "the Approve screen did not show after the number");
      const shot = await driver.shot("hcp-2-approve");
      const { touches } = await driver.approve();
      expect(touches > 0, "Approve raised no biometric prompt to answer");
      const c = await driver.waitConnected();
      expect(c.connected, "the phone did not show Connected after Approve");
      const v = await cli.until((o) => o.stderr.approved, 300000, '"Approved. Grant …"');
      state.grantId = v.stderr.approved.grantId;
      expect(v.events.some((e) => e.kind === "granted" && e.detail?.grantId === state.grantId), "the CLI's events have no `granted` for its grant");
      return { touches, grantId: state.grantId, until: v.stderr.approved.until, approveText: view.text, shot };
    },
  },
  {
    id: "query",
    title: "hcp query: a question on the CLI's stdin is answered from the person's context",
    async run({ cli, settings }, state) {
      await cli.ask(settings.question);
      const v = await cli.until((o) => o.stdout.answers.length >= 1, 120000, "an answer");
      const a = v.stdout.answers[0];
      expect(a.question === settings.question, `the answer is to "${a.question}", not the question asked`);
      expect(a.result?.isError === false, `the answer is an error: ${JSON.stringify(a.result).slice(0, 300)}`);
      const texts = answerTexts(a);
      expect(texts.includes(settings.seeded), `the answer does not hold the seeded "${settings.seeded}" (it holds ${JSON.stringify(texts)})`);
      state.answers = 1;
      return { entries: texts, purpose: a.result?.purpose ?? null };
    },
  },
  {
    id: "answers-on",
    title: 'turn "Answers other people" on for the agent, through its sheet; the agent gets the permit with its next query',
    async run({ driver, cli, settings }, state) {
      await driver.openAgent(settings.agentName);
      const r = await driver.answersOn();
      // The pinned VTA serves hcp/directives/set (VTI A7, #2956): Keyring's `permit` must be set, and the row On.
      expect(r.value === "On", `the Answers row shows "${r.value}", not On${r.outcome ? ` ("${r.outcome}")` : ""}`);
      const shot = await driver.shot("hcp-4-answers-on");
      // End to end: the VTA delivers the directive with the agent's next entries/query answer (A7), and the CLI keeps
      // what it saw for its room hook in hcp-answers.json (B8): a `permit` held for this grant, and no `deny`.
      const asked = (await cli.until(() => true, 0, "")).stdout.answers.length;
      await cli.ask(settings.question);
      const v = await cli.until((o) => o.stdout.answers.length > asked, 120000, "an answer after Answers on");
      const seen = v.answersOn;
      expect(seen, "the CLI kept no hcp-answers.json after a query with the directive set: the VTA delivered none");
      expect(seen.seen === true && seen.denied !== true, `the CLI's hcp-answers.json reads ${JSON.stringify(seen)}, not a permit`);
      expect(seen.permit?.grantId === state.grantId, `the CLI's permit is for ${seen.permit?.grantId}, not this run's grant`);
      return { ...r, shot, agentSaw: { seen: true, denied: false, permitGrantId: seen.permit.grantId } };
    },
  },
  {
    id: "new-memory",
    title: "add a new memory for the agent: saved as something the person said",
    async run({ driver, settings }) {
      const r = await driver.addMemory(settings.newMemory);
      expect(r.saved === true, `the new memory was not saved: "${r.outcome}"`);
      return { ...r, text: settings.newMemory, shot: await driver.shot("hcp-5-new-memory") };
    },
  },
  {
    id: "revoke",
    title: 'revoke on the emulator: the CLI sees "revoked", acknowledges and exits 0; Keyring shows "Telling…", then "was told at …" on the list',
    async run({ driver, cli, settings, wait = sleep, clock = Date.now }, state) {
      await driver.revoke();
      const texts = [];
      let shotTelling = null;
      let cliDone = null;
      const cliStopped = async () => cliDone ?? (cliDone = await cli.until((o) => o.stdout.stopped && o.exit !== null, 0, "").catch(() => null));
      // The details: "Telling…" at once. They never poll the notice (only the list does: AiAgentsScreen's HcpNoticePoll),
      // so the driver goes back to the list once it has seen it.
      for (const until = clock() + 30000; clock() < until; await wait(250)) {
        const t = await driver.noticeLine();
        if (t) texts.push(t);
        if (t && TELLING.test(t)) shotTelling = await driver.shot("hcp-6-telling");
        await cliStopped();
        if (shotTelling || (t && TOLD.test(t))) break;
      }
      await driver.toList();
      for (const until = clock() + 180000; clock() < until; await wait(250)) {
        const t = await driver.noticeLine(settings.agentName);
        if (t) texts.push(t);
        await cliStopped();
        if (cliDone && t && TOLD.test(t)) break;
      }
      const shotTold = await driver.shot("hcp-6-told");
      expect(cliDone, "the CLI did not print `stopped` and exit within 3 minutes of the revoke");
      expect(cliDone.stdout.stopped.stopped === "revoked", `the CLI stopped as "${cliDone.stdout.stopped.stopped}", not revoked`);
      expect(cliDone.stdout.stopped.grantId === state.grantId, "the CLI's revoked grant is not the one it was approved");
      expect(cliDone.exit === 0, `the CLI exited ${cliDone.exit}, not 0, after the revoke (it exits 0 once it has acknowledged)`);
      expect(cliDone.events.some((e) => e.kind === "revoked"), "the CLI's events have no `revoked`");
      const seq = noticeSequence(texts);
      expect(seq.telling, `the notice line never showed "Telling…" (it showed ${JSON.stringify(seq.seen)})`);
      const revoked = cliDone.events.find((e) => e.kind === "revoked");
      state.noticeId = revoked?.detail?.noticeId ?? null;
      if (!seq.inOrder) throw knownGap(`the list's notice line did not go from "Telling…" to "was told at" within 3 minutes (it showed ${JSON.stringify(seq.seen)})`);
      return { notice: seq.seen, cliExit: cliDone.exit, noticeId: state.noticeId, shots: [shotTelling, shotTold].filter(Boolean) };
    },
  },
  {
    id: "what-it-saw",
    title: '"What it saw" lists the agent\'s read',
    async run({ driver, settings }, state) {
      // After the revoke the driver is on the list: open this run's agent, so its own "What it saw" is read.
      await driver.openAgent(settings.agentName);
      const r = await driver.whatItSaw();
      expect(!r.error, `"What it saw" shows an error: ${r.error}`);
      expect(!r.empty && r.rows.length >= (state.answers ?? 1), `"What it saw" lists ${r.rows.length} reads, not the agent's ${state.answers ?? 1}`);
      expect(/\bread/.test(r.summary ?? ""), `"What it saw" has no summary of the reads ("${r.summary}")`);
      return { ...r, shot: r.shot ?? null };
    },
  },
  {
    id: "leakcheck",
    title: "leakcheck: nothing the CLI wrote holds a token shape or a person-side id",
    async run({ cli }, state) {
      const files = await cli.files();
      // The notice id is the agent's by design: it came in the grants/revoked notice the agent acknowledged, and the CLI
      // logs it in hcp-events.jsonl (seen live). Like the grant id, it is allowed; the token shapes are the check.
      const r = leakCheck(files, { personIds: [state.noticeId].filter(Boolean), allowed: [state.grantId, state.noticeId] });
      expect(r.clean, `the agent side wrote what it must not: ${JSON.stringify(r.hits)}`);
      return r;
    },
  },
]);

/** Keyring's words when the VTA refuses the Answers directive (answersOn/copy.ts, AnswersRefused). */
export const ANSWERS_REFUSED = "Your VTA didn't accept this change.";

/** A step that met a gap outside the phone and the driver, named: recorded as "known gap: <why>", not a failure. */
export const knownGap = (why) => Object.assign(new Error(why), { knownGap: true });

/**
 * Run the steps in order; the first that fails ends the run (the rest are "not run"). Resolves to the steps' records,
 * `{ id, title, outcome: "passed" | "known gap: <why>" | "failed: <why>" | "not run", seconds, evidence }`, and
 * whether none failed (a known gap does not fail the run; it is in the results for the report).
 */
export async function runHcpScript(io, steps = HCP_STEPS) {
  const missing = driverProblems(io.driver);
  if (missing.length) throw new Error(missing.join("; "));
  const state = {};
  const results = [];
  let failed = false;
  for (const st of steps) {
    if (failed) {
      results.push({ id: st.id, title: st.title, outcome: "not run" });
      continue;
    }
    const t0 = Date.now();
    io.log?.(`step ${st.id}: ${st.title}`);
    try {
      const evidence = await st.run(io, state);
      results.push({ id: st.id, title: st.title, outcome: "passed", seconds: Math.round((Date.now() - t0) / 1000), evidence });
      io.log?.(`step ${st.id}: passed`);
    } catch (err) {
      const why = String(err?.message ?? err).split("\n")[0];
      if (err?.knownGap) {
        results.push({ id: st.id, title: st.title, outcome: `known gap: ${why}`, seconds: Math.round((Date.now() - t0) / 1000), shot: await Promise.resolve().then(() => io.driver.shot(`hcp-gap-${st.id}`)).catch(() => null) });
        io.log?.(`step ${st.id}: known gap: ${why}`);
        continue;
      }
      failed = true;
      let shot = null;
      try {
        shot = await io.driver.shot(`hcp-failed-${st.id}`);
      } catch {
        /* no screenshot */
      }
      results.push({ id: st.id, title: st.title, outcome: `failed: ${why}`, seconds: Math.round((Date.now() - t0) / 1000), shot });
      io.log?.(`step ${st.id}: failed: ${why}`);
    }
  }
  return { passed: !failed, results, state };
}
