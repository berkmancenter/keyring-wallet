/**
 * The effects the leg's steps name (leg.mjs, `effect`), for run.mjs. Each is `(step, ctx, tools)`, where `tools` is
 * run.mjs's `{ log, runCmd, settings, repo }`; each resolves to nothing (ok) or `{ skipped }`, or throws (failed).
 *
 * @module e2e/lab-agent-connect/lib/legRun
 */
import { spawn } from "node:child_process";
import { copyFileSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { companionName, initialsOf, nextReviewRow, reviewIndexRow, runCompanion, shotsFolder, walkRows } from "./companion.mjs";
import { grantAdmin } from "./grant.mjs";
import { companionDir, phoneInputProblems, pluginPinProblems } from "./leg.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const effects = {
  /** Refuse the phone's steps without a Test build or the lab's https hosts. */
  async phoneInputs(_st, _ctx, { settings }) {
    const p = phoneInputProblems(settings, existsSync);
    if (p.length) throw new Error(p.join("; "));
  },

  /** The plugin checkout at the pin: cloned and checked out when absent; refused, never moved, when elsewhere. */
  async pluginCheckout(st, _ctx, { settings, runCmd }) {
    const pl = settings.plugin;
    if (!existsSync(pl.src)) for (const c of st.cmds) runCmd(c);
    const commit = runCmd({ cmd: "git", args: ["-C", pl.src, "rev-parse", "HEAD"] }).stdout.trim();
    const p = pluginPinProblems(pl, { exists: true, commit });
    if (p.length) throw new Error(p.join("; "));
  },

  /**
   * Link the phone: prep-link-lab-vta.mjs onboards and links by the VTA's address, writes the phone's temporary key to
   * GRANT_DIR/temp-did.txt and waits for GRANT_DIR/granted. Meanwhile this grants that key as ref-25's administrator
   * at the lab VTA's loopback URL (grant.mjs), then writes `granted`.
   */
  async linkPhone(st, ctx, { log, repo }) {
    const env = st.env(ctx);
    mkdirSync(env.GRANT_DIR, { recursive: true });
    const out = createWriteStream(join(ctx.runDir, "link.log"));
    const [c] = st.cmds;
    log(`$ ${c.cmd} ${c.args.join(" ")} (output in link.log)`);
    const p = spawn(c.cmd, c.args, { cwd: c.cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout.pipe(out);
    p.stderr.pipe(out);
    const exited = new Promise((r) => p.on("exit", (code) => r(code)));
    let code = null;
    let granted = false;
    const tempFile = join(env.GRANT_DIR, "temp-did.txt");
    while (code === null) {
      code = await Promise.race([exited, sleep(2000).then(() => null)]);
      if (code === null && !granted && existsSync(tempFile)) {
        const subject = readFileSync(tempFile, "utf8").trim();
        log(`granting the phone's key ${subject} as ref-25's administrator (declared lab deviation)`);
        await grantAdmin({ repo, baseUrl: ctx.vtaBaseUrl, vtaDid: ctx.vtaDid, adminSeedFile: ctx.adminSeedFile, subject });
        writeFileSync(join(env.GRANT_DIR, "granted"), `${new Date().toISOString()}\n`);
        granted = true;
      }
    }
    out.end();
    if (code !== 0) throw new Error(`prep-link-lab-vta.mjs exited ${code} (see link.log)`);
    if (!granted) log("the phone linked without asking for a grant (a link already granted)");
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
        initials = initialsOf(runCmd({ cmd: "git", args: ["-C", repo, "config", "user.name"] }).stdout.trim());
      } catch {
        initials = "";
      }
    }
    if (!initials) throw new Error("no initials to name the companion by: set LAB_RUN_INITIALS or git's user.name");
    const dir = companionDir(s, repo);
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
};
