// lab/vta.sh with an external VTA (one it did not start, such as the HCP stack's container): `status` asks the VTA at
// its baseUrl instead of a pid, and `up` and `down` refuse and leave its status.json alone. Runs the real script
// against a loopback server; nothing else is started.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "vta.sh");

function labWith(status) {
  const lab = mkdtempSync(join(tmpdir(), "vta-sh-"));
  mkdirSync(join(lab, "vta"));
  writeFileSync(join(lab, "vta", "status.json"), `${JSON.stringify(status, null, 2)}\n`);
  return lab;
}
/** The script, run asynchronously: the loopback server answers from this same process. */
function run(lab, ...args) {
  return new Promise((done) => {
    const child = spawn("sh", [script, ...args], { env: { ...process.env, LAB_DIR: lab } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

async function serveDid() {
  const server = createServer((req, res) => {
    if (req.url === "/.well-known/did.jsonl") {
      res.writeHead(200, { "content-type": "application/jsonl" });
      res.end('{"state":{"id":"did:webvh:abc:vta.example"}}\n');
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

const externalStatus = (baseUrl) => ({
  running: true,
  baseUrl,
  vtaDid: "did:webvh:abc:vta.example",
  adminDid: "did:key:z6MkAdmin",
  adminSeedFile: "/lab/admin.seed",
  source: { repository: "OpenVTC/verifiable-trust-infrastructure", commit: "3a1abb27", version: "0.83.0" },
  binarySha256: null,
  external: "docker compose project lab-hcp",
});

test("status of an external VTA that answers: its status.json, exit 0, with no pid file", async (t) => {
  const { server, baseUrl } = await serveDid();
  const lab = labWith(externalStatus(baseUrl));
  t.after(() => {
    server.close();
    rmSync(lab, { recursive: true, force: true });
  });
  const r = await run(lab, "status");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), externalStatus(baseUrl));
});

test("status of an external VTA that does not answer: running false, exit 1", async (t) => {
  const { server, baseUrl } = await serveDid();
  await new Promise((done) => server.close(done));
  const lab = labWith(externalStatus(baseUrl));
  t.after(() => rmSync(lab, { recursive: true, force: true }));
  const r = await run(lab, "status");
  assert.equal(r.status, 1);
  assert.deepEqual(JSON.parse(r.stdout), { running: false });
});

test("up and down refuse an external VTA and leave its status.json", async (t) => {
  const lab = labWith(externalStatus("http://127.0.0.1:1"));
  t.after(() => rmSync(lab, { recursive: true, force: true }));
  const before = readFileSync(join(lab, "vta", "status.json"), "utf8");
  for (const args of [["up", "/bin/true", "abc"], ["down"]]) {
    const r = await run(lab, ...args);
    assert.equal(r.status, 2, args[0]);
    assert.match(r.stderr, /external \(docker compose project lab-hcp\)/);
  }
  assert.equal(readFileSync(join(lab, "vta", "status.json"), "utf8"), before);
});

test("status of a VTA it started (no external member) still needs the live pid", async (t) => {
  const status = { ...externalStatus("http://127.0.0.1:1") };
  delete status.external;
  const lab = labWith(status);
  t.after(() => rmSync(lab, { recursive: true, force: true }));
  const r = await run(lab, "status");
  assert.equal(r.status, 1);
  assert.deepEqual(JSON.parse(r.stdout), { running: false });
});
