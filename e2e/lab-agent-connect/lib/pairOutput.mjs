/**
 * What the plugin's `vta-agent-memory pair` printed, read as a person reads their terminal: the link to paste into the
 * phone, the temporary DID, the VTA it pairs with, the number (when it shows one), and how it ended. Pure: the text is
 * the argument. Written against the pinned fork's `pair` (src/main.rs, `async fn pair`, at the commit in
 * lab.config.json), whose lines are:
 *
 *     Scan this with Keyring on your phone, or open the link there:
 *     <the QR code>
 *       https://link.trustoverip.org/t#_from=…&_id=…&_exp=…&_type=/vti/flow/agent-connect/0.1[&_scope=…]
 *       vta         did:webvh:…
 *       temp DID    did:key:…
 *     Waiting for your approval on the phone. The link works for 300 s.
 *     Approved. This agent now signs in as did:key:…
 *
 * The plugin's default `pair` (from d78a398) prints these lines again; the D63 flow, with the number below, is
 * selected with `--d63` or VTA_AGENT_MEMORY_PAIR_D63=1. After a `--force` or a new `--name` it may print "The old
 * agent <name> (paired <day>), did:… was removed from your VTA." (#112); the lab never passes either.
 *
 * The number, with `--d63`. The plugin from b787eb2db on (src/main.rs `pair`, src/connect/pair_protocol/terminal.rs and number.rs)
 * prints no `vta` line, and after the phone scans the code it shows
 *
 *     A phone scanned this code. If that wasn't you, press Ctrl-C.
 *     Type this number on your phone: 004 217
 *     Waiting for your approval on the phone.
 *
 * with a six-digit number in two groups of three (typed on the phone with spaces and hyphens allowed); the number
 * line goes to the controlling terminal or the notice file, not standard output. The reader returns it as six
 * digits, "004217", leading zeros kept. The older description follows. At the commit before that the plugin pairs by the plan's P0 fallback (§3.2): no VTA serves `auth/oob` (vta 0.87.2
 * included), so there is no number, and the phone asks for none. The `deviceEnrol` path has the terminal show the
 * number it got from `redeem` (§3.2 step 5: two digits by the specification, four as the plan asks). `number` is read
 * from any line that names a number and gives two, four or six digits ("number 42", "Number: 4271", "match number  42",
 * "Type this number on your phone: 004 217"); a line naming a number with any other count of digits is refused rather
 * than guessed at.
 *
 * @module e2e/lab-agent-connect/lib/pairOutput
 */

const LINK = /https:\/\/[^\s]+\/t#[^\s]*_type=[^\s]*\/vti\/flow\/agent-connect\/[^\s]*/;
const OOB_LINK = /https:\/\/[^\s]+\/t#[^\s]*_type=[^\s]*\/vti\/flow\/sign-in\/[^\s]*/;
const FIELD = (name) => new RegExp(`^\\s*${name}\\s{2,}(did:\\S+)\\s*$`, "m");
// Digits, in one run or in groups split by a space or hyphen ("004 217"), as the phone's entry allows.
const NUMBER_LINE = /\bnumber\b[^0-9\n]{0,24}(\d+(?:[ -]\d+)*)\b/i;
/** The digit counts a number may have: two (the specification), four (the plan), six (the pinned plugin's `004 217`). */
const NUMBER_DIGITS = [2, 4, 6];

/** The pairing as printed so far: `{ link, flow, vtaDid, tempDid, number, approved, agentDid, refusal }`. */
export function readPairOutput(text) {
  const t = String(text ?? "");
  const link = t.match(LINK)?.[0] ?? t.match(OOB_LINK)?.[0] ?? null;
  const flow = !link ? null : LINK.test(link) ? "agent-connect" : "auth/oob";
  const num = t.match(NUMBER_LINE);
  let number = null;
  let numberProblem = null;
  if (num) {
    const digits = num[1].replace(/[ -]/g, "");
    if (NUMBER_DIGITS.includes(digits.length)) number = digits;
    else numberProblem = `the terminal names a number of ${digits.length} digits ("${num[0].trim()}"): not two, four or six`;
  }
  const approved = t.match(/^Approved\. This agent now signs in as (did:\S+)/m);
  return {
    link,
    flow,
    vtaDid: t.match(FIELD("vta"))?.[1] ?? null,
    tempDid: t.match(FIELD("temp DID"))?.[1] ?? null,
    number,
    numberProblem,
    approved: Boolean(approved),
    agentDid: approved?.[1] ?? null,
    refusal: refusalOf(t),
  };
}

/**
 * The plugin's own refusals, in its words (src/connect/pair.rs and the `pair` command), mapped to what they mean for
 * the run. A refusal ends the pairing; the run reports it and never works around it.
 */
export const REFUSALS = [
  { re: /is set up for the VTA (\S+), not (\S+)/, why: "the plugin is set up for another VTA" },
  { re: /the two VTA DIDs you typed differ/, why: "the VTA DID typed again differs" },
  { re: /already has a finished pairing with/, why: "this machine already has a working pairing (the plugin keeps it unless --force or a new --name is given; never --force here)" },
  { re: /a pairing is already under way/, why: "a pairing is already under way (the plugin's own state; never --force here)" },
  { re: /cannot go in a pairing link/, why: "what the agent asks for cannot go in a link" },
  { re: /link (has )?expired|no grant .* before the link/i, why: "the link expired before the grant" },
  { re: /^Error: (.+)$/m, why: "the plugin stopped" },
];

/** The first refusal the text shows, as `{ why, line }`, or null. */
export function refusalOf(text) {
  for (const r of REFUSALS) {
    const m = String(text).match(r.re);
    if (m) return { why: r.why, line: m[0].trim() };
  }
  return null;
}

/** A link's `_from`, decoded: for the fallback, the agent's temporary `did:key`. */
export function linkFrom(link) {
  const frag = String(link).split("#")[1] ?? "";
  for (const part of frag.split("&")) {
    const [k, v] = part.split("=");
    if (k === "_from") return decodeURIComponent(v ?? "");
  }
  return null;
}

/**
 * What the phone shows after the link is pasted, against what the terminal printed, as the step to take next:
 * - the phone asks for a number and the terminal shows one: type it;
 * - the phone asks for one the terminal never showed: stop (never guess, never pre-fill);
 * - the phone goes to Approve with no number: the P0 fallback, recorded as such;
 * - the phone ends the pairing: stop with its words.
 * `screen` is `number`, `approve`, `failure` or `other`.
 */
export function nextAfterLink(screen, out) {
  if (screen === "number") {
    if (out.numberProblem) return { action: "stop", why: out.numberProblem };
    if (!out.number) return { action: "stop", why: "the phone asks for the number, and the terminal shows none: nothing is typed" };
    return { action: "typeNumber", number: out.number };
  }
  if (screen === "approve")
    return out.flow === "agent-connect"
      ? { action: "approve", numberAsked: false, note: "the P0 fallback: no number match (§3.2, known weakness)" }
      : { action: "approve", numberAsked: false, note: "Approve with no number on an auth/oob link: recorded, not expected" };
  if (screen === "failure") return { action: "stop", why: "the phone ended the pairing" };
  return { action: "stop", why: "the phone showed neither the number, Approve nor an end" };
}
