// The demo reset script (demo-reset/demo-reset.sh), run for real in a temporary HOME: a fake plugin, fake school sites
// on free ports (never 8788/8789, which the leg uses), a fake `pnm` that records any call. Nothing outside the temporary
// folder is read or changed, and only the processes this file starts are counted or stopped (DEMO_MATCH_BIN_PATH).
//
// macOS only, as the script is (`date -j`, `stat -f`, `plutil`, `lsof`): skipped elsewhere, which says so.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { get } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "demo-reset", "demo-reset.sh");
const SKIP = process.platform !== "darwin" && "the reset script is macOS bash (date -j, stat -f, plutil, lsof)";

// Strings that must never appear in anything the script prints.
const SECRET_TOKEN = "SECRET-TOKEN-7f3k9q";
const SECRET_KEY = "SECRET-KEY-z6MkTest";

/** Two ports nothing listens on now, neither of the leg's. */
async function freePorts(n) {
  const ports = [];
  while (ports.length < n) {
    const port = await new Promise((resolve, reject) => {
      const s = createServer();
      s.once("error", reject);
      s.listen(0, "127.0.0.1", () => {
        const { port: p } = s.address();
        s.close(() => resolve(p));
      });
    });
    if (port !== 8788 && port !== 8789 && !ports.includes(port)) ports.push(port);
  }
  return ports;
}

/** Every path under `root` with its size and mtime: what "changes nothing" is measured against. */
function snapshot(root) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      const s = statSync(p);
      out.push(`${p} ${s.isDirectory() ? "d" : s.size} ${s.mtimeMs}`);
      if (s.isDirectory()) walk(p);
    }
  };
  walk(root);
  return out;
}

/** The files under `root`, as paths relative to it. */
function filesUnder(root) {
  const out = [];
  const walk = (d, rel) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p, join(rel, name));
      else out.push(join(rel, name));
    }
  };
  if (existsSync(root)) walk(root, "");
  return out.sort();
}

let T; // the temporary world
let env;
let lincoln;
let riverside;
const started = []; // pids this file started (fake Tutor processes)

function run(...args) {
  const r = spawnSync("/bin/bash", [SCRIPT, ...args], { env, encoding: "utf8", timeout: 60_000 });
  const out = `${r.stdout}${r.stderr}`;
  // Nothing the script prints may carry a key or a token, in any mode.
  assert.ok(!out.includes(SECRET_TOKEN) && !out.includes(SECRET_KEY), `a secret was printed:\n${out}`);
  return { code: r.status, out };
}

/** A fake Tutor process whose command reads as `<plugin path> <words>`, as `ps` shows the real one. */
function tutor(words) {
  const p = spawn("/bin/bash", ["-c", `exec -a '${env.DEMO_PLUGIN} ${words}' /bin/sleep 300`], {
    stdio: "ignore",
    detached: true,
  });
  started.push(p.pid);
  return p.pid;
}

function stop(pid) {
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    /* gone */
  }
}

/** The pids the reset recorded for the sites it started, in every run folder. */
function sitePids() {
  const runs = env.DEMO_RUNS;
  if (!existsSync(runs)) return [];
  return readdirSync(runs)
    .filter((d) => existsSync(join(runs, d, "sites.pids")))
    .flatMap((d) =>
      readFileSync(join(runs, d, "sites.pids"), "utf8")
        .trim()
        .split("\n")
        .map((l) => Number(l.split(" ")[1]))
    )
    .filter(Boolean);
}

/** The page title at `port`, on a fresh connection each time (a kept one would reach a site the reset stopped). */
function title(port) {
  return new Promise((resolve) => {
    const req = get({ host: "127.0.0.1", port, path: "/", agent: false, timeout: 2000 }, (res) => {
      let html = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (html += c));
      res.on("end", () => resolve(/<title>([^<]*)<\/title>/.exec(html)?.[1]));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(undefined));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Rewrite LAST-RESET's time (its stamp kept, so the sites it started stay recognised). */
function setLastReset(epochSeconds) {
  const file = join(env.DEMO_RUNS, "LAST-RESET");
  const [stamp] = readFileSync(file, "utf8").trim().split(" ");
  writeFileSync(file, `${stamp} ${epochSeconds}\n`);
  utimesSync(file, epochSeconds, epochSeconds);
}

const backups = () => readdirSync(dirname(env.DEMO_STATE_A)).filter((n) => n.includes(".demo-bak-"));

describe("demo-reset.sh", { skip: SKIP, concurrency: false }, () => {
  before(async () => {
    T = realpathSync(mkdtempSync(join(tmpdir(), "demo-reset-test-")));
    [lincoln, riverside] = await freePorts(2);
    const bin = join(T, "bin");
    const site = join(T, "site");
    mkdirSync(bin);
    mkdirSync(site);
    // The plugin: answers --version; anything else would be a real call, which the reset never makes.
    writeFileSync(
      join(bin, "vta-agent-memory"),
      '#!/bin/bash\n[ "$1" = --version ] && { echo "vta-agent-memory 0.0.0-test"; exit 0; }\necho "unexpected plugin call: $*" >&2; exit 9\n'
    );
    // pnm: records that it was called. --vta-report must never call it.
    writeFileSync(join(bin, "pnm"), `#!/bin/bash\necho "$*" >> "${join(T, "pnm-called")}"\n`);
    chmodSync(join(bin, "vta-agent-memory"), 0o755);
    chmodSync(join(bin, "pnm"), 0o755);
    // The school site: the modules the check imports, and a server answering with the school's title.
    writeFileSync(join(site, "session.mjs"), "export {}\n");
    writeFileSync(join(site, "page.mjs"), "export {}\n");
    writeFileSync(
      join(site, "server.mjs"),
      [
        'import { createServer } from "node:http";',
        "const title = `${process.env.SCHOOL_NAME} · Enroll`;",
        'createServer((_q, r) => { r.setHeader("content-type", "text/html; charset=utf-8"); r.end(`<html><head><title>${title}</title></head></html>`); })',
        '  .listen(Number(process.env.HCP_SITE_PORT), "127.0.0.1");',
        'process.on("SIGTERM", () => process.exit(0));',
        "",
      ].join("\n")
    );
    const home = join(T, "home");
    mkdirSync(home);
    env = {
      PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin:${dirname(process.execPath)}`,
      HOME: home,
      LC_ALL: "C",
      DEMO_PLUGIN: join(bin, "vta-agent-memory"),
      DEMO_SITE_DIR: site,
      DEMO_RUNS: join(T, "runs"),
      DEMO_STATE_A: join(home, "Library", "Application Support", "vta-agent-memory"),
      DEMO_STATE_B: join(home, ".config", "vta-agent-memory"),
      DEMO_LINCOLN_PORT: String(lincoln),
      DEMO_RIVERSIDE_PORT: String(riverside),
      DEMO_DISK_WARN_GB: "0",
      DEMO_DISK_FAIL_GB: "0",
      DEMO_SWAP_WARN_MB: "999999999",
      DEMO_MATCH_BIN_PATH: "1",
    };
    // Tutor's state from an earlier take: settings (handle and context, plus a token the report must not print) and
    // a key file.
    mkdirSync(env.DEMO_STATE_A, { recursive: true });
    writeFileSync(
      join(env.DEMO_STATE_A, "connect-settings.json"),
      JSON.stringify({ handle: "tutor-7f3k", defaultMemory: "ctx-class", token: SECRET_TOKEN })
    );
    writeFileSync(join(env.DEMO_STATE_A, "keys.json"), JSON.stringify({ secret: SECRET_KEY }));
  });

  after(() => {
    for (const pid of [...started, ...sitePids()]) stop(pid);
    // This file's own temporary folder (the script itself never deletes).
    if (T) rmSync(T, { recursive: true, force: true });
  });

  test("the dry run changes nothing, and starts no site", async () => {
    const before = snapshot(T);
    const r = run();
    assert.match(r.out, /DRY RUN/);
    assert.match(r.out, /would: move .*vta-agent-memory/);
    assert.deepEqual(snapshot(T), before);
    assert.equal(await title(lincoln), undefined);
    assert.equal(await title(riverside), undefined);
  });

  let firstBackup;
  test("--yes moves the plugin state to a dated backup (nothing deleted) and starts both sites", async () => {
    const files = filesUnder(env.DEMO_STATE_A);
    const r = run("--yes");
    assert.match(r.out, /RESET/);
    assert.ok(!existsSync(env.DEMO_STATE_A), "the live state folder is gone from its place");
    const made = backups();
    assert.equal(made.length, 1, r.out);
    [firstBackup] = made;
    assert.match(firstBackup, /^vta-agent-memory\.demo-bak-\d{8}T\d{6}Z$/);
    assert.deepEqual(filesUnder(join(dirname(env.DEMO_STATE_A), firstBackup)), files, "every file is in the backup");
    assert.equal(await title(lincoln), "Lincoln High School · Enroll");
    assert.equal(await title(riverside), "Riverside STEM Academy · Enroll");
    assert.ok(existsSync(join(env.DEMO_RUNS, "LAST-RESET")));
  });

  test("a second --yes moves nothing and makes no new backup; the sites answer again", async () => {
    const r = run("--yes");
    assert.match(r.out, /not present: /);
    assert.deepEqual(backups(), [firstBackup]);
    assert.equal(await title(lincoln), "Lincoln High School · Enroll");
    assert.equal(await title(riverside), "Riverside STEM Academy · Enroll");
  });

  test("--check: READY with the sites up, no state and no Tutor process (control)", () => {
    const r = run("--check");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /^READY/m);
    assert.match(r.out, /PASS {2}site :\d+ was started by the last reset/);
  });

  test("--check: FAIL for a running daemon", async () => {
    const pid = tutor("daemon");
    await sleep(300);
    const r = run("--check");
    stop(pid);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /FAIL {2}the headless daemon is running/);
    assert.match(r.out, /^NOT READY/m);
  });

  test("--check: FAIL for a Tutor process started before the reset; PASS for one started after (control)", async () => {
    const pid = tutor("serve");
    await sleep(2100); // ps gives start times to the second
    setLastReset(Math.floor(Date.now() / 1000));
    const older = run("--check");
    assert.equal(older.code, 1, older.out);
    assert.match(older.out, new RegExp(`FAIL {2}Tutor process ${pid} started BEFORE the reset`));
    setLastReset(Math.floor(Date.now() / 1000) - 600);
    const newer = run("--check");
    stop(pid);
    assert.match(newer.out, new RegExp(`PASS {2}Tutor process ${pid} started after the reset`));
    assert.equal(newer.code, 0, newer.out);
  });

  test("--check: FAIL for a stray state folder older than the reset; PASS for one made after it (control)", () => {
    const reset = Math.floor(Date.now() / 1000) - 60;
    setLastReset(reset);
    mkdirSync(env.DEMO_STATE_B, { recursive: true });
    const f = join(env.DEMO_STATE_B, "old.json");
    writeFileSync(f, "{}");
    utimesSync(f, reset - 3600, reset - 3600);
    const stray = run("--check");
    assert.equal(stray.code, 1, stray.out);
    assert.match(stray.out, /FAIL {2}stray plugin state at .*\.config\/vta-agent-memory: 1 of 1 files/);
    utimesSync(f, reset + 30, reset + 30);
    const fresh = run("--check");
    assert.match(fresh.out, /PASS {2}plugin state at .*\.config\/vta-agent-memory is all from after the reset/);
    assert.equal(fresh.code, 0, fresh.out);
  });

  test("--restore refuses over a live folder without --force, and with it moves the live one aside (nothing deleted)", () => {
    const stamp = firstBackup.replace(/^.*\.demo-bak-/, "");
    // A newer pairing's live folder.
    mkdirSync(env.DEMO_STATE_A, { recursive: true });
    writeFileSync(join(env.DEMO_STATE_A, "new-pairing.json"), "{}");
    const backupFiles = filesUnder(join(dirname(env.DEMO_STATE_A), firstBackup));
    const refused = run("--restore", stamp, "--yes");
    assert.equal(refused.code, 1, refused.out);
    assert.match(refused.out, /refused: .* exists\. Run again with --force/);
    assert.deepEqual(filesUnder(env.DEMO_STATE_A), ["new-pairing.json"], "the live folder is untouched");
    assert.ok(existsSync(join(dirname(env.DEMO_STATE_A), firstBackup)), "the backup is untouched");

    const forced = run("--restore", stamp, "--force", "--yes");
    assert.equal(forced.code, 0, forced.out);
    assert.deepEqual(filesUnder(env.DEMO_STATE_A), backupFiles, "the backup is the live folder again");
    const aside = backups().filter((n) => n.endsWith("-pre-restore"));
    assert.equal(aside.length, 1, forced.out);
    assert.deepEqual(filesUnder(join(dirname(env.DEMO_STATE_A), aside[0])), ["new-pairing.json"], "moved, not deleted");
  });

  test("--vta-report prints the pnm commands and calls no pnm; it names the handle, never a token or key", () => {
    const r = run("--vta-report");
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /pnm acl list/);
    assert.match(r.out, /handle tutor-7f3k {2}context ctx-class/);
    assert.match(r.out, new RegExp(`pnm on PATH: ${env.DEMO_PLUGIN.replace(/vta-agent-memory$/, "pnm")}`));
    assert.ok(!existsSync(join(T, "pnm-called")), "pnm was called");
  });
});
