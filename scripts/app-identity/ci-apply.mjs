#!/usr/bin/env node
// The store build's identity step (.github/workflows/staging.yaml): applies a store identity other than the one
// committed, for one platform, from the repository variable APP_IDENTITY_JSON and the Firebase files in secrets.
//
//   node scripts/app-identity/ci-apply.mjs android|ios
//
// APP_IDENTITY_JSON is the config apply-app-identity.mjs reads (its README is that script's header). This takes the
// platform's section and `links` from it, so the Android job never needs the iOS inputs and the other way round. A
// Firebase file the config names is written from its secret into a folder under RUNNER_TEMP, beside the config:
//
//   android.googleServices   <- GOOGLE_SERVICES_JSON_BASE64
//   ios.googleServiceInfo    <- GOOGLE_SERVICE_INFO_PLIST_BASE64
//
// Those two entries must be plain file names. Icons (ios.appIcon, android.res) are folders and cannot come from a
// variable, so they are refused here. After the change it writes the step outputs `android_application_id` or
// `ios_bundle_id`, which the store-upload steps read. Unset or empty APP_IDENTITY_JSON is an error: the workflow only
// runs this step when the variable is set. Any failure writes nothing to the checkout.
//
// Node built-ins only; scripts/app-identity/ci-apply.test.mjs is its test.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { main as applyIdentity } from './apply-app-identity.mjs'

const PLATFORMS = {
  // The id is written into build files and into GITHUB_OUTPUT, so its form is checked first: a newline in it could
  // add an output line. Android: a Java package name, two or more parts. iOS: letters, digits, '-' and '.', two or
  // more parts.
  android: {
    idKey: 'applicationId',
    idForm: /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/,
    output: 'android_application_id',
    file: 'googleServices',
    secret: 'GOOGLE_SERVICES_JSON_BASE64',
    folders: ['res'],
  },
  ios: {
    idKey: 'bundleId',
    idForm: /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/,
    output: 'ios_bundle_id',
    file: 'googleServiceInfo',
    secret: 'GOOGLE_SERVICE_INFO_PLIST_BASE64',
    folders: ['appIcon'],
  },
}

class CiApplyError extends Error {}
const fail = (message) => {
  throw new CiApplyError(message)
}

/**
 * Write the platform's config and Firebase file into `dir`.
 * @returns {{ configPath: string, id: string, output: string }}
 */
export const prepare = ({ platform, env, dir }) => {
  const spec = PLATFORMS[platform]
  if (!spec) fail(`platform must be android or ios, got '${platform}'`)
  const raw = env.APP_IDENTITY_JSON ?? ''
  if (raw.trim() === '') fail('APP_IDENTITY_JSON is empty; this step runs only when it is set')
  let all
  try {
    all = JSON.parse(raw)
  } catch (error) {
    fail(`APP_IDENTITY_JSON is not JSON: ${error.message}`)
  }
  if (all === null || typeof all !== 'object' || Array.isArray(all)) fail('APP_IDENTITY_JSON must be a JSON object')
  const section = all[platform]
  if (section === undefined) fail(`APP_IDENTITY_JSON has no "${platform}" section, so this build would keep the committed identity`)
  const id = section?.[spec.idKey]
  if (typeof id !== 'string' || id === '') fail(`APP_IDENTITY_JSON ${platform}.${spec.idKey} must be set`)
  if (!spec.idForm.test(id)) fail(`APP_IDENTITY_JSON ${platform}.${spec.idKey} is not a valid id: ${JSON.stringify(id)}`)
  for (const key of spec.folders) {
    if (section[key] !== undefined) fail(`APP_IDENTITY_JSON ${platform}.${key} names a folder, which a variable cannot carry`)
  }

  const config = { [platform]: section }
  if (all.links !== undefined) config.links = all.links

  const files = []
  const name = section[spec.file]
  if (name !== undefined) {
    if (typeof name !== 'string' || name === '' || name !== path.basename(name) || name === '.' || name === '..') {
      fail(`APP_IDENTITY_JSON ${platform}.${spec.file} must be a plain file name, got ${JSON.stringify(name)}`)
    }
    const encoded = (env[spec.secret] ?? '').trim()
    if (encoded === '') fail(`APP_IDENTITY_JSON names ${platform}.${spec.file} but the secret ${spec.secret} is not set`)
    const bytes = Buffer.from(encoded, 'base64')
    if (bytes.length === 0) fail(`the secret ${spec.secret} is not base64`)
    files.push([name, bytes])
  }

  fs.mkdirSync(dir, { recursive: true })
  for (const [file, bytes] of files) fs.writeFileSync(path.join(dir, file), bytes)
  const configPath = path.join(dir, 'identity.json')
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2))
  return { configPath, id, output: spec.output }
}

/** @returns {number} the exit code */
export const main = (argv, env = process.env, out = console, root = undefined) => {
  const platform = argv[0]
  try {
    const dir = path.join(env.RUNNER_TEMP || fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'ci-apply-')), 'app-identity', platform ?? 'none')
    const { configPath, id, output } = prepare({ platform, env, dir })
    const code = applyIdentity(['--config', configPath, ...(root ? ['--root', root] : [])], {}, out)
    if (code !== 0) return code
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${output}=${id}\n`)
    if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, `- Store identity (${platform}): **${id}**\n`)
    out.log(`ci-apply: ${platform} builds as ${id}`)
    return 0
  } catch (error) {
    if (!(error instanceof CiApplyError)) throw error
    out.error(`ci-apply: ${error.message}`)
    out.error('ci-apply: nothing was written')
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)))
}
