// apply-app-identity.mjs against a copy of this repository's own build files: every edit it knows must land on the
// files as they are today, so a change to one of them that the script no longer understands fails here, not in a
// downstream build. Node built-ins only (scripts/ci/find-tests.mjs runs it without an install).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { FILES, applyPlan, main, planIdentity } from './apply-app-identity.mjs'

const SCRIPT = fileURLToPath(new URL('./apply-app-identity.mjs', import.meta.url))
const REPO = path.resolve(path.dirname(SCRIPT), '..', '..')

const OWN_ID = 'asml.bkc.harvard.wallet'
const NEW_ID = 'org.example.downstream'
const NEW_TEAM = 'ABCDE12345'
const HOSTS = { 'wallet.asml.berkmancenter.org': 'links.example.org', 'witness.asml.berkmancenter.org': 'witness.example.org' }

/** A throwaway checkout holding this repository's real build files, and a folder of downstream inputs beside it. */
const fixture = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'app-identity-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'checkout')
  for (const rel of Object.values(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.cpSync(path.join(REPO, rel), path.join(root, rel), { recursive: true })
  }
  const inputs = path.join(dir, 'inputs')
  fs.mkdirSync(path.join(inputs, 'AppIcon.appiconset'), { recursive: true })
  fs.writeFileSync(path.join(inputs, 'AppIcon.appiconset', 'Contents.json'), '{"images":[]}')
  fs.writeFileSync(path.join(inputs, 'AppIcon.appiconset', 'icon.png'), 'new icon')
  fs.mkdirSync(path.join(inputs, 'res', 'mipmap-hdpi'), { recursive: true })
  fs.writeFileSync(path.join(inputs, 'res', 'mipmap-hdpi', 'ic_launcher.webp'), 'new launcher')
  fs.writeFileSync(
    path.join(inputs, 'google-services.json'),
    JSON.stringify({ client: [{ client_info: { android_client_info: { package_name: NEW_ID } } }] }),
  )
  fs.writeFileSync(
    path.join(inputs, 'GoogleService-Info.plist'),
    `<plist><dict><key>BUNDLE_ID</key>\n<string>${NEW_ID}</string></dict></plist>`,
  )
  return { dir, root, inputs }
}

const FULL = {
  ios: {
    bundleId: NEW_ID,
    teamId: NEW_TEAM,
    provisioningProfile: 'Example App Store',
    displayName: 'Example & Co',
    googleServiceInfo: 'GoogleService-Info.plist',
    appIcon: 'AppIcon.appiconset',
  },
  android: { applicationId: NEW_ID, appName: "Example's", googleServices: 'google-services.json', res: 'res' },
  links: { hosts: HOSTS },
}

const writeConfig = (fx, config) => {
  const file = path.join(fx.inputs, 'identity.json')
  fs.writeFileSync(file, JSON.stringify(config))
  return file
}

const walk = (dir, prefix = '') =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    return entry.isDirectory() ? walk(path.join(dir, entry.name), rel) : [rel]
  })

/** One hash over every file's path and bytes. */
const treeHash = (root) => {
  const hash = createHash('sha256')
  const files = walk(root).sort()
  for (const rel of files) hash.update(rel).update('\0').update(fs.readFileSync(path.join(root, rel))).update('\0')
  return { hash: hash.digest('hex'), count: files.length }
}

const capture = () => {
  const lines = []
  return { lines, log: (line) => lines.push(line), error: (line) => lines.push(line) }
}
const read = (fx, name) => fs.readFileSync(path.join(fx.root, FILES[name]), 'utf8')

/** Applies `config`, which must work. When it does not, the failure carries what the script said. */
const apply = (fx, config, extra = []) => {
  const out = capture()
  const code = main(['--root', fx.root, '--config', typeof config === 'string' ? config : writeConfig(fx, config), ...extra], {}, out)
  assert.equal(
    code,
    0,
    `apply-app-identity.mjs could not be applied to this repository's build files:\n${out.lines.join('\n')}\n` +
      'A build file it edits has changed. Change scripts/app-identity/apply-app-identity.mjs in the same PR.',
  )
  return out
}

test('the fixture holds the real files (a control for every "unchanged" check below)', (t) => {
  const fx = fixture(t)
  assert.ok(treeHash(fx.root).count > 20, 'the icon and res folders were copied')
  assert.match(read(fx, 'buildGradle'), new RegExp(`applicationId "${OWN_ID.replaceAll('.', '\\.')}"`))
  assert.match(read(fx, 'pbxproj'), new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${OWN_ID.replaceAll('.', '\\.')};`))
  for (const host of Object.keys(HOSTS)) assert.ok(read(fx, 'manifest').includes(host), host)
})

test('with no config it changes nothing', (t) => {
  const fx = fixture(t)
  const before = treeHash(fx.root)
  const out = capture()
  assert.equal(main(['--root', fx.root], {}, out), 0)
  assert.deepEqual(treeHash(fx.root), before)
  assert.match(out.lines.join('\n'), /nothing changed/)
})

test('an empty config changes nothing', (t) => {
  const fx = fixture(t)
  const before = treeHash(fx.root)
  apply(fx, {})
  assert.deepEqual(treeHash(fx.root), before)
})

test('a full config lands on every file', (t) => {
  const fx = fixture(t)
  const ownTeam = read(fx, 'xcconfig').match(/^DEVELOPMENT_TEAM=(\w+)$/m)[1]
  const pbxBefore = read(fx, 'pbxproj')
  apply(fx, FULL)

  const pbx = read(fx, 'pbxproj')
  assert.equal(pbx.split(`PRODUCT_BUNDLE_IDENTIFIER = ${NEW_ID};`).length - 1, 2)
  assert.equal(pbx.split(`DEVELOPMENT_TEAM = ${NEW_TEAM};`).length - 1, 2)
  assert.ok(!pbx.includes(OWN_ID) && !pbx.includes(ownTeam), 'the app target keeps nothing of its own identity')
  // The test targets are not the app: their ids and teams stay as they were.
  const others = (text) => text.split('\n').filter((line) => /org\.reactjs\.native\.example|DEVELOPMENT_TEAM = (L796QSLV3E|"");/.test(line))
  assert.ok(others(pbxBefore).length >= 4)
  assert.deepEqual(others(pbx), others(pbxBefore))
  assert.equal(pbx.split('\n').length, pbxBefore.split('\n').length)

  assert.equal(read(fx, 'xcconfig').match(/^DEVELOPMENT_TEAM=(.*)$/m)[1], NEW_TEAM)
  assert.equal(read(fx, 'xcconfig').match(/^PROVISIONING_PROFILE_SPECIFIER = (.*)$/m)[1], 'Example App Store')
  const exportOptions = read(fx, 'exportOptions')
  assert.match(exportOptions, new RegExp(`<key>teamID</key>\\s*<string>${NEW_TEAM}</string>`))
  assert.match(exportOptions, /<key>org\.example\.downstream<\/key>\s*<string>Example App Store<\/string>/)
  assert.ok(!exportOptions.includes(OWN_ID) && !exportOptions.includes(ownTeam))
  assert.match(read(fx, 'infoPlist'), /<key>CFBundleDisplayName<\/key>\s*<string>Example &amp; Co<\/string>/)
  assert.match(read(fx, 'googleServiceInfo'), /org\.example\.downstream/)
  assert.deepEqual(fs.readdirSync(path.join(fx.root, FILES.appIcon)).sort(), ['Contents.json', 'icon.png'])

  const gradle = read(fx, 'buildGradle')
  assert.match(gradle, /^ {8}applicationId "org\.example\.downstream"\n {8}resValue "string", "build_config_package", "asml\.bkc\.harvard\.wallet"$/m)
  assert.match(gradle, /^ {4}namespace 'asml\.bkc\.harvard\.wallet'$/m, 'the namespace is source layout, not identity')
  assert.match(gradle, /applicationIdSuffix "\.pushtest"/, 'the push-test variant is untouched')
  assert.match(read(fx, 'strings'), /<string name="app_name">Example\\'s<\/string>/)
  assert.match(read(fx, 'googleServices'), /org\.example\.downstream/)
  assert.equal(fs.readFileSync(path.join(fx.root, FILES.res, 'mipmap-hdpi/ic_launcher.webp'), 'utf8'), 'new launcher')

  for (const name of ['manifest', 'entitlements', 'constants']) {
    for (const host of Object.keys(HOSTS)) assert.ok(!read(fx, name).includes(host), `${FILES[name]} still names ${host}`)
  }
  assert.equal(read(fx, 'manifest').split('android:host="links.example.org"').length - 1, 2)
  assert.match(read(fx, 'manifest'), /android:host="witness\.example\.org" android:pathPrefix="\/connect"/)
  assert.match(read(fx, 'manifest'), /^<manifest [^>]*package="asml\.bkc\.harvard\.wallet"/, 'the manifest package is the namespace')
  assert.equal(read(fx, 'entitlements').split('applinks:links.example.org').length - 1, 2)
  assert.equal(read(fx, 'entitlements').split('applinks:witness.example.org').length - 1, 2)
  assert.match(read(fx, 'constants'), /export const domain = 'https:\/\/links\.example\.org\/invite'/)
})

test('applying the same config twice gives the same tree', (t) => {
  const fx = fixture(t)
  const config = writeConfig(fx, FULL)
  apply(fx, config)
  const once = treeHash(fx.root)
  apply(fx, config)
  assert.deepEqual(treeHash(fx.root), once)
  assert.equal(read(fx, 'buildGradle').split('"build_config_package", "asml.bkc.harvard.wallet"').length - 1, 2, 'ours once, the push-test one once')
})

test('one part that cannot be applied stops everything, and nothing is written', async (t) => {
  const cases = {
    'a host the app does not use': { ...FULL, links: { hosts: { 'nowhere.example.net': 'links.example.org' } } },
    'an unknown key': { ...FULL, ios: { ...FULL.ios, bundleID: NEW_ID } },
    'an unknown section': { ...FULL, web: {} },
    'a team id of the wrong shape': { ...FULL, ios: { ...FULL.ios, teamId: 'abc' } },
    'an application id with a hyphen': { android: { ...FULL.android, applicationId: 'org.example.down-stream' } },
    'an application id the Firebase file does not list': { android: { applicationId: NEW_ID } },
    'a Firebase plist for another bundle id': { ios: { bundleId: 'org.example.other', googleServiceInfo: 'GoogleService-Info.plist' } },
    'an icon folder with no Contents.json': { ios: { appIcon: 'res' } },
    'a missing input file': { android: { ...FULL.android, googleServices: 'absent.json' } },
    'a host that is only the tail of one the app uses': { links: { hosts: { 'asml.berkmancenter.org': 'example.org' } } },
  }
  for (const [name, config] of Object.entries(cases)) {
    await t.test(name, (t) => {
      const fx = fixture(t)
      const before = treeHash(fx.root)
      const out = capture()
      assert.equal(main(['--root', fx.root, '--config', writeConfig(fx, config)], {}, out), 1)
      assert.deepEqual(treeHash(fx.root), before)
      assert.match(out.lines.join('\n'), /nothing was written/)
    })
  }
})

test('a res file that replaces nothing is refused, and so is one that would overwrite an edit', (t) => {
  const fx = fixture(t)
  fs.writeFileSync(path.join(fx.inputs, 'res', 'mipmap-hdpi', 'ic_typo.webp'), 'x')
  assert.throws(() => planIdentity({ root: fx.root, config: { android: { res: 'res' } }, configDir: fx.inputs }), /ic_typo\.webp replaces nothing/)
  fs.rmSync(path.join(fx.inputs, 'res', 'mipmap-hdpi', 'ic_typo.webp'))
  fs.mkdirSync(path.join(fx.inputs, 'res', 'values'))
  fs.writeFileSync(path.join(fx.inputs, 'res', 'values', 'strings.xml'), '<resources/>')
  assert.throws(
    () => planIdentity({ root: fx.root, config: { android: { appName: 'Example', res: 'res' } }, configDir: fx.inputs }),
    /both edited and replaced/,
  )
})

test('a file this script edits that has changed shape is named, not half-applied', (t) => {
  const fx = fixture(t)
  const gradle = path.join(fx.root, FILES.buildGradle)
  fs.writeFileSync(gradle, fs.readFileSync(gradle, 'utf8').replace(/applicationId "/, 'applicationId = "'))
  const before = treeHash(fx.root)
  const out = capture()
  assert.equal(main(['--root', fx.root, '--config', writeConfig(fx, FULL)], {}, out), 1)
  assert.match(out.lines.join('\n'), /build\.gradle: expected one applicationId line, found 0\. If app\/android\/app\/build\.gradle changed, change scripts\/app-identity\/apply-app-identity\.mjs with it\./)
  assert.deepEqual(treeHash(fx.root), before)
})

test('--dry-run says what would change and writes nothing', (t) => {
  const fx = fixture(t)
  const before = treeHash(fx.root)
  const out = apply(fx, FULL, ['--dry-run'])
  assert.deepEqual(treeHash(fx.root), before)
  assert.ok(out.lines.length >= 10 && out.lines.every((line) => line.startsWith('would change ')), out.lines.join('\n'))
})

test('a plan can be made and applied in two steps', (t) => {
  const fx = fixture(t)
  const before = treeHash(fx.root)
  const plan = planIdentity({ root: fx.root, config: { ios: { displayName: 'Example' } }, configDir: fx.inputs })
  assert.deepEqual(treeHash(fx.root), before, 'planning writes nothing')
  assert.deepEqual([...plan.writes.keys()], [FILES.infoPlist])
  applyPlan(fx.root, plan)
  assert.match(read(fx, 'infoPlist'), /<key>CFBundleDisplayName<\/key>\s*<string>Example<\/string>/)
})

test('the command line: the config from the environment, and the exit codes', (t) => {
  const fx = fixture(t)
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [SCRIPT, '--root', fx.root, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })
  const before = treeHash(fx.root)
  const none = run([])
  assert.equal(none.status, 0)
  assert.match(none.stdout, /no config given; nothing changed/)
  assert.deepEqual(treeHash(fx.root), before)
  const bad = run(['--config', path.join(fx.inputs, 'absent.json')])
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /cannot read the config/)
  const applied = run([], { APP_IDENTITY_CONFIG: writeConfig(fx, { android: { appName: 'Example' } }) })
  assert.equal(applied.status, 0, applied.stderr)
  assert.match(read(fx, 'strings'), /<string name="app_name">Example<\/string>/)
})
