/**
 * The HCP demo script's iOS driver: a stub. Every method of lib/hcpScript.mjs's interface is here and refuses with
 * what it has to do, so `PLATFORM=ios node e2e/run-agent-connect-hcp.mjs` stops at the first step with that message.
 * The README's "The HCP phase on iOS" says how to fill it in and run it; drivers/hcpAndroid.mjs is the model. The
 * testIDs are the same on both platforms (`byTestId` reads them as accessibility ids on iOS).
 *
 * @module e2e/lab-agent-connect/drivers/hcpIos
 */
import { HCP_DRIVER_METHODS } from "../lib/hcpScript.mjs";

/** What each method does on iOS, for the refusal and the README. */
export const IOS_TODO = Object.freeze({
  prepare: "createSession('ios', iosCaps()) with noReset, restart the app, unlock with the PIN (agent connect and HCP are on in every build)",
  startConnect: "tap MyAgent, AgentListConnect; type the name into HcpConnectNameField; HcpConnectNameContinue; wait for ConnectScan",
  pasteLink: "ConnectScanPaste, type the link into ConnectScanLink, ConnectScanLinkContinue",
  typeNumber: "wait for ConnectNumberField; type the number; ConnectNumberContinue; return { asked }",
  readApprove: "wait for HcpApprove; return { shown, text }",
  approve: "tap HcpApproveButton; answer Face ID (simulator: `xcrun simctl` / Appium `mobile: sendBiometricMatch` {type: 'faceId', match: true}; a device: a person, attended); return { touches }",
  waitConnected: "wait for ConnectConnected (or HcpConnectEnd / ConnectFailure); go back; return { connected }",
  openAgent: "MyAgent; AiAgentsYourProfile (the readers are on Your profile, never in the AI agents list); tap the HcpAgentRow holding the name; wait for HcpAgentDetails",
  answersOn: "HcpAnswersSwitch, HcpAnswersSheet, HcpAnswersConfirm (and Face ID if asked); return { value: 'On'|'Off', outcome }",
  addMemory: "HcpAgentDetailsNewMemory, type into HcpNewMemoryField, HcpNewMemorySave; return { saved: the view closed, outcome: HcpNewMemoryOutcome's text when it did not }",
  revoke: "HcpAgentDetailsRevoke, HcpRevokeSheet, HcpRevokeConfirm (and Face ID if asked); return { outcome }",
  toList: "go back until YourProfile shows (the list polls a revoked agent's notice; the details do not)",
  noticeLine: "return HcpNoticeLine's text now, or null (called every 250 ms); with a name, the line on that agent's HcpAgentRow",
  whatItSaw: "HcpAgentDetailsWhatItSaw (or HcpAgentRowWhatItSaw); read HcpWhatItSawSummary and each HcpWhatItSawRow; go back; return { summary, rows, empty, error }",
  shot: "screenshot(driver, label) from e2e/lib/driver.js; null before a session",
  close: "deleteSession; the app stays installed",
});

/** `{ udid }`: the simulator's or device's. */
export function createIosHcpDriver({ udid } = {}) {
  const driver = {};
  for (const m of HCP_DRIVER_METHODS) {
    driver[m] = async () => {
      if (m === "shot") return null;
      if (m === "close") return undefined;
      throw new Error(`the iOS HCP driver is a stub: ${m}() is not written yet (${IOS_TODO[m]})${udid ? ` [${udid}]` : ""}`);
    };
  }
  return driver;
}
