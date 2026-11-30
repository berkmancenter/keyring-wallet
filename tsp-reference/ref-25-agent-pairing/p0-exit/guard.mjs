// guard.mjs: the lab, and only the lab. Pure checks; nothing here contacts anything.
//
// The run talks to whatever the lab directory's status files name, so the checks are on that directory and on every
// host a call would reach. A refusal is a thrown `Refusal`, which the run prints and exits 2 on.

import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

export class Refusal extends Error {}

/** Hosts this run never talks to, whatever else is set: the live shared stack's, the sign-in portal's and the Farm's. */
export const DENIED_HOSTS = [
  { pattern: /^keyring-vti-/i, why: "keyring-vti-* is the live shared stack's domain space" },
  { pattern: /^keyring-signin-/i, why: "keyring-signin-* is the live sign-in portal's domain space" },
  { pattern: /(^|\.)ic3\.dev$/i, why: "ic3.dev is the VTA Farm" },
  { pattern: /(^|\.)firstperson\.dev$/i, why: "firstperson.dev is the Farm's" },
];

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** `true`, or the reason this host is on the denied list. */
export function deniedHost(host) {
  const found = DENIED_HOSTS.find(({ pattern }) => pattern.test(host));
  return found ? found.why : undefined;
}

/**
 * The lab directory, resolved. Refuses when it is unset (there is no default: the usual stack directory,
 * ~/vti-stack, is the live shared stack's), when it does not exist, and when it IS the live stack's directory after
 * symbolic links are resolved on both sides, so a link to the live stack does not pass. A directory inside
 * ~/vti-stack (ref-25's own ~/vti-stack/agent-connect-lab) is a lab and is allowed.
 */
export function labDir(env, { home = homedir(), realpath = realpathSync } = {}) {
  if (env.LAB_ALLOW_LIVE_DOMAINS === "1") {
    throw new Refusal("LAB_ALLOW_LIVE_DOMAINS=1 is the live shared stack's override, and this run never goes there. Unset it.");
  }
  const given = env.LAB_STACK_DIR;
  if (!given) {
    throw new Refusal("LAB_STACK_DIR is not set. Set it to the ref-25 lab's directory (what lab/vta.sh calls LAB_DIR). There is no default: ~/vti-stack is the live shared stack's.");
  }
  if (!isAbsolute(given)) throw new Refusal(`LAB_STACK_DIR must be an absolute path, not '${given}'.`);
  let dir;
  try {
    dir = realpath(given);
  } catch {
    throw new Refusal(`LAB_STACK_DIR names no directory: ${given}`);
  }
  let live;
  try {
    live = realpath(join(home, "vti-stack"));
  } catch {
    live = join(home, "vti-stack");
  }
  if (dir === live) {
    throw new Refusal(`LAB_STACK_DIR resolves to ${live}, the live shared stack's directory. Name the lab's own directory.`);
  }
  // An ancestor of the live stack's directory (the home folder, the root) would hold the live stack inside it.
  const down = relative(dir, live);
  if (down && !down.startsWith("..") && !isAbsolute(down)) {
    throw new Refusal(`LAB_STACK_DIR (${dir}) contains the live shared stack's directory (${live}). Name the lab's own directory.`);
  }
  return dir;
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
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * A URL this run would call. It must be on loopback, or on a tunnel host the operator listed by its exact name; a
 * denied host is refused even when listed. Returns the host.
 */
export function callableUrl(url, what, { tunnels = [] } = {}) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Refusal(`${what} is not a URL: ${url}`);
  }
  const host = parsed.hostname.toLowerCase();
  const denied = deniedHost(host);
  if (denied) throw new Refusal(`${what} is at ${host}: ${denied}. This run is for the local lab only.`);
  if (LOOPBACK_HOSTS.has(host)) return host;
  if (tunnels.includes(host)) return host;
  throw new Refusal(`${what} is at ${host}, which is not loopback. If it is this lab's own tunnel, list that exact host in LAB_TUNNEL_HOSTS.`);
}

/** The host a `did:webvh` or `did:web` names, or undefined for a DID with no host (did:key, did:peer). */
export function hostOfDid(did) {
  const parts = String(did).split(":");
  if (parts[1] === "webvh") return decodeURIComponent(parts[3] ?? "").split(":")[0].toLowerCase() || undefined;
  if (parts[1] === "web") return decodeURIComponent(parts[2] ?? "").split(":")[0].toLowerCase() || undefined;
  return undefined;
}

/** A DID this run would address. Its host, when it has one, must not be a denied host. */
export function addressableDid(did, what) {
  const host = hostOfDid(did);
  const denied = host ? deniedHost(host) : undefined;
  if (denied) throw new Refusal(`${what} (${did}) is at ${host}: ${denied}. This run is for the local lab only.`);
  return host;
}
