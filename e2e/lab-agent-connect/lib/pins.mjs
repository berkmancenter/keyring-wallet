/**
 * Is what is on disk what the config pins? Pure: the measured values are arguments (run.mjs measures them).
 *
 * @module e2e/lab-agent-connect/lib/pins
 */

/** Why the VTA binary is not the pinned one: missing, not executable, or another sha256. */
export function vtaPinProblems(pin, measured) {
  if (!measured.exists) return [`no VTA binary at ${measured.path}: put the pinned build there (README, "The pinned binaries")`];
  const out = [];
  if (!measured.executable) out.push(`${measured.path} is not executable`);
  if (measured.sha256 !== pin.sha256)
    out.push(`${measured.path} has sha256 ${measured.sha256}, not the pin's ${pin.sha256} (vta ${pin.version} at ${pin.commit.slice(0, 9)})`);
  return out;
}

/** Why the mediator checkout is not the pinned build: another commit, a binary missing, or another sha256. */
export function mediatorPinProblems(pin, measured) {
  if (!measured.exists) return [`no mediator checkout at ${measured.src}: put the pinned build there (README, "The pinned binaries")`];
  const out = [];
  if (measured.commit !== pin.commit) out.push(`${measured.src} is at ${measured.commit || "no commit"}, not the pin ${pin.commit}`);
  if (!measured.binExists) out.push(`no ${pin.binary} in ${measured.src}: build it (the pin's "build")`);
  else if (measured.sha256 !== pin.sha256)
    out.push(`${pin.binary} has sha256 ${measured.sha256}, not the pin's ${pin.sha256} (v${pin.version}, ${pin.profile})`);
  if (!measured.setupExists) out.push(`no ${pin.setupBinary} in ${measured.src}: build it (the pin's "build")`);
  return out;
}

/** Which of `needed` (command names) `has` says are missing. */
export const missingTools = (needed, has) => needed.filter((t) => !has(t));
