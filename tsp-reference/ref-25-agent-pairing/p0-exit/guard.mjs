// guard.mjs: the lab, and only the lab. Pure checks; nothing here contacts anything.
//
// The run talks to whatever the lab directory's status files name, so the checks are on that directory, on every
// host a call would reach, and on the variables that could send a call elsewhere. A refusal is a thrown `Refusal`,
// which the run prints and exits 2 on.

import { realpathSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export class Refusal extends Error {}

/** The one folder inside the live stack's directory that is a lab: ref-25's own. */
export const LAB_INSIDE_LIVE = "agent-connect-lab";

/**
 * Hosts this run never talks to, whatever else is set: the live shared stack's, the sign-in portal's and the Farm's.
 * A prefix is matched on any label, so `eu.keyring-vti-x.example` is the live stack's too.
 */
export const DENIED_HOSTS = [
  { pattern: /(^|\.)keyring-vti-/i, why: "keyring-vti-* is the live shared stack's domain space" },
  { pattern: /(^|\.)keyring-signin-/i, why: "keyring-signin-* is the live sign-in portal's domain space" },
  { pattern: /(^|\.)ic3\.dev$/i, why: "ic3.dev is the VTA Farm" },
  { pattern: /(^|\.)firstperson\.dev$/i, why: "firstperson.dev is the Farm's" },
];

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:.]+\]|[0-9a-f]*:[0-9a-f:.]+)$/i;

/** A host as it is compared: lower case, and without the one trailing dot a fully qualified name may carry. */
export const plainHost = (host) => String(host).toLowerCase().replace(/\.$/, "");

/** The reason this host is on the denied list, or undefined. */
export function deniedHost(host) {
  const plain = plainHost(host);
  const found = DENIED_HOSTS.find(({ pattern }) => pattern.test(plain));
  return found ? found.why : undefined;
}

/** The home folders the live stack's directory could be under: the one `HOME` names, and the account's own. */
export function homes() {
  const found = [homedir()];
  try {
    found.push(userInfo().homedir);
  } catch {
    // An account with no entry: `HOME` is all there is.
  }
  return [...new Set(found.filter(Boolean))];
}

/** Whether two paths are one file: the same device and inode, so a spelling in another letter case does not differ. */
function sameFile(a, b, stat) {
  try {
    const [x, y] = [stat(a), stat(b)];
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

/** A path and every folder above it. */
function withAncestors(path) {
  const out = [path];
  for (let at = path; dirname(at) !== at; at = dirname(at)) out.push(dirname(at));
  return out;
}

/**
 * The lab directory, resolved. There is no default: the usual stack directory, ~/vti-stack, is the live shared
 * stack's. Refused: unset, relative, not a directory; the live directory itself, a link to it, a folder that holds
 * it, and any folder inside it but ref-25's own `agent-connect-lab`. Folders are compared as files (device and
 * inode), so another spelling of the same folder on a volume that ignores letter case is the same folder. The live
 * directory is looked for under `HOME` and under the account's own home folder, so a changed `HOME` hides nothing.
 * `variable` is the variable the directory is read from: P0_LAB_DIR, or P1_LAB_DIR for the P1 run (p1-exit).
 */
export function labDir(env, { homes: homeDirs = homes(), realpath = realpathSync, stat = statSync, variable = "P0_LAB_DIR" } = {}) {
  if (env.LAB_ALLOW_LIVE_DOMAINS) {
    throw new Refusal("LAB_ALLOW_LIVE_DOMAINS is the live shared stack's override, and this run never goes there. Unset it.");
  }
  const given = env[variable];
  if (!given) {
    // The phone walk's LAB_STACK_DIR is another directory (the lab community's stack), so it is never taken for this one.
    const walk = env.LAB_STACK_DIR ? " LAB_STACK_DIR is set, and is not read here: in the phone walk it names the lab community's stack, not the ref-25 lab." : "";
    throw new Refusal(`${variable} is not set. Set it to the ref-25 lab's directory (what lab/vta.sh calls LAB_DIR). There is no default: ~/vti-stack is the live shared stack's.${walk}`);
  }
  if (!isAbsolute(given)) throw new Refusal(`${variable} must be an absolute path, not '${given}'.`);
  let dir;
  try {
    dir = realpath(given);
    if (!stat(dir).isDirectory()) throw new Error("not a directory");
  } catch {
    throw new Refusal(`${variable} names no directory: ${given}`);
  }
  for (const home of homeDirs) {
    let live = join(home, "vti-stack");
    try {
      live = realpath(live);
    } catch {
      // No live directory under this home folder: the plain path still stands for it.
    }
    const is = (a, b) => a === b || sameFile(a, b, stat);
    if (is(dir, live)) {
      throw new Refusal(`${variable} resolves to ${live}, the live shared stack's directory. Name the lab's own directory.`);
    }
    // A folder that holds the live directory (the home folder, the root) holds the live stack.
    if (withAncestors(dirname(live)).some((above) => is(dir, above))) {
      throw new Refusal(`${variable} (${dir}) contains the live shared stack's directory (${live}). Name the lab's own directory.`);
    }
    // Inside the live directory, one folder is a lab; anything else there is the live stack's own.
    if (withAncestors(dirname(dir)).some((above) => is(above, live)) && !is(dir, join(live, LAB_INSIDE_LIVE))) {
      throw new Refusal(`${variable} (${dir}) is inside the live shared stack's directory (${live}). The one lab there is ${join(live, LAB_INSIDE_LIVE)}.`);
    }
  }
  return dir;
}

/**
 * The variables that would send the rung's own mediator cases to a mediator other than the lab's: its `run.mjs` takes
 * them in place of `lab/mediator.sh status`. Set, they are refused, and `labEnv` never passes them on.
 */
export const FOREIGN_MEDIATOR = ["MEDIATOR_DID", "MEDIATOR_MODE"];

export function noForeignMediator(env) {
  const set = FOREIGN_MEDIATOR.filter((name) => env[name] !== undefined && env[name] !== "");
  if (set.length) {
    throw new Refusal(`${set.join(" and ")} ${set.length > 1 ? "are" : "is"} set: the mediator cases would go to the mediator named there and not to this lab's. Unset ${set.length > 1 ? "them" : "it"}.`);
  }
}

/**
 * What a lab script (`lab/vta.sh status`, `lab/mediator.sh status`) or the rung's `run.mjs` reads from its environment,
 * and so all it is given, besides LAB_DIR. Built from this list, never copied from the caller's: no proxy variable, no
 * NODE_OPTIONS, no MEDIATOR_DID or MEDIATOR_MODE reaches it.
 */
export const CHILD_ENV = ["PATH", "HOME", "TMPDIR", "LAB_VTA_PORT", "LAB_MEDIATOR_PORT", "LAB_REDIS_PORT", "MEDIATOR_SRC"];

/** The environment a lab script or the rung's `run.mjs` is started with: the names above, and this lab directory. */
export function labEnv(env, dir) {
  const out = {};
  for (const name of CHILD_ENV) if (typeof env[name] === "string") out[name] = env[name];
  out.LAB_DIR = dir;
  return out;
}

/** Whether `path` (resolved) is inside `dir` (resolved). */
export function inside(dir, path) {
  const down = relative(dir, path);
  return Boolean(down) && !down.startsWith(`..${sep}`) && down !== ".." && !isAbsolute(down);
}

/** The exact tunnel hosts the operator listed for this lab (LAB_TUNNEL_HOSTS, comma-separated). */
export function tunnelHosts(env) {
  return (env.LAB_TUNNEL_HOSTS ?? "")
    .split(",")
    .map((host) => plainHost(host.trim()))
    .filter(Boolean);
}

/**
 * A URL this run would call. It must be on loopback, or on a tunnel host the operator listed by its exact name. A
 * denied host is refused even when listed, and so is a bare address: a tunnel is a name. Returns the host.
 */
export function callableUrl(url, what, { tunnels = [] } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Refusal(`${what} is not a URL: ${url}`);
  }
  if (!/^(https?|wss?):$/.test(parsed.protocol)) throw new Refusal(`${what} is not an http or WebSocket URL: ${url}`);
  const host = plainHost(parsed.hostname);
  const denied = deniedHost(host);
  if (denied) throw new Refusal(`${what} is at ${host}: ${denied}. This run is for the local lab only.`);
  if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return host;
  if (IP_LITERAL.test(host)) throw new Refusal(`${what} is at the address ${host}, which is not loopback. A tunnel is listed by name, never by address.`);
  if (tunnels.includes(host)) return host;
  throw new Refusal(`${what} is at ${host}, which is not loopback. If it is this lab's own tunnel, list that exact host in LAB_TUNNEL_HOSTS.`);
}

/** The host a `did:webvh` or `did:web` names, or undefined for a DID with no host (did:key, did:peer). */
export function hostOfDid(did) {
  const parts = String(did).split(":");
  const named = parts[1] === "webvh" ? parts[3] : parts[1] === "web" ? parts[2] : undefined;
  if (named === undefined) return undefined;
  let host = named;
  try {
    host = decodeURIComponent(named);
  } catch {
    // Left as written.
  }
  return plainHost(host.split(":")[0]) || undefined;
}

/** A DID this run would address: it must be a DID, and its host, when it has one, must not be a denied host. */
export function addressableDid(did, what) {
  if (typeof did !== "string" || !/^did:[a-z0-9]+:.+/.test(did)) throw new Refusal(`${what} is not a DID: ${JSON.stringify(did)}`);
  const host = hostOfDid(did);
  const denied = host ? deniedHost(host) : undefined;
  if (denied) throw new Refusal(`${what} (${did}) is at ${host}: ${denied}. This run is for the local lab only.`);
  return host;
}

/**
 * Where the run's files go. The default is inside the lab directory. Another place must not be the live stack's
 * directory or anything inside it (the lab folder there apart), checked on the nearest folder that exists.
 */
export function outDir(given, lab, { homes: homeDirs = homes(), realpath = realpathSync, stat = statSync } = {}) {
  const out = resolve(given);
  let existing = out;
  for (;;) {
    try {
      existing = join(realpath(existing), relative(existing, out));
      break;
    } catch {
      if (dirname(existing) === existing) break;
      existing = dirname(existing);
    }
  }
  if (existing === lab || inside(lab, existing)) return out;
  for (const home of homeDirs) {
    let live = join(home, "vti-stack");
    try {
      live = realpath(live);
    } catch {
      // As above.
    }
    const is = (a, b) => a === b || sameFile(a, b, stat);
    if (withAncestors(existing).some((above) => is(above, live))) {
      throw new Refusal(`--out (${out}) is in the live shared stack's directory (${live}). Write inside the lab directory, or somewhere else.`);
    }
  }
  return out;
}
