/**
 * The effects the leg's steps name (leg.mjs, `effect`), for run.mjs. Each is `(step, ctx, tools)`, where `tools` is
 * run.mjs's `{ log, runCmd, track, settings, repo }`; each resolves to nothing (ok) or `{ skipped }`, or throws
 * (failed). `runCmd` resolves to `{ stdout, status }`; a child an effect spawns itself goes to `track`, so a stop
 * reaches it.
 *
 * @module e2e/lab-agent-connect/lib/legRun
 */
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import { companionName, initialsOf, nextReviewRow, reviewIndexRow, runCompanion, shotsFolder, walkRows } from "./companion.mjs";
import { chatOutcome, introductionPath, mcpHello, pluginEnv, readServe } from "./chat.mjs";
import { authWindowIn, pinCommands, touchCommands } from "./fingerprint.mjs";
import { grantAdmin } from "./grant.mjs";
import { companionDir, phoneInputProblems, pluginPinProblems } from "./leg.mjs";
import { p1Problems, parseStackEnv, roomsProblems, stackProblems } from "./p1.mjs";
import { isFarm } from "./target.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Run the link step's prep-link-lab-vta.mjs (st.cmds[0]) into link.log; when it writes GRANT_DIR/temp-did.txt, call
 * `grant(subject)`, then write GRANT_DIR/granted for it to go on (unless `grant` returns false). `limitMs` ends it (TERM to its group) when set;
 * `tick()` runs every 2 s while it runs.
 */
async function linkAndGrant(st, ctx, { log, track }, grant, { limitMs = 0, tick } = {}) {
  const env = st.env(ctx);
  mkdirSync(env.GRANT_DIR, { recursive: true });
  const out = createWriteStream(join(ctx.runDir, "link.log"));
  const [c] = st.cmds;
  log(`$ ${c.cmd} ${c.args.join(" ")} (output in link.log)`);
  const p = track(spawn(c.cmd, c.args, { cwd: c.cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true }), { group: true });
  p.stdout.pipe(out);
  p.stderr.pipe(out);
  const exited = new Promise((r) => p.on("exit", (code) => r(code)));
  let code = null;
  let granted = false;
  const tempFile = join(env.GRANT_DIR, "temp-did.txt");
  const deadline = limitMs ? Date.now() + limitMs : Infinity;
  while (code === null) {
    code = await Promise.race([exited, sleep(2000).then(() => null)]);
    if (code === null && tick) await tick();
    if (code === null && Date.now() > deadline) {
      try {
        process.kill(-p.pid, "SIGTERM");
      } catch {
        /* gone already */
      }
      out.end();
      throw new Error(`prep-link-lab-vta.mjs did not finish in ${Math.round(limitMs / 60000)} min (see link.log)`);
    }
    if (code === null && !granted && existsSync(tempFile)) {
      // `grant` returns false when someone else grants and writes `granted` (a Farm runner's operator).
      if ((await grant(readFileSync(tempFile, "utf8").trim())) !== false) writeFileSync(join(env.GRANT_DIR, "granted"), `${new Date().toISOString()}\n`);
      granted = true;
    }
  }
  out.end();
  if (code !== 0) throw new Error(`prep-link-lab-vta.mjs exited ${code} (see link.log)`);
  if (!granted) log("the phone linked without asking for a grant (a link already granted)");
}

export const effects = {
  /**
   * The chat row (chat.mjs): the plugin's own `serve` in the pairing's home, spoken to as an MCP client does; it passes
   * once the plugin has taken Keyring's introduction from the declared granter, within settings.chat.waitMin. None in
   * that time is a known gap while Keyring's sender (#1298) is unmerged. `serve` is stopped at the end, whatever happened.
   */
  async chatServe(_st, ctx, { log, track, settings: s }) {
    const home = join(ctx.runDir, "plugin-home");
    const waitMin = s.chat.waitMin;
    const serveLog = createWriteStream(join(ctx.runDir, "serve.log"));
    log(`$ ${s.plugin.bin} serve (in ${home}; its log in serve.log)`);
    const p = track(spawn(s.plugin.bin, ["serve"], { env: pluginEnv(home), stdio: ["pipe", "pipe", "pipe"], detached: true }), { group: true });
    let out = "";
    let exited = null;
    p.on("error", (err) => {
      exited = `error: ${err.message}`;
    });
    p.on("exit", (code, sig) => {
      exited = code ?? sig;
      serveLog.end();
    });
    p.stdin.on("error", () => undefined);
    p.stdout.on("data", (c) => {
      out += c.toString();
    });
    p.stderr.pipe(serveLog);
    try {
      p.stdin.write(mcpHello());
      for (const until = Date.now() + 30000; !readServe(out).initialized && exited === null && Date.now() < until; ) await sleep(500);
      const { initialized } = readServe(out);
      let introduced = false;
      if (initialized)
        for (const until = Date.now() + waitMin * 60000; exited === null && Date.now() < until; await sleep(2000))
          if (existsSync(introductionPath(home))) {
            introduced = true;
            break;
          }
      if (initialized && !introduced && exited !== null) throw new Error(`the plugin's serve stopped (${exited}) before it took an introduction (see serve.log)`);
      const r = chatOutcome({ initialized, introduced, granter: ctx.pair?.granterDid, waitMin });
      ctx.chat = { ...r, channelEvents: readServe(out).channel.length };
      if (r.failed) throw new Error(`${r.failed} (see serve.log)`);
      if (r.skipped) return { skipped: r.skipped };
      log(r.ok);
      return undefined;
    } finally {
      p.stdin.end();
      if (exited === null)
        try {
          process.kill(-p.pid, "SIGTERM");
        } catch {
          /* gone already */
        }
    }
  },

  /** Refuse the phone's steps without a Test build or the lab's https hosts. */
  async phoneInputs(_st, _ctx, { settings }) {
    const p = phoneInputProblems(settings, existsSync);
    if (p.length) throw new Error(p.join("; "));
  },

  /**
   * The plugin checkout at the pin: cloned and checked out when absent; refused, never moved or cleaned, when at
   * another commit or with local changes.
   */
  async pluginCheckout(st, _ctx, { settings, runCmd }) {
    const pl = settings.plugin;
    if (!existsSync(pl.src)) for (const c of st.cmds) await runCmd(c);
    const commit = (await runCmd({ cmd: "git", args: ["-C", pl.src, "rev-parse", "HEAD"] })).stdout.trim();
    const changes = (await runCmd({ cmd: "git", args: ["-C", pl.src, "status", "--porcelain"] })).stdout;
    const p = pluginPinProblems(pl, { exists: true, commit, changes });
    if (p.length) throw new Error(p.join("; "));
  },

  /**
   * Link the phone: prep-link-lab-vta.mjs onboards and links by the VTA's address, writes the phone's temporary key to
   * GRANT_DIR/temp-did.txt and waits for GRANT_DIR/granted. Meanwhile this grants that key as ref-25's administrator
   * at the lab VTA's loopback URL (grant.mjs), then writes `granted`. On a farm target nothing here grants: the log
   * names the key for the runner's operator, who grants it and creates `granted` (target.mjs).
   */
  async linkPhone(st, ctx, { log, repo, settings, track = (p) => p }) {
    await linkAndGrant(st, ctx, { log, track }, async (subject) => {
      if (isFarm(settings)) {
        // A Farm runner has no administrator seed here: its operator grants the key, under the plan owner's approval
        // of the writes, and then creates the `granted` file the link waits for (20 minutes).
        log(
          `the runner ${settings.target.runner}'s operator grants the phone's key ${subject} on its VTA ${settings.target.vtaDid}` +
            ` (writes approved: ${settings.target.writesApproved}); then: touch ${join(st.env(ctx).GRANT_DIR, "granted")}`,
        );
        return false;
      }
      log(`granting the phone's key ${subject} as ref-25's administrator (declared lab deviation)`);
      await grantAdmin({ repo, baseUrl: ctx.vtaBaseUrl, vtaDid: ctx.vtaDid, adminSeedFile: ctx.adminSeedFile, subject });
    });
  },

  /**
   * The HCP phase's link (lib/hcp.mjs): as `linkPhone`, against the HCP stack's VTA, the phone's temporary key granted
   * by `hcp/stack.mjs grant` (st.cmds[1], its last argument replaced by the key). At most 20 minutes. When
   * Keyring moves to its own key it asks for the owner (the system's "Authenticate to retrieve secret"), which
   * prep-link-lab-vta.mjs does not answer: this answers it as a person would, with the device PIN or the emulator's
   * fingerprint (settings.emulator.promptAnswer).
   */
  async hcpLinkPhone(st, ctx, { log, runCmd, track = (p) => p, settings: s }) {
    if (!st.env(ctx).VTA_DID) throw new Error("no HCP VTA DID: hcp-stack-up did not read hcp.env");
    const g = st.cmds[1];
    // Straight to adb, not runCmd: a dumpsys every 2 s would fill lab.log.
    const adb = async (...a) => spawnSync("adb", a, { encoding: "utf8", timeout: 30000 }).stdout ?? "";
    let touches = 0;
    const tick = async () => {
      if (!authWindowIn(await adb("-s", s.emulator.serial, "shell", "dumpsys", "window", "windows"))) return;
      await sleep(1500);
      const pa = s.emulator.promptAnswer;
      if (pa?.mode === "pin") {
        // The device PIN first (lib/fingerprint.mjs, pinCommands: the fingerprint can fail on a cold boot).
        for (const c of pinCommands(s.emulator.serial, s.emulator.pin, pa.usePinAt)) {
          await adb(...c);
          await sleep(1500);
        }
        await sleep(2000);
        if (!authWindowIn(await adb("-s", s.emulator.serial, "shell", "dumpsys", "window", "windows"))) {
          log(`answered the system's owner prompt with the device PIN (${++touches})`);
          return;
        }
        log("the system's prompt is still up after the device PIN: touching the fingerprint");
      }
      const [touch, lift] = touchCommands(s.emulator.serial, s.emulator.fingerprint);
      await adb(...touch);
      await sleep(800);
      await adb(...lift);
      log(`touched fingerprint ${s.emulator.fingerprint} at the system's biometric prompt (${++touches})`);
    };
    await linkAndGrant(
      st,
      ctx,
      { log, track },
      async (subject) => {
        if (!/^did:[a-z0-9]+:\S+$/.test(subject)) throw new Error(`the phone's temporary key is not a DID: ${subject}`);
        log(`granting the phone's key ${subject} with stack.mjs grant (an unrestricted admin entry)`);
        ctx.hcpPhoneTempDid = subject;
        await runCmd({ ...g, args: [...g.args.slice(0, -1), subject], timeoutMin: 5 });
      },
      { limitMs: 20 * 60000, tick },
    );
  },

  /**
   * The dated run companion from the walk's rows (companion.mjs), its screenshots copied into a folder beside it, and
   * the review-index row printed for whoever commits it. A walk that stopped is recorded, then fails the step.
   */
  async companion(_st, ctx, { log, runCmd, settings: s, repo }) {
    const walkFile = join(ctx.runDir, "agent-connect-walk-android.json");
    if (!existsSync(walkFile)) throw new Error(`the walk wrote no rows (${walkFile})`);
    const walk = JSON.parse(readFileSync(walkFile, "utf8"));
    const pairFile = join(ctx.runDir, "pair-result.json");
    const pair = ctx.pair ?? (existsSync(pairFile) ? JSON.parse(readFileSync(pairFile, "utf8")) : null);
    let initials = s.companion.initials;
    if (!initials) {
      try {
        initials = initialsOf((await runCmd({ cmd: "git", args: ["-C", repo, "config", "user.name"] })).stdout.trim());
      } catch {
        initials = "";
      }
    }
    if (!initials) throw new Error("no initials to name the companion by: set LAB_RUN_INITIALS or git's user.name");
    const dir = companionDir(s, ctx.runDir);
    mkdirSync(dir, { recursive: true });
    const date = new Date().toISOString().slice(0, 10);
    const file = companionName(date, initials, readdirSync(dir));
    const folder = shotsFolder(file);
    const rows = walkRows(walk.plan, walk.results);
    const shots = new Map();
    for (const r of rows) {
      if (!r.screenshot || !existsSync(r.screenshot)) continue;
      mkdirSync(join(dir, folder), { recursive: true });
      copyFileSync(r.screenshot, join(dir, folder, basename(r.screenshot)));
      shots.set(r.id, `./${folder}/${basename(r.screenshot)}`);
    }
    const run = {
      date,
      runId: basename(ctx.runDir),
      target: s.target,
      farmVersions: ctx.farmVersions ?? null,
      pins: { vta: s.vta, mediator: s.mediator, plugin: s.plugin },
      lab: { vtaDid: ctx.vtaDid, mediatorDid: ctx.mediatorDid },
      emulator: s.emulator,
      app: s.app,
      pair,
      rows,
      walkFatal: walk.fatal ?? null,
      shots: (r) => shots.get(r.id) ?? "",
    };
    writeFileSync(join(dir, file), runCompanion(run));
    const planFile = join(repo, "docs", "plans", "agent-connect-plan.md");
    const rev = nextReviewRow(existsSync(planFile) ? readFileSync(planFile, "utf8") : "");
    log(`run companion: ${join(dir, file)}${shots.size ? `, ${shots.size} screenshot(s) in ${folder}/` : ""}`);
    log(`add this row to the plan's section 12 in the same commit:\n${reviewIndexRow(rev, file, run)}`);
    if (walk.fatal) throw new Error(`the walk stopped: ${walk.fatal} (the companion records it)`);
  },

  /** The P1 hook, on: the stack is the community LAB_COMMUNITY names, the lab's own, and healthy. */
  async p1Stack(st, _ctx, { runCmd, settings: s }) {
    const p = p1Problems(s.p1, homedir());
    if (p.length) throw new Error(p.join("; "));
    const envFile = join(s.p1.stackDir, "stack.env");
    if (!existsSync(envFile)) throw new Error(`no ${envFile}: run the stack's up.sh and community-setup.sh first`);
    const sp = stackProblems(s.p1, parseStackEnv(readFileSync(envFile, "utf8")), s.farm);
    if (sp.length) throw new Error(sp.join("; "));
    for (const c of st.cmds) await runCmd(c);
  },

  /**
   * The P1 hook's rooms: rooms-setup.sh at the terminal, its questions (the admin's passkey gesture) answered there,
   * its output also in the log; then rooms.json, handed to the walk as `ctx.community`.
   */
  async p1Rooms(st, ctx, { log, settings: s, track = (p) => p }) {
    const [c] = st.cmds;
    log(`$ ${c.cmd} ${c.args.join(" ")} (at the terminal: a room it creates asks for the admin's passkey gesture)`);
    const code = await new Promise((resolve, reject) => {
      // In our process group (not detached): it reads the terminal, which a background group may not.
      const p = track(spawn(c.cmd, c.args, { cwd: c.cwd, env: { ...process.env, ...c.env }, stdio: ["inherit", "pipe", "pipe"] }));
      const out = createWriteStream(join(ctx.runDir, "rooms-setup.log"));
      for (const [from, to] of [[p.stdout, process.stdout], [p.stderr, process.stderr]]) {
        from.on("data", (d) => {
          to.write(d);
          out.write(d);
        });
      }
      p.on("error", reject);
      p.on("exit", (n) => {
        out.end();
        resolve(n);
      });
    });
    if (code !== 0) throw new Error(`rooms-setup.sh exited ${code} (see rooms-setup.log)`);
    const file = join(s.p1.stackDir, "rooms.json");
    const rooms = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
    const p = roomsProblems(rooms, s.p1.community);
    if (p.length) throw new Error(p.join("; "));
    ctx.community = { vtcDid: s.p1.community, rooms: rooms.rooms };
    log(`the local lab community ${s.p1.community}: ${rooms.rooms.length} rooms; the walk walks its rows`);
  },
};
