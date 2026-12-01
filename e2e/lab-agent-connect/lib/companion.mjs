/**
 * The lab leg's dated run companion (docs/plans/agent-connect-plan/<date>-<initials>[-n].md): each walk row's result
 * from one run, with the pairing and the lab it ran on. It is written in the two-part form the plan checker holds a
 * companion to (docs/plans/CLAUDE.md; scripts/plans/check-plans.ts), and is never revised: each run writes its own.
 *
 * The evidence rule: a row is "reached" only when the walk reached its marker in this run; a row that needs the local
 * lab community is recorded as "waits on the local lab community", never as passed; a row not walked keeps its reason.
 *
 * Pure: everything is an argument. legRun.mjs reads the walk's JSON, copies the screenshots and writes the file.
 *
 * @module e2e/lab-agent-connect/lib/companion
 */

/** Initials from a person's name, as the companions are named: "Brendan A. Miller" is `bam`. */
export function initialsOf(name) {
  const words = String(name ?? "").split(/[\s.]+/).filter((w) => /^[A-Za-z]/.test(w));
  return words.map((w) => w[0].toLowerCase()).join("");
}

/** The companion's file name: `<date>-<initials>.md`, or `-2`, `-3` … when that person has one for the day. */
export function companionName(date, initials, existing) {
  const taken = new Set(existing);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`not a date: ${date}`);
  if (!/^[a-z]{2,4}$/.test(initials)) throw new Error(`initials must be two to four lowercase letters: ${initials}`);
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? `${date}-${initials}.md` : `${date}-${initials}-${n}.md`;
    if (!taken.has(name)) return name;
  }
  throw new Error(`no free companion name for ${date}-${initials}`);
}

/** One row per planned state, with what this run did with it. `kind`: reached, failed, waits, notReached or stopped. */
export function walkRows(plan, results) {
  const byId = new Map(results.map((r) => [r.id, r]));
  return plan.map((p) => {
    const r = byId.get(p.id);
    let kind;
    let outcome;
    if (p.status === "waits") [kind, outcome] = ["waits", p.reason];
    else if (p.status === "notReached") [kind, outcome] = ["notReached", `not reached: ${p.reason}`];
    else if (!r) [kind, outcome] = ["stopped", "not walked: the walk stopped before it"];
    else if (r.outcome === "reached") [kind, outcome] = ["reached", "reached"];
    else [kind, outcome] = ["failed", r.outcome];
    return {
      id: p.id,
      manifest: p.manifest ?? null,
      extra: p.extra ?? null,
      frame: p.frame ?? null,
      screenshot: r?.screenshot ?? "",
      kind,
      outcome,
    };
  });
}

/** How many rows of each kind. */
export function tally(rows) {
  const t = { reached: 0, failed: 0, waits: 0, notReached: 0, stopped: 0 };
  for (const r of rows) t[r.kind]++;
  return t;
}

const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
const short = (sha) => (sha ? `\`${String(sha).slice(0, 9)}\`` : "(not given)");

/** The pairing's line, in words. */
export function pairingLine(pair) {
  if (!pair) return "not run in this run";
  if (pair.outcome === "paired")
    return `paired: the agent signs in as \`${pair.agentDid}\`; ${pair.numberAsked ? `the phone asked for the number and the terminal's \`${pair.numberTyped}\` was typed` : "the phone asked for no number (the P0 fallback: no VTA serves `auth/oob`)"}; Approve answered with ${pair.fingerprintTouches} fingerprint touch(es)${pair.granterDid ? `; the granter \`${pair.granterDid}\` declared by hand (\`pair --granter-did\`, a declared lab deviation, D51)` : ""}`;
  if (pair.outcome === "waits") return `${LAB_WAITS_PREFIX}${pair.why ? ` (${pair.why.replace(/^waits on the local lab community:?\s*/, "")})` : ""}`;
  return `failed: ${pair.error ?? "no result"}`;
}
const LAB_WAITS_PREFIX = "waits on the local lab community";

/**
 * The companion's text. `run`: `{ date, runId, target, farmVersions, pins, lab: { vtaDid, mediatorDid }, emulator:
 * { avd, serial }, app: { commit }, pair, rows, walkFatal, shots: (row) => relative link or "" }`. `target` is the
 * settings' (target.mjs; absent means local); on a farm target `farmVersions` is `{ vta, vtc }` as read at the start.
 */
export function runCompanion(run) {
  const t = tally(run.rows);
  const shot = (r) => {
    const link = run.shots?.(r) ?? "";
    return link ? `[${link.split("/").pop()}](${link})` : "";
  };
  const p = run.pins;
  const farm = run.target?.kind === "farm";
  const tg = run.target;
  const v = run.farmVersions ?? {};
  const against = farm
    ? `against the Farm runner \`${tg.runner}\` (its VTA at vta ${v.vta ?? "(not read)"}, community C at vtc ${v.vtc ?? "(not read)"})`
    : `against the lab VTA (vta ${p.vta.version})`;
  const setup = farm
    ? [
        `- **Target:** farm, the Farm runner \`${tg.runner}\`; its writes approved: ${cell(tg.writesApproved)}.`,
        `- **Runner VTA:** \`${tg.vtaDid}\` at ${tg.vtaUrl}; vta ${v.vta ?? "(not read)"}, as read from its \`/health\` at the start (the floor is ${tg.vtaFloor}).`,
        `- **Community C:** \`${tg.communityDid}\` at ${tg.communityUrl}; vtc ${v.vtc ?? "(not read)"}, as read from its \`/health\` at the start.`,
        "- **Lab VTA and mediator:** not started (a farm target).",
      ]
    : [
        "- **Target:** local, Keyring's local lab.",
        `- **Lab VTA:** vta ${p.vta.version} at ${short(p.vta.commit)}, ${p.vta.profile}, sha256 \`${p.vta.sha256.slice(0, 12)}…\`; DID \`${run.lab?.vtaDid ?? "(not started)"}\`.`,
        `- **Lab mediator:** v${p.mediator.version} at ${short(p.mediator.commit)}, ${p.mediator.profile}, ${p.mediator.mode} mode, sha256 \`${p.mediator.sha256.slice(0, 12)}…\`.`,
      ];
  const lines = [
    `# ${run.date} — The agent connect lab leg, run ${run.runId}: the walk after pairing`,
    "",
    "Companion to [`../agent-connect-plan.md`](../agent-connect-plan.md). Not revised afterwards: each run of the lab leg",
    "(`e2e/lab-agent-connect/run.mjs`) writes its own dated companion.",
    "",
    "## Summary",
    "<!-- plan-part: human -->",
    "",
    "> **Human part: for people deciding and reviewing.** What was recorded and what it asks for. The findings below are",
    "> authoritative; if the two disagree, the findings win.",
    "",
    `One run of the lab leg on ${run.date}, on its own emulator ${against}. The pairing:`,
    `${pairingLine(run.pair)}.`,
    "",
    `Of the walk's ${run.rows.length} rows: **${t.reached} reached**, ${t.failed} failed on their route, ${t.waits} wait on the`,
    `local lab community, ${t.notReached} are not reached by this walk (each with its reason) and ${t.stopped} were not walked`,
    "because the walk stopped first. A row that waits on the community is not a pass: it is walked again once the",
    "community is online.",
    ...(run.walkFatal ? ["", `**The walk stopped:** ${cell(run.walkFatal)}. Its rows after that are "not walked".`] : []),
    "",
    "<!-- plan-part: precision -->",
    "",
    "> **Precision part: for implementers and agents.** Each row with its evidence. A bare `§n` means the plan's",
    "> section n.",
    "",
    "## Findings and decisions",
    "",
    "### 1. SETUP, what ran",
    "",
    ...setup,
    `- **Plugin:** \`${p.plugin.repository}\` at ${short(p.plugin.commit)} (\`${p.plugin.branch}\`).`,
    `- **Device:** emulator \`${run.emulator.avd}\` as \`${run.emulator.serial}\`, the lab leg's own.`,
    `- **App:** a Test build at ${short(run.app?.commit)}.`,
    `- **Run:** \`${run.runId}\`; every step's outcome is in that run's \`run.json\`.`,
    "",
    "### 2. RESULT, the pairing",
    "",
    `- ${pairingLine(run.pair)}.`,
    "",
    "### 3. RESULT, every walk row",
    "",
    "| State | Manifest | Frame | Screenshot | Outcome |",
    "|---|---|---|---|---|",
    ...run.rows.map(
      (r) =>
        `| \`${r.id}\`${r.extra ? ` (not in the catalogue: ${cell(r.extra)})` : ""} | ${r.manifest ? `\`${r.manifest}\`` : "(none)"} | ${r.frame ?? "(no frame)"} | ${shot(r)} | ${r.kind === "reached" ? "**reached**" : cell(r.outcome)} |`,
    ),
    "",
    "### 4. The rule applied",
    "",
    "- A row is reached only when the walk reached its marker in this run, with its screenshot beside its frame. Every",
    "  difference from the frame still needs a disposition (fixed, mockup updated, or accepted), which this file does",
    "  not give.",
    `- A row that needs the local lab community (a room, two personas, or, while the phone holds no persona, anything`,
    `  behind "Connect an agent") is recorded as "${LAB_WAITS_PREFIX}", never as passed.`,
    "",
  ];
  return lines.join("\n");
}

/** The next free row number of the plan's review index (section 12): its rows link a companion each. */
export function nextReviewRow(planText) {
  const ns = [...String(planText ?? "").matchAll(/^\| (\d+) \| \[`agent-connect-plan\//gm)].map((m) => Number(m[1]));
  return ns.length ? Math.max(...ns) + 1 : 1;
}

/** The screenshots' folder beside the companion: `2026-11-30-bam.md` keeps them in `walk-2026-11-30-bam/`. */
export const shotsFolder = (file) => `walk-${file.replace(/\.md$/, "")}`;

/** The review-index row to add to the plan's section 12 with the companion, in the same commit. */
export const reviewIndexRow = (rev, file, run) => {
  const t = tally(run.rows);
  return `| ${rev} | [\`agent-connect-plan/${file}\`](./agent-connect-plan/${file}): the lab leg's run \`${run.runId}\`: the pairing ${run.pair?.outcome === "paired" ? "paired" : cell(pairingLine(run.pair))}; the walk ${t.reached} reached, ${t.failed} failed, ${t.waits} waiting on the local lab community, ${t.notReached} not reached by this walk, ${t.stopped} not walked |`;
};
