// scripts/emu.sh EMU_ALONGSIDE (e2e/gate/legs/classroom.sh's two phones) keeps the 10-01 guards:
//   - a second start is refused without the variable (CONTROL), and with it only beside exactly that serial, which
//     emu.sh accounts for (a live pid file);
//   - the memory check counts both guests;
//   - one pid file per serial: `stop <serial>` stops that one and never the other; SIGTERM only, never SIGKILL;
//   - `status` exits 0 with two accounted emulators and non-zero with an unaccounted one.
// A fake adb lists the "emulators" from a file and kills a serial's stand-in process on `emu kill`; the stand-ins are
// `sleep` processes; a fake emulator binary is never reached in a start (a memory floor no machine has stops it first).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const EMU = path.join(here, 'emu.sh')

// On Linux emu.sh checks /dev/kvm before a start's own checks; a host without it cannot reach them.
const kvmUsable = () => {
  try {
    accessSync('/dev/kvm', constants.R_OK | constants.W_OK)
    return true
  } catch {
    return false
  }
}
const noKvm = os.platform() === 'linux' && !kvmUsable() ? 'no usable /dev/kvm: emu.sh start stops before the checks under test' : false

/** A sandbox: fake adb and emulator, a state dir, and stand-in emulator processes by serial. */
function sandbox(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'emu-alongside-'))
  const kids = []
  t.after(() => {
    for (const k of kids) {
      try {
        process.kill(k.pid, 'SIGKILL')
      } catch {
        /* gone */
      }
    }
    rmSync(dir, { recursive: true, force: true })
  })
  const bin = path.join(dir, 'bin')
  const sdk = path.join(dir, 'sdk', 'emulator')
  const state = path.join(dir, 'state')
  const fake = path.join(dir, 'fake')
  for (const d of [bin, sdk, state, fake]) mkdirSync(d, { recursive: true })
  writeFileSync(path.join(fake, 'devices'), '')
  // adb devices: the listed serials; adb -s <serial> emu kill: that serial's stand-in process ends, and leaves the list.
  writeFileSync(
    path.join(bin, 'adb'),
    `#!/bin/bash
F=${fake}
if [ "$1" = devices ]; then printf 'List of devices attached\\n'; while read -r s; do [ -n "$s" ] && printf '%s\\tdevice\\n' "$s"; done < "$F/devices"; exit 0; fi
if [ "$1" = -s ] && [ "$3" = emu ] && [ "$4" = kill ]; then
  echo "$2" >> "$F/killed"; [ -f "$F/$2.pid" ] && kill -TERM "$(cat "$F/$2.pid")" 2>/dev/null
  grep -vx "$2" "$F/devices" > "$F/devices.new"; mv "$F/devices.new" "$F/devices"; exit 0
fi
exit 0
`,
  )
  chmodSync(path.join(bin, 'adb'), 0o755)
  writeFileSync(path.join(sdk, 'emulator'), '#!/bin/sh\necho "the fake emulator must never run" >&2; exit 9\n')
  chmodSync(path.join(sdk, 'emulator'), 0o755)
  const env = { PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: dir, ANDROID_HOME: path.join(dir, 'sdk'), EMU_STATE_DIR: state }
  return {
    state,
    /** A running "emulator": listed by adb, a live process, and (`file`) the pid file emu.sh would have written. */
    up(serial, file, memory = 2048) {
      // Not a child of this process: when emu.sh ends it, init reaps it (a child of ours would stay a zombie, "alive").
      const k = { pid: Number(spawnSync('bash', ['-c', 'sleep 300 >/dev/null 2>&1 & echo $!'], { encoding: 'utf8' }).stdout.trim()) }
      kids.push(k)
      writeFileSync(path.join(fake, `${serial}.pid`), String(k.pid))
      writeFileSync(path.join(fake, 'devices'), `${readFileSync(path.join(fake, 'devices'), 'utf8')}${serial}\n`)
      if (file) writeFileSync(path.join(state, file), `${k.pid} ${serial} AVD_${serial} 2026-12-06T00:00:00Z ${memory}\n`)
      return k
    },
    run: (args, extra = {}) => spawnSync('bash', [EMU, ...args], { encoding: 'utf8', env: { ...env, ...extra } }),
    killed: () => (existsSync(path.join(fake, 'killed')) ? readFileSync(path.join(fake, 'killed'), 'utf8').trim().split('\n') : []),
  }
}

const alive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const startTeacher = (s, extra = {}) => s.run(['start', 'Classroom_Teacher_API_33', '--port', '5578'], { EMU_MIN_FREE_GB: '100000', ...extra })

test('CONTROL: without EMU_ALONGSIDE a second start is refused, one at a time, as before', { skip: noKvm }, (t) => {
  const s = sandbox(t)
  s.up('emulator-5576', 'emulator.pid')
  const r = startTeacher(s)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /an emulator is already running \(adb: emulator-5576/)
})

test('EMU_ALONGSIDE beside an accounted emulator: past the refusal, and the memory check counts both guests', { skip: noKvm }, (t) => {
  const s = sandbox(t)
  s.up('emulator-5576', 'emulator.pid', 3072)
  const r = startTeacher(s, { EMU_ALONGSIDE: 'emulator-5576' })
  assert.equal(r.status, 1)
  assert.match(r.stdout, /alongside emulator-5576 \(EMU_ALONGSIDE\): a second emulator/)
  // 100000 GB minimum + 3072 MB running + 2048 MB new = 100005 GB.
  assert.match(r.stderr, /< 100005 GB \(the minimum 100000 GB plus both guests: 3072 MB running and 2048 MB new\)/)
  assert.doesNotMatch(r.stderr, /fake emulator must never run/)
})

test('CONTROL: EMU_ALONGSIDE beside an unaccounted emulator, another serial, or two running: refused', { skip: noKvm }, (t) => {
  const s = sandbox(t)
  s.up('emulator-5576') // listed by adb, no pid file of emu.sh's
  assert.match(startTeacher(s, { EMU_ALONGSIDE: 'emulator-5576' }).stderr, /is not accounted for/)
  const s2 = sandbox(t)
  s2.up('emulator-5576', 'emulator.pid')
  assert.match(startTeacher(s2, { EMU_ALONGSIDE: 'emulator-5590' }).stderr, /a second one only beside exactly that serial/)
  s2.up('emulator-5590', 'emulator-5590.pid')
  assert.match(startTeacher(s2, { EMU_ALONGSIDE: 'emulator-5576' }).stderr, /a second one only beside exactly that serial/)
})

test('status: 0 with two accounted emulators, non-zero with an unaccounted one', (t) => {
  const s = sandbox(t)
  s.up('emulator-5576', 'emulator.pid')
  s.up('emulator-5578', 'emulator-5578.pid')
  const two = s.run(['status'])
  assert.equal(two.status, 0, two.stdout + two.stderr)
  assert.match(two.stdout, /ours: AVD_emulator-5576 as emulator-5576/)
  assert.match(two.stdout, /ours: AVD_emulator-5578 as emulator-5578/)
  const s2 = sandbox(t)
  s2.up('emulator-5576', 'emulator.pid')
  s2.up('emulator-5578') // started outside emu.sh
  const one = s2.run(['status'])
  assert.equal(one.status, 3)
  assert.match(one.stdout, /NOT OK: emulator-5578 is not accounted for/)
})

test('stop <serial> stops that emulator only (its own pid file), by emu kill: the other one keeps running', (t) => {
  const s = sandbox(t)
  const student = s.up('emulator-5576', 'emulator.pid')
  const teacher = s.up('emulator-5578', 'emulator-5578.pid')
  const r = s.run(['stop', 'emulator-5578'])
  assert.equal(r.status, 0, r.stdout + r.stderr)
  assert.match(r.stdout, /stopped AVD_emulator-5578 \(emulator-5578\)/)
  assert.deepEqual(s.killed(), ['emulator-5578'])
  for (let i = 0; i < 50 && alive(teacher.pid); i++) spawnSync('sleep', ['0.1'])
  assert.equal(alive(teacher.pid), false)
  assert.equal(alive(student.pid), true, 'the student is never stopped by the teacher\'s stop')
  assert.equal(existsSync(path.join(s.state, 'emulator-5578.pid')), false)
  assert.equal(existsSync(path.join(s.state, 'emulator.pid')), true)
  // A plain stop is the first one's, as before; and a serial no pid file names is refused, nothing stopped.
  const none = s.run(['stop', 'emulator-5590'])
  assert.equal(none.status, 1)
  assert.match(none.stderr, /no pid file names emulator-5590/)
  const first = s.run(['stop'])
  assert.equal(first.status, 0, first.stdout + first.stderr)
  assert.deepEqual(s.killed(), ['emulator-5578', 'emulator-5576'])
})

test('emu.sh never sends SIGKILL', () => {
  const src = readFileSync(EMU, 'utf8')
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')
  assert.doesNotMatch(src, /kill\s+-(9|KILL|s\s+KILL)\b/)
  assert.match(src, /kill -TERM "\$S_PID"/)
})
