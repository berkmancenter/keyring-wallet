/**
 * The effects the leg's steps name (leg.mjs, `effect`), for run.mjs. Each is `(step, ctx, tools)`, where `tools` is
 * run.mjs's `{ log, runCmd, settings, repo }`; each resolves to nothing (ok) or `{ skipped }`, or throws (failed).
 *
 * @module e2e/lab-agent-connect/lib/legRun
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { grantAdmin } from "./grant.mjs";
import { phoneInputProblems, pluginPinProblems } from "./leg.mjs";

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
};
