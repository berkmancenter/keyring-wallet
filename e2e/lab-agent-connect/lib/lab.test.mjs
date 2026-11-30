// The lab leg's pure parts, part 1: the config and its pins, the guards (own emulator, no Farm), the run lock's rule,
// and the plan a DRY run prints. Node built-ins only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { configProblems, expandPath, resolveSettings } from "./config.mjs";
import { emulatorProblems, farmHostsIn, farmProblems, phoneReachProblems, publicUrlProblems } from "./guards.mjs";
import {
  busyLine,
  busyOwnerPid,
  lockProblems,
  lockState,
  machineBusyReasons,
  releaseLock,
  releaseRunLock,
  takeLock,
  takeRunLock,
} from "./lock.mjs";
import { mediatorPinProblems, missingTools, vtaPinProblems } from "./pins.mjs";
import { DRY_CONTEXT, commandsOf, describeStep, firstJson, planRun } from "./plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const configText = readFileSync(join(here, "..", "lab.config.json"), "utf8");
const config = () => JSON.parse(configText);
const settings = (env = {}) => resolveSettings(config(), env, "/home/t");
const REPO = "/repo";

// ---- the config ---------------------------------------------------------------------------------------------------

test("the committed config is complete, and pins vta 0.87.2 and the lab mediator by full commit and sha256", () => {
  assert.deepEqual(configProblems(config()), []);
  const c = config();
  assert.equal(c.pins.vta.version, "0.87.2");
  assert.equal(c.pins.vta.commit, "bf35b67872f91ca87d572d95967cb59af6ee2d35");
  assert.equal(c.pins.mediator.version, "0.53.0");
  assert.equal(c.pins.mediator.commit, "f6ed8159a761344a96b5256e09c10e36cd2359d7");
});

test("each binary pin is the sha256 ref-25 recorded for that build, read from the recording it names", () => {
  const c = config();
  for (const name of ["vta", "mediator"]) {
    const rec = JSON.parse(readFileSync(join(here, "..", "..", "..", c.pins[name].recordedIn), "utf8"));
    assert.equal(rec.binarySha256, c.pins[name].sha256, name);
    assert.equal(rec.source.commit, c.pins[name].commit, name);
    assert.equal(rec.source.version, c.pins[name].version, name);
  }
});

test("a config with a short commit, a bad sha256 or an unknown mediator mode is refused, each by name", () => {
  const c = config();
  c.pins.vta.commit = "bf35b6787";
  c.pins.mediator.sha256 = "c6492c18bfb6";
  c.pins.mediator.mode = "relay";
  delete c.ports.redis;
  const p = configProblems(c);
  assert.ok(p.some((x) => x.startsWith("pins.vta.commit")));
  assert.ok(p.some((x) => x.startsWith("pins.mediator.sha256")));
  assert.ok(p.some((x) => x.startsWith("pins.mediator.mode")));
  assert.ok(p.some((x) => x.startsWith("ports.redis")));
});

test("paths: ~ is the runner's home, a relative path is under the lab home, an absolute one is kept", () => {
  assert.equal(expandPath("~/x/y", "/home/t"), "/home/t/x/y");
  assert.equal(expandPath("bin/vta", "/home/t", "/lab"), "/lab/bin/vta");
  assert.equal(expandPath("/opt/vta", "/home/t", "/lab"), "/opt/vta");
});

test("the settings take the pins from the config and only the named overrides from the environment", () => {
  const s = settings({ LAB_VTA_BIN: "/opt/vta", LAB_MEDIATOR_SRC: "~/med", LAB_VTA_PUBLIC_URL: "https://v.example", DRY: "1", PATH: "/x" });
  assert.equal(s.labHome, "/home/t/.keyring-fleet/lab-agent-connect");
  assert.equal(s.vta.bin, "/opt/vta");
  assert.equal(s.vta.sha256, config().pins.vta.sha256);
  assert.equal(s.mediator.src, "/home/t/med");
  assert.equal(s.mediator.bin, "/home/t/med/target/debug/mediator");
  assert.equal(s.vta.publicUrl, "https://v.example");
  assert.equal(s.dry, true);
  assert.equal(s.emulator.serial, "emulator-5590");
  assert.equal(s.lock.dir, "/home/t/.keyring-fleet/gate/run.lock.d");
  assert.equal(settings({ GATE_HOME: "/g" }).lock.dir, "/g/run.lock.d");
  assert.equal(settings().vta.bin, "/home/t/.keyring-fleet/lab-agent-connect/bin/vta-0.87.2");
});

// ---- the pins on disk ---------------------------------------------------------------------------------------------

test("the VTA pin: a missing binary, another build, and the pinned build", () => {
  const pin = config().pins.vta;
  assert.match(vtaPinProblems(pin, { path: "/b/vta", exists: false })[0], /no VTA binary at \/b\/vta/);
  assert.match(vtaPinProblems(pin, { path: "/b/vta", exists: true, executable: true, sha256: "0".repeat(64) })[0], /not the pin's/);
  assert.deepEqual(vtaPinProblems(pin, { path: "/b/vta", exists: true, executable: true, sha256: pin.sha256 }), []);
});

test("the mediator pin: another commit, an unbuilt checkout, and the pinned build", () => {
  const pin = config().pins.mediator;
  const good = { src: "/m", exists: true, commit: pin.commit, binExists: true, sha256: pin.sha256, setupExists: true };
  assert.deepEqual(mediatorPinProblems(pin, good), []);
  assert.match(mediatorPinProblems(pin, { ...good, commit: "a".repeat(40) })[0], /not the pin/);
  const unbuilt = mediatorPinProblems(pin, { ...good, binExists: false, setupExists: false });
  assert.equal(unbuilt.length, 2);
  assert.match(mediatorPinProblems(pin, { ...good, sha256: "1".repeat(64) })[0], /not the pin's/);
});

test("missing tools are named", () => {
  assert.deepEqual(missingTools(["adb", "redis-server", "curl"], (t) => t === "curl"), ["adb", "redis-server"]);
});

// ---- the guards -----------------------------------------------------------------------------------------------------

test("the emulator is the lab's own: never a gate AVD or a gate port, also when a gate variable names another AVD", () => {
  const e = settings().emulator;
  assert.deepEqual(emulatorProblems(e, {}), []);
  for (const avd of ["Pixel_6_API_33", "Signin_API_33", "Lostreq_API_33", "Pixel_8_API_33"])
    assert.match(emulatorProblems({ ...e, avd }, {})[0], /one the e2e gate uses/, avd);
  assert.match(emulatorProblems(e, { AVD: e.avd })[0], /one the e2e gate uses/);
  assert.match(emulatorProblems({ ...e, port: 5574, serial: "emulator-5574" }, {})[0], /gate leg uses/);
  assert.match(emulatorProblems(e, { ANDROID_UDID: "emulator-5554" })[0], /not the lab's own emulator/);
  assert.match(emulatorProblems(settings({ LAB_AVD: "Pixel_6_API_33" }).emulator, {})[0], /one the e2e gate uses/);
});

test("no Farm calls: a Farm host in an argument or the environment, a Farm tool, or the gate's Farm env is refused", () => {
  const farm = config().farm;
  assert.deepEqual(farmHostsIn("see https://vta-keyring-al.ic3.dev/x and mediator.ic3.dev", farm.hosts), ["vta-keyring-al.ic3.dev", "mediator.ic3.dev"]);
  assert.deepEqual(farmHostsIn("https://lab-vta.example.org", farm.hosts), []);
  const p = farmProblems(
    [
      { id: "a", cmd: "/usr/local/bin/pnm", args: ["health"] },
      { id: "b", cmd: "curl", args: ["https://vtc.ic3.dev/"] },
      { id: "c", cmd: "sh", args: [], env: { GATE_ENV: "/x/farm.env" } },
      { id: "d", cmd: "sh", args: [], env: { X: "wss://mediator.ic3.dev" } },
    ],
    farm,
  );
  assert.equal(p.length, 4);
});

test("the committed plan, built with the DRY placeholders, names no Farm host, tool or variable", () => {
  const s = settings({ LAB_VTA_PUBLIC_URL: "https://vta.lab.example", LAB_MEDIATOR_PUBLIC_URL: "https://med.lab.example" });
  const p = planRun(s, REPO);
  assert.deepEqual(farmProblems(commandsOf([...p.up, ...p.down], DRY_CONTEXT), s.farm), []);
});

test("public URLs must be https and not on the Farm; a phone needs both", () => {
  assert.deepEqual(publicUrlProblems(settings({})), []);
  assert.match(publicUrlProblems(settings({ LAB_VTA_PUBLIC_URL: "http://vta.lab.example" }))[0], /must be https/);
  assert.match(publicUrlProblems(settings({ LAB_MEDIATOR_PUBLIC_URL: "https://mediator.ic3.dev" }))[0], /Farm host/);
  assert.match(publicUrlProblems(settings({ LAB_VTA_PUBLIC_URL: "https://vta.firstperson.dev" }))[0], /Farm host/);
  assert.match(publicUrlProblems(settings({ LAB_VTA_PUBLIC_URL: "https://keyring-vti-vta.ngrok.app" }))[0], /live shared stack/);
  assert.deepEqual(publicUrlProblems(settings({ LAB_VTA_PUBLIC_URL: "https://keyring-lab-vta.ngrok.app" })), []);
  assert.equal(phoneReachProblems(settings({})).length, 2);
  assert.deepEqual(phoneReachProblems(settings({ LAB_VTA_PUBLIC_URL: "https://a.example", LAB_MEDIATOR_PUBLIC_URL: "https://b.example" })), []);
});

// ---- the lock ---------------------------------------------------------------------------------------------------------

test("the lock's rule is the gate's: a running pid is live, a gone pid is stale, no pid is live for a minute", () => {
  assert.equal(lockState({ pid: "12", pidAlive: true, ageSeconds: 9999 }), "live");
  assert.equal(lockState({ pid: "12", pidAlive: false, ageSeconds: 1 }), "stale");
  assert.equal(lockState({ pid: "", pidAlive: false, ageSeconds: 30 }), "live");
  assert.equal(lockState({ pid: "", pidAlive: false, ageSeconds: 61 }), "stale");
});

/** A lock directory in memory: `dirs` maps a path to its pid text. */
function memLock({ owners = {}, alive = () => false, start = 0 } = {}) {
  const dirs = new Map(Object.entries(owners));
  let t = start;
  const slept = [];
  return {
    dirs,
    slept,
    fx: {
      mkdirParents: () => {},
      mkdir: (d) => {
        if (dirs.has(d)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
        dirs.set(d, "");
      },
      writePid: (d, pid) => dirs.set(d, String(pid)),
      readPid: (d) => dirs.get(d) ?? "",
      ageSeconds: () => 9999,
      alive,
      rename: (a, b) => {
        dirs.set(b, dirs.get(a));
        dirs.delete(a);
      },
      remove: (d) => dirs.delete(d),
      sleep: async (ms) => {
        slept.push(ms);
        t += ms;
      },
      now: () => t,
    },
  };
}

test("the lock is taken when free, and its pid is ours", async () => {
  const m = memLock();
  assert.deepEqual(await takeLock({ dir: "/g/run.lock.d", pid: 42, waitMinutes: 1 }, m.fx), { taken: true });
  assert.equal(m.dirs.get("/g/run.lock.d"), "42");
});

test("a lock whose owner is gone is taken over", async () => {
  const m = memLock({ owners: { "/g/run.lock.d": "7" }, alive: () => false });
  const r = await takeLock({ dir: "/g/run.lock.d", pid: 42, waitMinutes: 1 }, m.fx);
  assert.deepEqual(r, { taken: true, tookOver: "7" });
  assert.equal(m.dirs.get("/g/run.lock.d"), "42");
});

test("a live owner is waited for, and the run refuses when the wait ends, naming the owner", async () => {
  const m = memLock({ owners: { "/g/run.lock.d": "7" }, alive: () => true });
  await assert.rejects(takeLock({ dir: "/g/run.lock.d", pid: 42, waitMinutes: 2 }, m.fx), /pid 7\) after 2 min/);
  assert.deepEqual(m.slept, [60000, 60000]);
  assert.equal(m.dirs.get("/g/run.lock.d"), "7");
});

test("the lock is released only by its owner", () => {
  const m = memLock({ owners: { "/g/run.lock.d": "7" } });
  assert.equal(releaseLock({ dir: "/g/run.lock.d", pid: 42 }, m.fx), false);
  assert.equal(m.dirs.has("/g/run.lock.d"), true);
  assert.equal(releaseLock({ dir: "/g/run.lock.d", pid: 7 }, m.fx), true);
  assert.equal(m.dirs.has("/g/run.lock.d"), false);
});

test("a stop ends a lock wait at once, taking nothing", async () => {
  const m = memLock({ owners: { "/g/run.lock.d": "7" }, alive: () => true });
  let stop = false;
  const fx = { ...m.fx, sleep: async () => (stop = true), stopped: () => stop };
  await assert.rejects(takeLock({ dir: "/g/run.lock.d", pid: 42, waitMinutes: 120 }, fx), /stopped while waiting/);
  assert.equal(m.dirs.get("/g/run.lock.d"), "7");
});

test("lock.dir must be one directory name: empty, a path, . and .. are refused (its stale branch removes recursively)", () => {
  for (const dir of ["", "a/b", "/", ".", "..", 3]) {
    const c = config();
    c.lock.dir = dir;
    assert.ok(configProblems(c).some((x) => x.startsWith("lock.dir")), JSON.stringify(dir));
  }
  const c = config();
  c.lock.busyFile = "";
  assert.ok(configProblems(c).some((x) => x.startsWith("lock.busyFile")));
});

test("no busy file by default (no machine path in the config); LAB_BUSY_FILE names one", () => {
  assert.equal(config().lock.busyFile, null);
  assert.equal(settings().lock.busyFile, "");
  assert.equal(settings({ LAB_BUSY_FILE: "~/.keyring-gate/MACBOOK-BUSY" }).lock.busyFile, "/home/t/.keyring-gate/MACBOOK-BUSY");
  assert.deepEqual(lockProblems(settings({ LAB_BUSY_FILE: "/b/BUSY" }).lock), []);
  assert.match(lockProblems({ busyFile: "rel/BUSY" })[0], /not an absolute path/);
  assert.match(planRun(settings({ LAB_BUSY_FILE: "/b/BUSY" }), REPO).checks.at(-1).title, /busy file \/b\/BUSY/);
  assert.match(planRun(settings(), REPO).checks.at(-1).title, /gate's run lock .*run\.lock\.d/);
});

test("the gate's mac_busy rule: a build, an emulator or a booted simulator is busy; an idle machine is not", () => {
  assert.deepEqual(machineBusyReasons({ comms: "/sbin/launchd\nnode\n-zsh\n", args: "node x", simctl: "== Devices ==\n" }), []);
  assert.deepEqual(machineBusyReasons({ comms: "/Users/x/Library/Android/sdk/emulator/emulator\ncargo\n" }), ["running: emulator, cargo"]);
  assert.deepEqual(machineBusyReasons({ comms: "/opt/qemu/qemu-system\n" }), ["running: qemu-system"]);
  assert.deepEqual(machineBusyReasons({ args: "java -cp gradle-wrapper.jar org.gradle.wrapper.GradleWrapperMain build" }), ["a Gradle build is running"]);
  assert.deepEqual(machineBusyReasons({ simctl: "    iPhone 15 (ABC) (Booted)\n" }), ["a simulator is booted"]);
});

/** A busy file and a gate lock in memory, with the machine's state given. */
function memBusy({ file = "", gate = null, alive = () => true, machine = {} } = {}) {
  const files = new Map(file ? [["/b/BUSY", file]] : []);
  const slept = [];
  let t = 0;
  return {
    files,
    slept,
    fx: {
      mkdirParents: () => {},
      exists: (p) => p === "/g/run.lock.d" && gate !== null,
      readPid: () => gate ?? "",
      ageSeconds: () => 9999,
      alive,
      machine: () => machine,
      createExclusive: (f, text) => {
        if (files.has(f)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
        files.set(f, text);
      },
      readText: (f) => files.get(f) ?? "",
      unlink: (f) => files.delete(f),
      sleep: async (ms) => {
        slept.push(ms);
        t += ms;
      },
      now: () => t,
    },
  };
}
const BUSY_LOCK = { dir: "/g/run.lock.d", busyFile: "/b/BUSY", waitMinutes: 2 };

test("with a busy file: claimed no-clobber with one line naming the run and its pid; run.lock.d is not taken", async () => {
  const m = memBusy();
  assert.deepEqual(await takeRunLock(BUSY_LOCK, { pid: 42, run: "lab-agent-connect run 1" }, m.fx), { taken: true });
  assert.match(m.files.get("/b/BUSY"), /^lab-agent-connect run 1 pid=42 started=\S+\n$/);
  assert.equal(busyOwnerPid(m.files.get("/b/BUSY")), "42");
  assert.equal(busyOwnerPid(busyLine({ run: "x", pid: 7, at: "t" })), "7");
});

test("with a busy file: a held file, the machine busy, or a live run.lock.d is waited out, then refused, and nothing is taken", async () => {
  const held = memBusy({ file: "the gate pid=7 started=t\n" });
  await assert.rejects(takeRunLock(BUSY_LOCK, { pid: 42, run: "lab" }, held.fx), /\/b\/BUSY is held: the gate pid=7/);
  assert.deepEqual(held.slept, [60000, 60000]);
  assert.equal(held.files.get("/b/BUSY"), "the gate pid=7 started=t\n");

  const emu = memBusy({ machine: { comms: "emulator\n" } });
  await assert.rejects(takeRunLock(BUSY_LOCK, { pid: 42, run: "lab" }, emu.fx), /running: emulator/);
  assert.equal(emu.files.has("/b/BUSY"), false);

  const gate = memBusy({ gate: "9" });
  await assert.rejects(takeRunLock(BUSY_LOCK, { pid: 42, run: "lab" }, gate.fx), /gate's run lock \/g\/run\.lock\.d is held \(pid 9\)/);
  assert.equal(gate.files.has("/b/BUSY"), false);

  // A run.lock.d whose owner is gone is no reason to wait.
  const stale = memBusy({ gate: "9", alive: () => false });
  assert.deepEqual(await takeRunLock(BUSY_LOCK, { pid: 42, run: "lab" }, stale.fx), { taken: true });
});

test("with a busy file: a held file whose pid is gone is never taken over, only named", async () => {
  const m = memBusy({ file: "someone pid=7 started=t\n", alive: () => false });
  await assert.rejects(takeRunLock(BUSY_LOCK, { pid: 42, run: "lab" }, m.fx), /pid 7 is gone: remove the file by hand/);
  assert.equal(m.files.get("/b/BUSY"), "someone pid=7 started=t\n");
});

test("with a busy file: removed only by the run whose line it is", () => {
  const m = memBusy({ file: "someone pid=7 started=t\n" });
  assert.equal(releaseRunLock(BUSY_LOCK, 42, m.fx), false);
  assert.equal(m.files.has("/b/BUSY"), true);
  assert.equal(releaseRunLock(BUSY_LOCK, 7, m.fx), true);
  assert.equal(m.files.has("/b/BUSY"), false);
});

// ---- the plan ---------------------------------------------------------------------------------------------------------

test("the plan: checks (the lock last), the mediator before the VTA, the emulator, and the teardown in reverse", () => {
  const p = planRun(settings(), REPO);
  assert.deepEqual(p.checks.map((x) => x.id), ["config", "guards", "tools", "pin-vta", "pin-mediator", "avd", "lock"]);
  assert.deepEqual(p.up.map((x) => x.id), ["ref25-packages", "mediator-up", "vta-up", "emulator-up", "emulator-ready"]);
  assert.deepEqual(p.down.map((x) => x.id), ["emulator-down", "vta-down", "mediator-down"]);
});

test("the lab scripts get the lab's own directory and ports, the pinned binary and commit, and the mediator's DID", () => {
  const s = settings({ LAB_VTA_PUBLIC_URL: "https://vta.lab.example" });
  const p = planRun(s, REPO);
  const [med] = p.up.find((x) => x.id === "mediator-up").build({}).cmds;
  assert.deepEqual(med.args, ["/repo/tsp-reference/ref-25-agent-pairing/lab/mediator.sh", "up", "open"]);
  assert.equal(med.env.LAB_DIR, "/home/t/.keyring-fleet/lab-agent-connect/state/ref25");
  assert.equal(med.env.LAB_MEDIATOR_PORT, "7071");
  assert.equal(med.env.LAB_REDIS_PORT, "6393");
  assert.equal(med.env.MEDIATOR_SRC, "/home/t/.keyring-fleet/lab-agent-connect/mediator-src");
  assert.equal("LAB_MEDIATOR_PUBLIC_URL" in med.env, false);
  const [vta] = p.up.find((x) => x.id === "vta-up").build({ mediatorDid: "did:peer:2.X" }).cmds;
  assert.deepEqual(vta.args.slice(1), ["up", "/home/t/.keyring-fleet/lab-agent-connect/bin/vta-0.87.2", "bf35b67872f91ca87d572d95967cb59af6ee2d35"]);
  assert.equal(vta.env.LAB_VTA_MEDIATOR_DID, "did:peer:2.X");
  assert.equal(vta.env.LAB_VTA_PORT, "8171");
  assert.equal(vta.env.LAB_VTA_PUBLIC_URL, "https://vta.lab.example");
});

test("the emulator is started and stopped through scripts/emu.sh with the lab's own state directory, port and AVD", () => {
  const s = settings();
  const p = planRun(s, REPO);
  const [up] = p.up.find((x) => x.id === "emulator-up").build({}).cmds;
  assert.deepEqual(up.args, ["/repo/scripts/emu.sh", "start", "AgentConnect_Lab_API_33", "--port", "5590", "--memory", "2048"]);
  assert.equal(up.env.EMU_STATE_DIR, "/home/t/.keyring-fleet/lab-agent-connect/state/emu");
  const [down] = p.down.find((x) => x.id === "emulator-down").build({}).cmds;
  assert.deepEqual(down.args, ["/repo/scripts/emu.sh", "stop"]);
  assert.equal(down.env.EMU_STATE_DIR, up.env.EMU_STATE_DIR);
  for (const c of p.up.find((x) => x.id === "emulator-ready").build({}).cmds) assert.deepEqual(c.args.slice(0, 2), ["-s", "emulator-5590"]);
});

test("what the lab scripts print is read and held to the pins", () => {
  const s = settings();
  const p = planRun(s, REPO);
  const med = p.up.find((x) => x.id === "mediator-up").build({});
  const ctx = {};
  const status = { running: true, mediatorDid: "did:peer:2.M", source: { commit: s.mediator.commit }, binarySha256: s.mediator.sha256 };
  med.capture(`public URL changed\n${JSON.stringify(status, null, 2)}`, ctx);
  assert.equal(ctx.mediatorDid, "did:peer:2.M");
  assert.throws(() => med.capture(JSON.stringify({ ...status, binarySha256: "0".repeat(64) }), {}), /not the pin's/);
  const vta = p.up.find((x) => x.id === "vta-up").build(ctx);
  const vs = { vtaDid: "did:webvh:Q:host", baseUrl: "http://127.0.0.1:8171", adminSeedFile: "/s", source: { version: "0.87.2" }, binarySha256: s.vta.sha256 };
  vta.capture(JSON.stringify(vs), ctx);
  assert.equal(ctx.vtaDid, "did:webvh:Q:host");
  assert.throws(() => vta.capture(JSON.stringify({ ...vs, source: { version: "0.87.0" } }), {}), /0.87.0/);
  assert.throws(() => firstJson("no json"), /no JSON/);
});

test("a DRY print shows each step's title and each command with its environment", () => {
  const s = settings();
  const p = planRun(s, REPO);
  const text = describeStep(p.up.find((x) => x.id === "vta-up"), DRY_CONTEXT, 3);
  assert.match(text, /^ 3\. \[up\] vta-up: /);
  assert.match(text, /LAB_VTA_MEDIATOR_DID='<the mediator did:peer, from lab\/mediator.sh status>'/);
  assert.match(text, / sh \/repo\/tsp-reference\/ref-25-agent-pairing\/lab\/vta.sh up /);
  assert.match(describeStep(p.checks[6], DRY_CONTEXT, 7), /check: lock/);
});
