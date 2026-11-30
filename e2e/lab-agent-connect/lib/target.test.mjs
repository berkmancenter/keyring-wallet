// The lab leg's target switch (target.mjs): the target parsed from lab.config.json, the farm target's refusals (no
// runner, an unknown runner, no approval of the writes), the VTA version floor, and the DRY print for both targets.
// Node built-ins only: runs in CI's e2e step with no install.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runCompanion } from "./companion.mjs";
import { configProblems, resolveSettings } from "./config.mjs";
import { farmProblems } from "./guards.mjs";
import { pairSteps, phoneInputProblems, walkSteps } from "./leg.mjs";
import { P1_FARM, p1Steps } from "./p1.mjs";
import { commandsOf, dryContext, dryReport, planRun } from "./plan.mjs";
import { allowedFarmHosts, healthVersion, parseTarget, targetProblems, versionBelow, vtaFloorProblems } from "./target.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const configText = readFileSync(join(here, "..", "lab.config.json"), "utf8");
const config = () => JSON.parse(configText);
const REPO = "/repo";

/** A runner entry as the plan owner would add it (made-up DIDs on the Farm's hosts). */
const RUNNER = Object.freeze({
  vtaUrl: "https://vta-farm9-runner-lab.ic3.dev",
  vtaDid: "did:webvh:QmRunnerVta:vta-farm9-runner-lab.ic3.dev",
  communityDid: "did:webvh:QmCommunityC:vtc-c.ic3.dev",
  communityUrl: "https://vtc-c.ic3.dev/",
  writesApproved: "the plan owner, 2026-11-30, for this runner's link grant and agent entry",
});

/** The committed config, with its target set to `target` and the one runner above under `farm.runners`. */
function farmConfig(target = { farm: "farm9-runner-lab" }, runner = RUNNER) {
  const c = config();
  c.target = target;
  c.farm.runners = runner ? { "farm9-runner-lab": { ...runner } } : {};
  return c;
}

const settingsOf = (c, env = {}) => resolveSettings(c, { LAB_APK: "/b/app.apk", ...env }, "/home/t");
const dry = (c, command = "run") => {
  const s = settingsOf(c);
  const leg = [...pairSteps(s, REPO), ...p1Steps(s, REPO), ...walkSteps(s, REPO)];
  return dryReport(s, { command, plan: planRun(s, REPO, leg), runDir: "/runs/T", env: {}, home: "/home/t" }).join("\n");
};

// ---- parsing ------------------------------------------------------------------------------------------------------

test("the target: local by default and when absent; a farm target names its runner", () => {
  assert.equal(config().target, "local", "the committed config is the local target");
  assert.deepEqual(configProblems(config()), []);
  assert.deepEqual(config().farm.runners, {}, "no runner is committed: there is no default runner");
  for (const raw of [undefined, null, "local"]) assert.deepEqual(parseTarget(raw), { target: { kind: "local" }, problems: [] });
  assert.deepEqual(parseTarget({ farm: "farm9-runner-lab" }), { target: { kind: "farm", runner: "farm9-runner-lab" }, problems: [] });
  const c = config();
  delete c.target;
  assert.deepEqual(configProblems(c), []);
  assert.equal(settingsOf(c).target.kind, "local");
});

test("a target that is neither local nor a farm runner is refused, by name", () => {
  for (const raw of ["Farm", "remote", { farm: "x", extra: 1 }, { local: true }, ["farm", "x"], { farm: "Farm Runner!" }, { farm: 7 }])
    assert.equal(parseTarget(raw).target, null, JSON.stringify(raw));
  assert.match(parseTarget({ farm: "Farm Runner!" }).problems[0], /not a runner name/);
});

// ---- the missing-runner refusal -----------------------------------------------------------------------------------

test("a farm target without a runner name refuses to start: there is no default runner", () => {
  for (const raw of ["farm", { farm: "" }, { farm: null }]) {
    const p = configProblems(farmConfig(raw));
    assert.equal(p.length, 1, JSON.stringify(raw));
    assert.match(p[0], /no runner|names its runner/);
    assert.match(p[0], /no default runner/);
  }
});

test("a farm target naming a runner the config does not describe, or one without approved writes, refuses", () => {
  assert.match(targetProblems(farmConfig({ farm: "farm9-runner-other" }))[0], /farm.runners has no runner named farm9-runner-other/);
  assert.match(targetProblems(farmConfig(undefined, null))[0], /no runner named farm9-runner-lab/);
  const unapproved = targetProblems(farmConfig(undefined, { ...RUNNER, writesApproved: " " }));
  assert.equal(unapproved.length, 1);
  assert.match(unapproved[0], /writesApproved is empty: .*plan owner has approved those writes/);
  const bad = targetProblems(farmConfig(undefined, { ...RUNNER, vtaUrl: "http://vta.example", communityDid: "vtc" }));
  assert.ok(bad.some((x) => /vtaUrl is not an https URL/.test(x)));
  assert.ok(bad.some((x) => /communityDid is not a DID/.test(x)));
  assert.deepEqual(targetProblems(farmConfig()), []);
});

// ---- the version floor ----------------------------------------------------------------------------------------------

test("the VTA floor: below 0.84 (or unreadable) stops the run before pairing; 0.84 and later pass", () => {
  const floor = config().farm.vtaFloor;
  assert.equal(floor, "0.84.0");
  for (const v of ["0.83.9", "0.79.0", "0.8.4", "0.56.0", "v0.83"]) assert.equal(versionBelow(v, floor), true, v);
  for (const v of ["0.84.0", "0.84", "0.87.2", "v0.84.1", "1.0.0", "0.100.0"]) assert.equal(versionBelow(v, floor), false, v);
  assert.deepEqual(vtaFloorProblems("0.87.2", floor), []);
  assert.match(vtaFloorProblems("0.83.0", floor)[0], /the runner's VTA is 0.83.0, below 0.84.0: the run stops before pairing/);
  assert.match(vtaFloorProblems("", floor)[0], /could not be read/);
  assert.equal(healthVersion('{"status":"ok","version":"0.87.2"}'), "0.87.2");
  assert.equal(healthVersion("<html>502</html>"), "");
  assert.equal(healthVersion('{"status":"ok"}'), "");
});

test("on a farm target the versions are read first and recorded; a VTA below the floor fails its step, in the up phase, before pairing", () => {
  const s = settingsOf(farmConfig());
  const plan = planRun(s, REPO, pairSteps(s, REPO));
  assert.deepEqual(plan.up.map((x) => x.id), ["farm-vtc-version", "farm-vta-version", "emulator-up", "emulator-ready"]);
  const vtc = plan.up[0].build({});
  assert.deepEqual(vtc.cmds[0].args, ["-fsS", "-m", "20", "https://vtc-c.ic3.dev/health"]);
  const vta = plan.up[1].build({});
  assert.deepEqual(vta.cmds[0].args, ["-fsS", "-m", "20", "https://vta-farm9-runner-lab.ic3.dev/health"]);

  const ctx = {};
  vtc.capture('{"status":"ok","version":"0.9.1"}', ctx);
  vta.capture('{"status":"ok","version":"0.87.2"}', ctx);
  assert.deepEqual(ctx.farmVersions, { vtc: "0.9.1", vta: "0.87.2" });
  assert.equal(ctx.vtaDid, RUNNER.vtaDid);

  const low = {};
  assert.throws(() => vta.capture('{"status":"ok","version":"0.83.2"}', low), /below 0.84.0: the run stops before pairing/);
  assert.equal(low.farmVersions.vta, "0.83.2", "the version read is recorded even when it stops the run");
  assert.equal(low.vtaDid, undefined, "no VTA is handed to the pairing");
  assert.equal(plan.leg[0].phase, "leg", "the pairing is in the leg phase, after every up step");
});

// ---- what a farm target changes, and what it does not ---------------------------------------------------------------

test("a farm target starts no local VTA or mediator, and still uses the lab's own emulator, AVD and lock", () => {
  const local = planRun(settingsOf(config()), REPO);
  const s = settingsOf(farmConfig());
  const farm = planRun(s, REPO);
  assert.deepEqual(farm.checks.map((x) => x.id), ["config", "guards", "tools", "avd", "lock"]);
  assert.deepEqual(local.checks.map((x) => x.id), ["config", "guards", "tools", "pin-vta", "pin-mediator", "avd", "lock"]);
  assert.deepEqual(farm.down.map((x) => x.id), ["emulator-down"]);
  const ids = [...farm.up, ...farm.down].map((x) => x.id);
  for (const id of ["ref25-packages", "mediator-up", "vta-up", "vta-down", "mediator-down"]) assert.equal(ids.includes(id), false, id);
  assert.equal(s.emulator.avd, "AgentConnect_Lab_API_33");
  assert.equal(s.emulator.serial, "emulator-5590");
  assert.equal(s.lock.dir, settingsOf(config()).lock.dir);
  const start = farm.up.find((x) => x.id === "emulator-up").build({}).cmds[0];
  assert.deepEqual(start.args.slice(1, 5), ["start", "AgentConnect_Lab_API_33", "--port", "5590"]);
  const ready = commandsOf([farm.up.find((x) => x.id === "emulator-ready")], {});
  assert.equal(ready.some((c) => c.args.includes("reverse")), false, "no lab port reversed to the phone");
});

test("the walk is pointed at the runner's VTA; the P1 hook (the local community's) is skipped; the phone needs no lab host", () => {
  const s = settingsOf(farmConfig());
  const ctx = { ...dryContext(s), runDir: "/runs/T" };
  const cmds = commandsOf([...pairSteps(s, REPO), ...walkSteps(s, REPO)], ctx);
  assert.equal(cmds.find((c) => c.id === "link-phone").env.VTA_DID, RUNNER.vtaDid);
  assert.equal(cmds.find((c) => c.id === "pair").env.VTA_DID, RUNNER.vtaDid);
  for (const st of p1Steps(s, REPO)) assert.equal(st.skip(), P1_FARM, st.id);
  assert.deepEqual(phoneInputProblems(s, () => true), []);
  assert.equal(phoneInputProblems(settingsOf(config()), () => true).length, 2, "the local target still needs both https hosts");
});

test("the Farm guard on a farm target allows exactly the runner's hosts; other Farm hosts, the tools and the gate's variables stay refused", () => {
  const s = settingsOf(farmConfig());
  assert.deepEqual(allowedFarmHosts(s.target, s.farm.hosts).sort(), ["vta-farm9-runner-lab.ic3.dev", "vtc-c.ic3.dev"]);
  assert.deepEqual(settingsOf(config()).farm.allowHosts, [], "the local target allows none");
  const ctx = { ...dryContext(s), runDir: "/runs/T" };
  const leg = [...pairSteps(s, REPO), ...p1Steps(s, REPO), ...walkSteps(s, REPO)];
  const plan = planRun(s, REPO, leg);
  assert.deepEqual(farmProblems(commandsOf([...plan.up, ...plan.leg, ...plan.down], ctx), s.farm), []);
  const p = farmProblems(
    [
      { id: "a", cmd: "pnm", args: ["--vta", "farm9-runner-lab", "health"] },
      { id: "b", cmd: "curl", args: ["https://vta-farm3-runner-prague.ic3.dev/health"] },
      { id: "c", cmd: "sh", args: [], env: { RUNNER_MAIN_URL: RUNNER.vtaUrl } },
    ],
    s.farm,
  );
  assert.equal(p.length, 3, p.join("\n"));
  assert.deepEqual(farmProblems([{ id: "b", cmd: "curl", args: [`${RUNNER.vtaUrl}/health`] }], settingsOf(config()).farm).length, 1, "the local target refuses the runner too");
});

test("the hard line holds on a farm target: nothing fills in or skips the number or the biometric", () => {
  const s = settingsOf(farmConfig());
  for (const c of commandsOf(pairSteps(s, REPO), { ...dryContext(s), runDir: "/runs/T" })) {
    for (const k of Object.keys(c.env ?? {})) assert.doesNotMatch(k, /NUMBER|MATCH|BIOMETRIC|SKIP|PREFILL|UV_|BYPASS/i, `${c.id}: ${k}`);
    for (const a of c.args) assert.doesNotMatch(a, /--(number|match|skip|no-biometric|yes)\b/i, `${c.id}: ${a}`);
  }
});

// ---- the run companion ------------------------------------------------------------------------------------------------

test("the run companion records the target, and on a farm target the runner's VTA and VTC versions as read at the start", () => {
  const base = {
    date: "2026-11-30",
    runId: "20261130T200000Z",
    pins: { vta: config().pins.vta, mediator: config().pins.mediator, plugin: config().pins.plugin },
    emulator: { avd: "AgentConnect_Lab_API_33", serial: "emulator-5590" },
    app: { commit: "" },
    pair: null,
    rows: [],
  };
  const s = settingsOf(farmConfig());
  const farm = runCompanion({ ...base, target: s.target, farmVersions: { vta: "0.87.2", vtc: "0.9.1" }, lab: { vtaDid: RUNNER.vtaDid } });
  assert.match(farm, /against the Farm runner `farm9-runner-lab` \(its VTA at vta 0\.87\.2, community C at vtc 0\.9\.1\)/);
  assert.match(farm, /\*\*Target:\*\* farm, the Farm runner `farm9-runner-lab`; its writes approved: the plan owner, 2026-11-30/);
  assert.match(farm, /\*\*Runner VTA:\*\* `did:webvh:QmRunnerVta:vta-farm9-runner-lab\.ic3\.dev` at https:\/\/vta-farm9-runner-lab\.ic3\.dev; vta 0\.87\.2, as read/);
  assert.match(farm, /\*\*Community C:\*\* `did:webvh:QmCommunityC:vtc-c\.ic3\.dev` at https:\/\/vtc-c\.ic3\.dev; vtc 0\.9\.1, as read/);
  assert.doesNotMatch(farm, /\*\*Lab mediator:\*\*/);
  const local = runCompanion({ ...base, target: { kind: "local" }, lab: { vtaDid: "did:webvh:x" } });
  assert.match(local, /\*\*Target:\*\* local, Keyring's local lab/);
  assert.match(local, /against the lab VTA \(vta 0\.87\.2\)/);
  assert.match(local, /\*\*Lab mediator:\*\* v0\.53\.0/);
});

// ---- DRY=1 ----------------------------------------------------------------------------------------------------------

test("DRY=1 on the local target prints the target and every step, the local lab's included", () => {
  const out = dry(config());
  assert.match(out, /DRY: \d+ steps; nothing is run\./);
  assert.match(out, /DRY: target local: Keyring's local lab/);
  for (const id of ["pin-vta", "pin-mediator", "lock", "mediator-up", "vta-up", "emulator-up", "link-phone", "pair", "walk", "companion", "vta-down", "mediator-down"])
    assert.match(out, new RegExp(`\\] ${id}: `), id);
  assert.doesNotMatch(out, /farm-vta-version|a run would refuse: .*Farm/);
});

test("DRY=1 on a farm target prints the target and every step, the runner's version reads included, and contacts nothing", () => {
  const out = dry(farmConfig());
  assert.match(out, /DRY: \d+ steps; nothing is run, and the runner is not contacted\./);
  assert.match(out, /DRY: target farm: the Farm runner farm9-runner-lab, its VTA did:webvh:QmRunnerVta:vta-farm9-runner-lab\.ic3\.dev at https:\/\/vta-farm9-runner-lab\.ic3\.dev, and community C did:webvh:QmCommunityC:vtc-c\.ic3\.dev at https:\/\/vtc-c\.ic3\.dev/);
  assert.match(out, /stops before pairing below vta 0\.84\.0; its writes on the runner were approved: the plan owner/);
  for (const id of ["guards", "tools", "avd", "lock", "farm-vtc-version", "farm-vta-version", "emulator-up", "emulator-ready", "link-phone", "pair", "p1-stack", "walk", "companion", "emulator-down"])
    assert.match(out, new RegExp(`\\] ${id}: `), id);
  for (const id of ["pin-vta", "pin-mediator", "ref25-packages", "mediator-up", "vta-up", "vta-down", "mediator-down"])
    assert.doesNotMatch(out, new RegExp(`\\] ${id}: `), id);
  assert.match(out, /\$ curl -fsS -m 20 https:\/\/vta-farm9-runner-lab\.ic3\.dev\/health/);
  assert.match(out, /skipped: the P1 hook is the local lab community's/);
  assert.match(out, new RegExp(`VTA_DID=${RUNNER.vtaDid.replace(/\./g, "\\.")}`));
  assert.doesNotMatch(out, /a run would refuse/);
  assert.match(dry(farmConfig(), "down"), /\] emulator-down: /);
  assert.doesNotMatch(dry(farmConfig(), "down"), /\] (vta|mediator)-down: /);
});
