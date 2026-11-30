/**
 * What the lab leg refuses before it runs anything. Pure: each takes the settings, the environment or the plan, and
 * returns the reasons to refuse (empty when there are none).
 *
 * - Its own emulator: an AVD and a console port no gate leg uses, never the e2e gate's phone.
 * - No Farm calls: no step names a Farm host, a Farm tool or the gate's Farm configuration. On a farm target
 *   (target.mjs), the named runner's own hosts are the one exception (`farm.allowHosts`); the tools and variables are not.
 * - Public URLs that a phone's release build can reach: https, and not a Farm host.
 *
 * @module e2e/lab-agent-connect/lib/guards
 */

/** Why this emulator is not the lab's own: it is a gate AVD (named in the config or in a gate variable), or a gate port. */
export function emulatorProblems(emulator, env = {}) {
  const out = [];
  const gateAvds = new Set(emulator.gateAvds ?? []);
  for (const k of emulator.gateAvdEnv ?? []) if (env[k]) gateAvds.add(env[k]);
  if (gateAvds.has(emulator.avd))
    out.push(`the AVD ${emulator.avd} is one the e2e gate uses: the lab leg boots its own AVD only`);
  if ((emulator.gatePorts ?? []).includes(emulator.port))
    out.push(`the console port ${emulator.port} is one a gate leg uses (${emulator.serial}): the lab leg uses its own`);
  if (env.ANDROID_UDID && env.ANDROID_UDID !== emulator.serial)
    out.push(`ANDROID_UDID is ${env.ANDROID_UDID}, not the lab's own emulator ${emulator.serial}: unset it`);
  return out;
}

/** A host name as compared here: lowercase, without the trailing dot of a fully qualified name. */
export const normalHost = (host) => String(host ?? "").toLowerCase().replace(/\.+$/, "");

/** The host of `url`, as `normalHost` gives it; "" when it is not a URL. */
export const hostOf = (url) => {
  try {
    return normalHost(new URL(url).hostname);
  } catch {
    return "";
  }
};

/** Whether `host` is one of `farmHosts` or under one. */
export const isFarmHost = (host, farmHosts) =>
  farmHosts.some((f) => host === f.toLowerCase() || host.endsWith(`.${f.toLowerCase()}`));

/** Every Farm host named anywhere in `text` (a URL, an argument, an environment value). */
export function farmHostsIn(text, farmHosts) {
  const found = [];
  for (const m of String(text).matchAll(/[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    const h = m[0].toLowerCase();
    if (isFarmHost(h, farmHosts)) found.push(h);
  }
  return found;
}

/**
 * Why the plan would reach the Farm: a step running a Farm tool, an argument or an environment value naming a Farm
 * host, or a step handed the gate's Farm configuration. `steps` are plan steps (`{ id, cmd, args, env }`). A host in
 * `farm.allowHosts` (a farm target's runner: exactly its hosts) is not a reason.
 */
export function farmProblems(steps, farm) {
  const out = [];
  const base = (c) => String(c).split("/").pop();
  const allowed = new Set((farm.allowHosts ?? []).map((h) => h.toLowerCase()));
  const hosts = (text) => farmHostsIn(text, farm.hosts).filter((h) => !allowed.has(h));
  for (const s of steps) {
    if (!s.cmd) continue;
    if (farm.commands.includes(base(s.cmd))) out.push(`${s.id}: runs ${base(s.cmd)}, a Farm tool`);
    for (const a of s.args ?? []) for (const h of hosts(a)) out.push(`${s.id}: names the Farm host ${h}`);
    for (const [k, v] of Object.entries(s.env ?? {})) {
      if ((farm.envKeys ?? []).includes(k)) out.push(`${s.id}: is handed ${k}, the gate's Farm configuration`);
      for (const h of hosts(v)) out.push(`${s.id}: ${k} names the Farm host ${h}`);
    }
  }
  return out;
}

/** The live shared stack's public hosts (`keyring-vti-*.ngrok.app`): never the lab's. */
export const isLiveStackHost = (host) => /^keyring-vti-[^.]*\.ngrok\.app$/i.test(normalHost(host));

/** Why the public URLs cannot be used: each set one is https, not a Farm host, and not the live shared stack's. Unset is allowed here. */
export function publicUrlProblems(settings) {
  const out = [];
  for (const [name, url] of [
    ["LAB_VTA_PUBLIC_URL", settings.vta.publicUrl],
    ["LAB_MEDIATOR_PUBLIC_URL", settings.mediator.publicUrl],
  ]) {
    if (!url) continue;
    let u;
    try {
      u = new URL(url);
    } catch {
      out.push(`${name} is not a URL: ${url}`);
      continue;
    }
    if (u.protocol !== "https:") out.push(`${name} must be https (a release build refuses cleartext): ${url}`);
    if (isFarmHost(hostOf(url), settings.farm.hosts)) out.push(`${name} is a Farm host: the lab leg never calls the Farm`);
    if (isLiveStackHost(hostOf(url))) out.push(`${name} is the live shared stack's host (keyring-vti-*.ngrok.app): the lab uses its own`);
  }
  return out;
}

/**
 * Why a phone cannot reach the lab: a Test build is a release build and refuses cleartext, so both public URLs are
 * needed for a phone (companion 2026-11-28-al-2, findings 5 and 6). The plugin alone does not need them. On a farm
 * target the phone reaches the runner at its own https hosts, and the lab's are not used.
 */
export function phoneReachProblems(settings) {
  if (settings.target?.kind === "farm") return [];
  const missing = [
    ["LAB_VTA_PUBLIC_URL", settings.vta.publicUrl],
    ["LAB_MEDIATOR_PUBLIC_URL", settings.mediator.publicUrl],
  ].filter(([, v]) => !v);
  return missing.map(
    ([k]) =>
      `${k} is not set: a Test build refuses cleartext, so the phone reaches the lab only at an https host (see README, "Public hosts")`,
  );
}
