// ci-apply.mjs against a copy of this repository's own build files, as the store workflow runs it. Node built-ins only
// (scripts/ci/find-tests.mjs runs it without an install).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { FILES } from './apply-app-identity.mjs'
import { main } from './ci-apply.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const OWN_ID = 'asml.bkc.harvard.wallet'
const NEW_ID = 'org.example.downstream'

const b64 = (text) => Buffer.from(text).toString('base64')
const GOOGLE_SERVICES = b64(JSON.stringify({ client: [{ client_info: { android_client_info: { package_name: NEW_ID } } }] }))
const SERVICE_INFO = b64(`<plist><dict><key>BUNDLE_ID</key>\n<string>${NEW_ID}</string></dict></plist>`)

const IDENTITY = {
  android: { applicationId: NEW_ID, appName: 'Example', googleServices: 'google-services.json' },
  ios: { bundleId: NEW_ID, teamId: 'ABCDE12345', provisioningProfile: 'Example App Store', googleServiceInfo: 'GoogleService-Info.plist' },
}

const fixture = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-apply-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const root = path.join(dir, 'checkout')
  for (const rel of Object.values(FILES)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true })
    fs.cpSync(path.join(REPO, rel), path.join(root, rel), { recursive: true })
  }
  const runnerTemp = path.join(dir, 'runner-temp')
  fs.mkdirSync(runnerTemp)
  const outputFile = path.join(dir, 'github-output')
  fs.writeFileSync(outputFile, '')
  return { root, runnerTemp, outputFile }
}

const walk = (dir, prefix = '') =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    return entry.isDirectory() ? walk(path.join(dir, entry.name), rel) : [rel]
  })

const treeHash = (root) => {
  const hash = createHash('sha256')
  for (const rel of walk(root).sort()) hash.update(rel).update('\0').update(fs.readFileSync(path.join(root, rel))).update('\0')
  return hash.digest('hex')
}

const run = (fx, platform, envExtra) => {
  const lines = []
  const out = { log: (l) => lines.push(l), error: (l) => lines.push(l) }
  const env = { RUNNER_TEMP: fx.runnerTemp, GITHUB_OUTPUT: fx.outputFile, ...envExtra }
  const code = main([platform], env, out, fx.root)
  return { code, lines, output: fs.readFileSync(fx.outputFile, 'utf8') }
}

const read = (fx, key) => fs.readFileSync(path.join(fx.root, FILES[key]), 'utf8')

test('android: applies the android section only, and names the id for the Play upload', (t) => {
  const fx = fixture(t)
  const before = read(fx, 'pbxproj')
  const r = run(fx, 'android', { APP_IDENTITY_JSON: JSON.stringify(IDENTITY), GOOGLE_SERVICES_JSON_BASE64: GOOGLE_SERVICES })
  assert.equal(r.code, 0, r.lines.join('\n'))
  assert.equal(r.output, `android_application_id=${NEW_ID}\n`)
  assert.match(read(fx, 'buildGradle'), new RegExp(`applicationId "${NEW_ID.replaceAll('.', '\\.')}"`))
  assert.equal(JSON.parse(read(fx, 'googleServices')).client[0].client_info.android_client_info.package_name, NEW_ID)
  // The iOS section (and its secret, absent here) was not touched.
  assert.equal(read(fx, 'pbxproj'), before)
})

test('ios: applies the ios section only, and names the id for the TestFlight upload', (t) => {
  const fx = fixture(t)
  const gradle = read(fx, 'buildGradle')
  const r = run(fx, 'ios', { APP_IDENTITY_JSON: JSON.stringify(IDENTITY), GOOGLE_SERVICE_INFO_PLIST_BASE64: SERVICE_INFO })
  assert.equal(r.code, 0, r.lines.join('\n'))
  assert.equal(r.output, `ios_bundle_id=${NEW_ID}\n`)
  assert.match(read(fx, 'pbxproj'), new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${NEW_ID.replaceAll('.', '\\.')};`))
  assert.ok(!read(fx, 'pbxproj').includes(`PRODUCT_BUNDLE_IDENTIFIER = ${OWN_ID};`))
  assert.equal(read(fx, 'buildGradle'), gradle)
})

const refusals = [
  ['an empty variable', 'android', { APP_IDENTITY_JSON: '  ' }, /APP_IDENTITY_JSON is empty/],
  ['text that is not JSON', 'android', { APP_IDENTITY_JSON: '{nope' }, /is not JSON/],
  ['a JSON array', 'android', { APP_IDENTITY_JSON: '[]' }, /must be a JSON object/],
  ['no section for the platform', 'ios', { APP_IDENTITY_JSON: JSON.stringify({ android: IDENTITY.android }) }, /no "ios" section/],
  ['a section without its id', 'android', { APP_IDENTITY_JSON: JSON.stringify({ android: { appName: 'X' } }) }, /android\.applicationId must be set/],
  ['a Firebase file named without its secret', 'android', { APP_IDENTITY_JSON: JSON.stringify(IDENTITY) }, /GOOGLE_SERVICES_JSON_BASE64 is not set/],
  [
    'a Firebase file name with a folder in it',
    'android',
    { APP_IDENTITY_JSON: JSON.stringify({ android: { ...IDENTITY.android, googleServices: '../x.json' } }), GOOGLE_SERVICES_JSON_BASE64: GOOGLE_SERVICES },
    /must be a plain file name/,
  ],
  ['an application id with a newline in it', 'android', { APP_IDENTITY_JSON: JSON.stringify({ android: { applicationId: `${NEW_ID}\nios_bundle_id=x` } }) }, /is not a valid id/],
  ['an application id with one part', 'android', { APP_IDENTITY_JSON: JSON.stringify({ android: { applicationId: 'downstream' } }) }, /is not a valid id/],
  ['an application id part starting with a digit', 'android', { APP_IDENTITY_JSON: JSON.stringify({ android: { applicationId: 'org.1example' } }) }, /is not a valid id/],
  ['a bundle id with a space in it', 'ios', { APP_IDENTITY_JSON: JSON.stringify({ ios: { bundleId: 'org.example app' } }) }, /is not a valid id/],
  ['an icon folder', 'android', { APP_IDENTITY_JSON: JSON.stringify({ android: { applicationId: NEW_ID, res: 'res' } }) }, /names a folder/],
  ['an unknown platform', 'windows', { APP_IDENTITY_JSON: JSON.stringify(IDENTITY) }, /platform must be android or ios/],
  // apply-app-identity's own check: the Firebase file must list the application id.
  [
    'a Firebase file for another app',
    'android',
    { APP_IDENTITY_JSON: JSON.stringify(IDENTITY), GOOGLE_SERVICES_JSON_BASE64: b64(JSON.stringify({ client: [{ client_info: { android_client_info: { package_name: OWN_ID } } }] })) },
    /google-services/,
  ],
]

for (const [name, platform, env, message] of refusals) {
  test(`refuses ${name}, writes nothing to the checkout and no step output`, (t) => {
    const fx = fixture(t)
    const before = treeHash(fx.root)
    const r = run(fx, platform, env)
    assert.equal(r.code, 1, r.lines.join('\n'))
    assert.match(r.lines.join('\n'), message)
    assert.equal(treeHash(fx.root), before)
    assert.equal(r.output, '')
  })
}

test('control: the committed identity stays when the step is not run', (t) => {
  const fx = fixture(t)
  assert.match(read(fx, 'buildGradle'), new RegExp(`applicationId "${OWN_ID.replaceAll('.', '\\.')}"`))
  assert.match(read(fx, 'pbxproj'), new RegExp(`PRODUCT_BUNDLE_IDENTIFIER = ${OWN_ID.replaceAll('.', '\\.')};`))
})
