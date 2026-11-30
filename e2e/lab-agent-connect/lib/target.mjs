/**
 * Where the walk runs: the lab leg's one target setting (lab.config.json `target`).
 *
 * - `"local"` (the default, and what an absent `target` means): Keyring's local lab, ref-25's lab VTA and mediator
 *   started from the pinned binaries, as the leg has always run.
 * - `{ "farm": "<runner>" }`: a named Farm runner, one of `farm.runners` in the same file. The local VTA and mediator are
 *   not started; the walk is pointed at that runner's VTA and its community C. There is no default runner: a farm
 *   target that names none, or names one the file does not describe, refuses to start.
 *
 * On either target the leg uses its own emulator and AVD and takes its one-heavy-run lock. On a farm target the run
 * reads the runner's VTA and VTC versions at the start (their `/health`), records them, and stops before pairing when
 * the VTA is below `farm.vtaFloor` (0.84.0).
 *
 * Pure: the config, the settings and what a step read are arguments.
 *
 * @module e2e/lab-agent-connect/lib/target
 */
import { farmHostsIn, hostOf, isFarmHost, isLiveStackHost, normalHost } from "./guards.mjs";

const RUNNER_NAME = /^[a-z0-9][a-z0-9-]*$/;
const DID = /^did:[a-z0-9]+:\S+$/;
const VERSION = /^v?(\d+)\.(\d+)(?:\.(\d+))?/;
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/;

/**
 * A person's own agents: never a farm target's runner, and never a host label in a runner's entry. The same refused set
 * as e2e/lib/aclCleanup.js and e2e/gate/lib.sh (CI_REFUSED_SLUGS).
 */
export const REFUSED_AGENTS = Object.freeze(["alice", "alberto3", "alberto-push-vta-2", "farm"]);

/** The four fields of a runner's entry that name its hosts. */
const HOST_FIELDS = ["vtaUrl", "vtaDid", "communityUrl", "communityDid"];

/**
 * The host a `did:web` or `did:webvh` names (`did:web:<host>:…`, `did:webvh:<scid>:<host>:…`), lowercase, without a
 * port (`%3A8080`) or a trailing dot; "" for any other DID.
 */
export function didHost(did) {
  const parts = String(did ?? "").split(":");
  const raw = parts[1] === "web" ? parts[2] : parts[1] === "webvh" ? parts[3] : "";
  if (!raw) return "";
  let h;
  try {
    h = decodeURIComponent(raw);
  } catch {
    h = raw;
  }
  return normalHost(h.split(":")[0]);
}

/** Every host a field names: its URL's or DID's own host, and any other host-like name in its text. */
function hostsNamedIn(value) {
  const text = String(value ?? "");
  const own = text.startsWith("did:") ? didHost(text) : hostOf(text);
  const named = [...text.matchAll(/[A-Za-z0-9.-]+\.[A-Za-z]{2,}\.?/g)].map((m) => normalHost(m[0]));
  return [...new Set([own, ...named].filter(Boolean))];
}

/**
 * The target `raw` (lab.config.json's `target`) names, as `{ target, problems }`: `target` is `{ kind: "local" }` or
 * `{ kind: "farm", runner }`, and null when `problems` is not empty.
 */
export function parseTarget(raw) {
  if (raw === undefined || raw === null || raw === "local") return { target: { kind: "local" }, problems: [] };
  if (raw === "farm")
    return { target: null, problems: ['target is "farm" with no runner: a farm target names its runner, { "farm": "<runner>" }; there is no default runner'] };
  if (typeof raw === "object" && !Array.isArray(raw) && Object.keys(raw).length === 1 && "farm" in raw) {
    const runner = raw.farm;
    if (runner === null || runner === undefined || runner === "")
      return { target: null, problems: ["target.farm names no runner: a farm target names its runner; there is no default runner"] };
    if (typeof runner !== "string" || !RUNNER_NAME.test(runner))
      return { target: null, problems: [`target.farm is not a runner name (lowercase letters, digits and hyphens): ${JSON.stringify(runner)}`] };
    return { target: { kind: "farm", runner }, problems: [] };
  }
  return { target: null, problems: [`target is not "local" or { "farm": "<runner>" }: ${JSON.stringify(raw)}`] };
}

const isHttps = (u) => {
  try {
    return new URL(u).protocol === "https:";
  } catch {
    return false;
  }
};

/**
 * Why `entry` (one of `farm.runners`) cannot be walked against: each field it needs, its hosts, and the plan owner's
 * approval. `farmHosts` is `farm.hosts`.
 *
 * - The runner is never a person's own agent (REFUSED_AGENTS), by its name or by a host label in any of its four fields.
 * - Each DID names its URL's host: the VTA DID the VTA URL's, community C's DID the community URL's.
 * - Every host in the four fields is a Farm host, and none is the live shared stack's (`keyring-vti-*.ngrok.app`).
 * - `writesApproved` names who approved the writes and the date (YYYY-MM-DD); the run itself also needs LAB_FARM_RUN
 *   (farmRunProblems).
 */
export function runnerProblems(name, entry, farmHosts = []) {
  if (REFUSED_AGENTS.includes(String(name).toLowerCase()))
    return [`the runner ${name} is a person's own agent (${REFUSED_AGENTS.join(", ")}): a farm target is a Farm runner, never one of those`];
  if (!entry || typeof entry !== "object") return [`farm.runners has no runner named ${name}: add its entry (README, "The target")`];
  const out = [];
  const at = (k) => `farm.runners.${name}.${k}`;
  if (!isHttps(entry.vtaUrl)) out.push(`${at("vtaUrl")} is not an https URL (the runner's VTA)`);
  if (!DID.test(String(entry.vtaDid ?? ""))) out.push(`${at("vtaDid")} is not a DID (the runner's VTA)`);
  if (!DID.test(String(entry.communityDid ?? ""))) out.push(`${at("communityDid")} is not a DID (community C's VTC)`);
  if (!isHttps(entry.communityUrl)) out.push(`${at("communityUrl")} is not an https URL (community C's VTC)`);
  for (const k of HOST_FIELDS) {
    for (const h of hostsNamedIn(entry[k])) {
      const agent = h.split(".").find((label) => REFUSED_AGENTS.includes(label));
      if (agent) out.push(`${at(k)} names ${h}, whose label ${agent} is a person's own agent: never a farm target's`);
      if (isLiveStackHost(h)) out.push(`${at(k)} names ${h}, the live shared stack's host (keyring-vti-*.ngrok.app): never a farm target's`);
      else if (!isFarmHost(h, farmHosts)) out.push(`${at(k)} names ${h}, which is not a Farm host (${farmHosts.join(", ")})`);
    }
  }
  for (const [didKey, urlKey] of [["vtaDid", "vtaUrl"], ["communityDid", "communityUrl"]]) {
    const urlHost = isHttps(entry[urlKey]) ? hostOf(entry[urlKey]) : "";
    const dh = didHost(entry[didKey]);
    if (urlHost && DID.test(String(entry[didKey] ?? "")) && dh !== urlHost)
      out.push(`${at(didKey)} names ${dh ? `the host ${dh}` : "no host"}, not ${urlHost}, ${at(urlKey)}'s host: a DID and its URL are one service`);
  }
  if (typeof entry.writesApproved !== "string" || !entry.writesApproved.trim())
    out.push(`${at("writesApproved")} is empty: a farm run writes on the runner (the link's grant, the agent's entry) only once Keyring's plan owner has approved those writes; say who approved them and when`);
  else if (!ISO_DATE.test(entry.writesApproved))
    out.push(`${at("writesApproved")} names no date (YYYY-MM-DD): say who approved the writes on the runner, and when`);
  return out;
}

/** Every reason the config's target cannot be used; empty when it can. A local target needs nothing more. */
export function targetProblems(config) {
  const { target, problems } = parseTarget(config?.target);
  if (problems.length) return problems;
  if (target.kind === "local") return [];
  const out = [];
  if (!parseVersion(config?.farm?.vtaFloor)) out.push("farm.vtaFloor is not a version (the lowest VTA a farm run pairs against)");
  const hosts = Array.isArray(config?.farm?.hosts) ? config.farm.hosts : [];
  return [...out, ...runnerProblems(target.runner, config?.farm?.runners?.[target.runner], hosts)];
}

/**
 * Why this run may not go ahead on a farm target: the per-run yes. `writesApproved` in the file is the record; each run
 * also needs LAB_FARM_RUN set to the target's runner, for that run, once the plan owner has said yes to it. The value
 * can only refuse: it never picks the target, which comes from lab.config.json alone. A local target needs nothing.
 */
export function farmRunProblems(s) {
  if (s.target?.kind !== "farm") return [];
  if (s.farmRun === s.target.runner) return [];
  const r = s.target.runner;
  return [
    `a farm run on ${r} needs LAB_FARM_RUN=${r}, set for this run once the plan owner has said yes to it` +
      (s.farmRun ? ` (LAB_FARM_RUN is ${s.farmRun})` : ""),
  ];
}

/** The settings' `target`: the kind, and on a farm target the runner's name, VTA, community C and approval. */
export function resolveTarget(config) {
  const { target } = parseTarget(config.target);
  if (target.kind === "local") return { kind: "local" };
  const r = config.farm.runners[target.runner];
  return {
    kind: "farm",
    runner: target.runner,
    vtaUrl: r.vtaUrl.replace(/\/+$/, ""),
    vtaDid: r.vtaDid,
    communityDid: r.communityDid,
    communityUrl: r.communityUrl.replace(/\/+$/, ""),
    writesApproved: r.writesApproved,
    vtaFloor: config.farm.vtaFloor,
  };
}

export const isFarm = (s) => s.target?.kind === "farm";

/** How a target is named in a log line, the DRY print and the companion. */
export function targetLine(t) {
  if (t?.kind !== "farm") return "local: Keyring's local lab (ref-25's lab VTA and mediator, started here)";
  return `farm: the Farm runner ${t.runner}, its VTA ${t.vtaDid} at ${t.vtaUrl}, and community C ${t.communityDid} at ${t.communityUrl}`;
}

/**
 * The Farm hosts a farm target is allowed to name: exactly the hosts in its runner's VTA and community C (their URLs
 * and DIDs). The Farm tools and the gate's Farm variables stay refused; a local target is allowed none.
 */
export function allowedFarmHosts(t, farmHosts) {
  if (t?.kind !== "farm") return [];
  return [...new Set(farmHostsIn([t.vtaUrl, t.vtaDid, t.communityUrl, t.communityDid].join("\n"), farmHosts))];
}

/** `[major, minor, patch]` of a version string ("0.87.2", "v0.84"), or null. */
export function parseVersion(v) {
  const m = String(v ?? "").trim().match(VERSION);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}

/** Whether version `v` is below `floor`; an unreadable `v` counts as below (the run cannot show it is not). */
export function versionBelow(v, floor) {
  const a = parseVersion(v);
  const b = parseVersion(floor);
  if (!b) throw new Error(`not a version floor: ${floor}`);
  if (!a) return true;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** Why a farm run stops before pairing: the runner's VTA, as read at the start, is below the floor or unreadable. */
export function vtaFloorProblems(version, floor) {
  if (!parseVersion(version)) return [`the runner's VTA version could not be read (${version || "nothing"}): the run stops before pairing, as for a VTA below ${floor}`];
  if (versionBelow(version, floor)) return [`the runner's VTA is ${version}, below ${floor}: the run stops before pairing`];
  return [];
}

/** The `version` a service's `/health` answer names (`{"status":"ok","version":"0.87.2"}`), or "". */
export function healthVersion(text) {
  try {
    const i = String(text).indexOf("{");
    const v = i < 0 ? "" : JSON.parse(String(text).slice(i)).version;
    return typeof v === "string" ? v.trim() : "";
  } catch {
    return "";
  }
}
