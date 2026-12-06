// scripts/emu.sh EMU_ALONGSIDE: a second emulator is let past the one-at-a-time refusal only beside exactly the serial
// named, and the memory checks still apply to it. A fake adb lists the running emulators; a fake emulator binary is
// never reached: EMU_MIN_FREE_GB is set past any machine's memory, so a start that passes the refusal stops at the
// memory check, which proves it got there.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { accessSync, chmodSync, constants, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const EMU = path.join(here, 'emu.sh')

// On Linux emu.sh checks /dev/kvm before anything else; a host without it cannot reach the check under test.
const kvmUsable = () => {
  try {
    accessSync('/dev/kvm', constants.R_OK | constants.W_OK)
    return true
  } catch {
    return false
  }
}
const skip = os.platform() === 'linux' && !kvmUsable() ? 'no usable /dev/kvm: emu.sh stops before the check under test' : false

function start(t, running, env = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'emu-alongside-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const bin = path.join(dir, 'bin')
  const sdk = path.join(dir, 'sdk', 'emulator')
  mkdirSync(bin, { recursive: true })
  mkdirSync(sdk, { recursive: true })
  writeFileSync(path.join(bin, 'adb'), `#!/bin/sh\n[ "$1" = devices ] && printf 'List of devices attached\\n${running.map((s) => `${s}\\tdevice\\n`).join('')}'\nexit 0\n`)
  chmodSync(path.join(bin, 'adb'), 0o755)
  writeFileSync(path.join(sdk, 'emulator'), '#!/bin/sh\necho "the fake emulator must never run" >&2; exit 9\n')
  chmodSync(path.join(sdk, 'emulator'), 0o755)
  return spawnSync('bash', [EMU, 'start', 'Classroom_Teacher_API_33', '--port', '5578'], {
    encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: dir, ANDROID_HOME: path.join(dir, 'sdk'), EMU_STATE_DIR: path.join(dir, 'state'), EMU_MIN_FREE_GB: '100000', ...env },
  })
}

test('one at a time: another emulator running refuses the start, as before', { skip }, (t) => {
  const r = start(t, ['emulator-5576'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /an emulator is already running \(adb: emulator-5576/)
})

test('EMU_ALONGSIDE=<that serial>: past the refusal, and the memory check still applies', { skip }, (t) => {
  const r = start(t, ['emulator-5576'], { EMU_ALONGSIDE: 'emulator-5576' })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /alongside emulator-5576 \(EMU_ALONGSIDE\): a second emulator/)
  assert.doesNotMatch(r.stderr, /already running/)
  assert.match(r.stderr, /free\+inactive \d+ GB < 100000 GB|available/)
  assert.doesNotMatch(r.stderr, /fake emulator must never run/)
})

test('CONTROL: EMU_ALONGSIDE names another serial, or two are running: refused as before', { skip }, (t) => {
  const other = start(t, ['emulator-5576'], { EMU_ALONGSIDE: 'emulator-5590' })
  assert.match(other.stderr, /already running/)
  const two = start(t, ['emulator-5576', 'emulator-5590'], { EMU_ALONGSIDE: 'emulator-5576' })
  assert.match(two.stderr, /already running/)
})
