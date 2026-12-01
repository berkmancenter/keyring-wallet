/**
 * The base path's chat row (plan D51, §3.2 step 13): what the pairing has to declare so the agent can take Keyring's
 * introduction, and the step that starts the plugin's `serve` to take it.
 *
 * **The granter, a declared lab deviation.** The agent accepts Keyring's introduction only from its ACL entry's granter.
 * On the P0 fallback the phone writes that entry with `acl/grant`, so the granter is the phone's administrator DID
 * (`createdBy`). The plugin at the pin cannot read it from the VTA (vta-sdk 0.94.0's rotation does not hand back the
 * `acl/swap-key` answer), so it is declared by hand: `pair --granter-did <the phone's administrator DID>`. The lab reads
 * that DID as ref-25's administrator, from `acl/list/0.4` (the one unrestricted administrator besides itself, as
 * `hcp/stack.mjs manage phone` does), or takes LAB_GRANTER_DID. Never announced to testers; recorded in
 * `pair-result.json` and the run log as declared by hand.
 *
 * **The chat step** (`chat`), after the pairing: with LAB_CHAT=1 it starts the plugin's own `serve` in the pairing's
 * home, as Claude Code would (MCP over stdio), and waits a bounded time for the plugin to accept Keyring's introduction
 * (`connect-introduction.json` beside its config). Keyring's introduction sender is keyring #1298, not merged yet, so
 * until it is, the step is a known gap: skipped with its reason, never failed. Without LAB_CHAT=1 it is skipped the same
 * way and starts nothing.
 *
 * Everything here is pure except `readPhoneAdmin` (it signs in to the lab VTA) and the effect in legRun.mjs.
 *
 * @module e2e/lab-agent-connect/lib/chat
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { pickPhoneAdmin } from "./hcp.mjs";

/** Keyring's introduction sender: until it is in the build, the chat row cannot round-trip. */
export const INTRODUCTION_SENDER = "keyring #1298";

/** The deviation the granter is, as the run log and the README name it. */
export const GRANTER_DEVIATION =
  "the agent's granter declared by hand (pair --granter-did, plan D51): the plugin cannot read it from the VTA yet; a declared lab deviation, not announced to testers";

const DID = /^did:[a-z0-9]+:\S+$/;

/** `pair`'s flag for a declared granter: none when there is no DID; a value that is not a DID is refused. */
export function granterArgs(did) {
  if (!did) return [];
  if (!DID.test(did)) throw new Error(`the granter to declare is not a DID: ${String(did).slice(0, 80)}`);
  return ["--granter-did", did];
}

/** The granter `pair` printed it recorded ("granter <did> (declared by hand)"), or null. */
export function granterFromTerminal(text) {
  const m = String(text ?? "").match(/^\s*granter\s+(did:\S+)\s+\(declared by hand\)\s*$/m);
  return m ? m[1] : null;
}

/**
 * Where the pair driver gets the granter: `given` (GRANTER_DID), `acl-list` (the lab VTA's administrator seed and its
 * loopback URL, both needed), else `none`.
 */
export function granterSource({ given = "", adminSeedFile = "", baseUrl = "" } = {}) {
  if (given) return "given";
  if (adminSeedFile && baseUrl) return "acl-list";
  return "none";
}

/**
 * The phone's administrator DID at the lab VTA: every `acl/list/0.4` page read as ref-25's administrator, then the one
 * unrestricted administrator besides it (hcp.mjs, pickPhoneAdmin). `deps` (`signIn`, `call`, `identity`) replace
 * ref-25's client in tests. Resolves to `{ did }` or `{ error }`.
 */
export async function readPhoneAdmin({ repo, baseUrl, vtaDid, adminSeedFile }, deps) {
  let d = deps;
  if (!d) {
    const r25 = join(repo, "tsp-reference", "ref-25-agent-pairing");
    const { readFileSync } = await import("node:fs");
    const { signIn, call } = await import(pathToFileURL(join(r25, "vta.mjs")).href);
    const { identityFromSeed } = await import(pathToFileURL(join(r25, "identity.mjs")).href);
    const identity = identityFromSeed(Uint8Array.from(Buffer.from(readFileSync(adminSeedFile, "utf8").trim(), "hex")));
    d = { signIn, call, identity };
  }
  const session = await d.signIn({ baseUrl, vtaDid, identity: d.identity });
  const entries = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const a = await d.call(session, "acl/list/0.4", cursor ? { cursor } : {});
    if (!a.ok) return { error: `acl/list/0.4 refused: ${a.status} ${a.code ?? ""} ${a.message ?? ""}`.trim() };
    entries.push(...(a.payload?.entries ?? []));
    cursor = a.payload?.nextCursor;
    if (!cursor) break;
  }
  return pickPhoneAdmin(entries, d.identity.did);
}

/** The plugin's environment in a home of its own (its config and session store), for `pair` and `serve` alike. */
export function pluginEnv(home, base = process.env) {
  return { ...base, HOME: home, XDG_CONFIG_HOME: join(home, ".config"), VTA_AGENT_MEMORY_CONFIG: join(home, "config.json") };
}

/** The introduction the plugin last accepted, beside its config (the plugin's connect/owner.rs). */
export const introductionPath = (home) => join(home, "connect-introduction.json");

/** What the step sends `serve` first, as an MCP client does: `initialize`, then `notifications/initialized`. */
export function mcpHello(id = 1) {
  return [
    {
      jsonrpc: "2.0",
      id,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "lab-agent-connect", version: "1" } },
    },
    { jsonrpc: "2.0", method: "notifications/initialized" },
  ]
    .map((m) => `${JSON.stringify(m)}\n`)
    .join("");
}

/** What `serve` printed on stdout so far: whether it answered `initialize` (id), and its channel notifications. */
export function readServe(text, id = 1) {
  let initialized = false;
  const channel = [];
  for (const line of String(text ?? "").split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      continue;
    }
    if (m.id === id && m.result) initialized = true;
    if (m.method === "notifications/claude/channel") channel.push(m.params ?? {});
  }
  return { initialized, channel };
}

/** Why the chat step does not run in this run, or null when it does. */
export function chatSkip(s, ctx) {
  if (!s.chat?.on)
    return `known gap: the chat round trip waits on Keyring's introduction sender (${INTRODUCTION_SENDER}, not merged); LAB_CHAT=1 starts the plugin's serve for it`;
  if (ctx.pair && ctx.pair.outcome !== "paired") return `no agent paired in this run (pair: ${ctx.pair.outcome})`;
  if (ctx.pair && !ctx.pair.granterDid)
    return `known gap: no granter was declared at pair (${ctx.pair.granterWhy ?? "none found"}), so the plugin refuses Keyring's introduction (D51)`;
  return null;
}

/**
 * The step's end, from what it saw: `serve` must answer MCP's `initialize` (else it failed); an introduction accepted
 * passes; none within the wait is a known gap while Keyring's sender is unmerged.
 */
export function chatOutcome({ initialized, introduced, granter, waitMin }) {
  if (!initialized) return { failed: "the plugin's serve did not answer MCP initialize" };
  if (introduced) return { ok: `serve took Keyring's introduction from the declared granter ${granter}` };
  return {
    skipped: `known gap: serve ran ${waitMin} min and took no introduction from ${granter}; Keyring's introduction sender is ${INTRODUCTION_SENDER}, not merged`,
  };
}

/** The chat step, after the pairing: the plugin's `serve` in the pairing's home (legRun.mjs, `chatServe`). */
export function chatSteps(s) {
  return [
    {
      id: "chat",
      title: `the chat row: the plugin's serve in the pairing's home takes Keyring's introduction from the declared granter (D51; LAB_CHAT=1, at most ${s.chat?.waitMin ?? 5} min)`,
      phase: "leg",
      effect: "chatServe",
      skip: (ctx) => chatSkip(s, ctx),
      describe: (ctx) => [
        `runs ${s.plugin.bin} serve with VTA_AGENT_MEMORY_CONFIG=${join(ctx.runDir, "plugin-home", "config.json")}; sends MCP initialize`,
        `waits for ${introductionPath(join(ctx.runDir, "plugin-home"))}; then stops serve; its stderr in serve.log`,
      ],
    },
  ];
}
