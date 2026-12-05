#!/usr/bin/env node
// apply-app-identity.mjs — gives a checkout another app identity just before a native build.
//
// For a downstream build of this app that is published under its own store records: its own bundle id and
// application id, signing team, home-screen name, icons, Firebase files and link hosts. Nothing in this repository
// calls it, and no identity other than this app's own is kept here: every value comes from a config file the caller
// supplies. It rewrites the working tree only. Run it on a throwaway checkout (a CI job), never commit the result.
//
//   node scripts/app-identity/apply-app-identity.mjs                      → no config: changes nothing, exit 0
//   node scripts/app-identity/apply-app-identity.mjs --config <file.json> → applies it; exit 1 and NOTHING written if any
//                                                                    part cannot be applied
//     [--root <dir>]   the checkout to rewrite (default: this repository)
//     [--dry-run]      say what would change, write nothing
//   APP_IDENTITY_CONFIG=<file.json> is read when --config is absent.
//
// The config. Every key is optional, an unknown key is an error, and a path is relative to the config file:
//   {
//     "ios": {
//       "bundleId": "org.example.app",             the app target's PRODUCT_BUNDLE_IDENTIFIER, and the export options
//       "teamId": "ABCDE12345",                    the app target's DEVELOPMENT_TEAM, release.xcconfig, export options
//       "provisioningProfile": "Example App Store", release.xcconfig and the export options
//       "displayName": "Example",                  CFBundleDisplayName
//       "googleServiceInfo": "GoogleService-Info.plist",
//       "appIcon": "AppIcon.appiconset"            replaces the icon set (the folder must hold a Contents.json)
//     },
//     "android": {
//       "applicationId": "org.example.app",        defaultConfig.applicationId; the Gradle namespace is left alone
//       "appName": "Example",                      the app_name string
//       "googleServices": "google-services.json",  must list the application id, or the build fails later
//       "res": "res"                               files that replace files of the same path under main/res (icons)
//     },
//     "links": { "hosts": { "<a host this app uses>": "<the host to use instead>" } }
//   }                                              app links in the Android manifest, the iOS associated domains,
//                                                  and the invite link the app writes
//
// What it leaves alone, on purpose: the Android namespace and the Kotlin package (source layout, not identity), the
// Xcode product and scheme names, the custom URL schemes, the push-test variant, and every word the app shows inside
// itself. A binary built this way has its own native fingerprint (build.gradle and the entitlements are fingerprint
// sources), so this repository's over-the-air bundles are not offered to it.
//
// Every edit must find exactly what it expects, so a change to one of these files that this script does not
// understand stops the build with the file named, instead of producing a half-renamed app.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

export const FILES = {
  pbxproj: 'app/ios/AriesBifold.xcodeproj/project.pbxproj',
  infoPlist: 'app/ios/AriesBifold/Info.plist',
  entitlements: 'app/ios/AriesBifold/AriesBifold.entitlements',
  xcconfig: 'release.xcconfig',
  exportOptions: 'export-options-keyring.plist',
  googleServiceInfo: 'app/ios/GoogleService-Info.plist',
  appIcon: 'app/ios/Media.xcassets/AppIcon.appiconset',
  buildGradle: 'app/android/app/build.gradle',
  strings: 'app/android/app/src/main/res/values/strings.xml',
  manifest: 'app/android/app/src/main/AndroidManifest.xml',
  googleServices: 'app/android/app/google-services.json',
  res: 'app/android/app/src/main/res',
  constants: 'packages/core/src/constants.ts',
}

/** The files a link host is replaced in. */
const HOST_FILES = ['manifest', 'entitlements', 'constants']

const KEYS = {
  ios: ['bundleId', 'teamId', 'provisioningProfile', 'displayName', 'googleServiceInfo', 'appIcon'],
  android: ['applicationId', 'appName', 'googleServices', 'res'],
  links: ['hosts'],
}

const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/
const APPLICATION_ID = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/
const TEAM_ID = /^[A-Z0-9]{10}$/
const HOST = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/
// The template's test targets keep this id; it is how the app target's build settings are told from theirs.
const TEMPLATE_BUNDLE_ID = 'org.reactjs.native.example.'

class IdentityError extends Error {}
const fail = (message) => {
  throw new IdentityError(message)
}
// A build file no longer looks the way an edit expects. Whoever changed the file sees this (the script's own test
// reads the real files), so it says what to do about it.
const SCRIPT = 'scripts/app-identity/apply-app-identity.mjs'
const shape = (file, message) => fail(`${file}: ${message}. If ${file} changed, change ${SCRIPT} with it.`)

const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// An Android string resource also needs its quotes escaped.
const androidString = (s) => xml(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '\\"')
const pbxValue = (s) => (/^[A-Za-z0-9._]+$/.test(s) ? s : `"${s}"`)
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Replaces the one place `pattern` matches in `text`; anything but exactly one match is an error. */
const replaceOnce = (text, pattern, replacement, file, what) => {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const matches = [...text.matchAll(new RegExp(pattern.source, flags))]
  if (matches.length !== 1) shape(file, `expected one ${what}, found ${matches.length}`)
  return text.replace(pattern, replacement)
}

const validate = (config) => {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) fail('the config must be a JSON object')
  for (const [section, value] of Object.entries(config)) {
    if (!KEYS[section]) fail(`unknown section "${section}" (known: ${Object.keys(KEYS).join(', ')})`)
    if (value === null || typeof value !== 'object' || Array.isArray(value)) fail(`"${section}" must be an object`)
    for (const key of Object.keys(value)) {
      if (!KEYS[section].includes(key)) fail(`unknown key "${section}.${key}" (known: ${KEYS[section].join(', ')})`)
    }
  }
  const text = (section, key, pattern, shape) => {
    const value = config[section]?.[key]
    if (value === undefined) return
    if (typeof value !== 'string' || value.trim() === '' || /[\r\n]/.test(value)) {
      fail(`"${section}.${key}" must be one line of text`)
    }
    if (pattern && !pattern.test(value)) fail(`"${section}.${key}" is not ${shape}: ${value}`)
  }
  text('ios', 'bundleId', BUNDLE_ID, 'a bundle id')
  text('ios', 'teamId', TEAM_ID, 'a ten-character team id')
  text('ios', 'provisioningProfile')
  text('ios', 'displayName')
  text('ios', 'googleServiceInfo')
  text('ios', 'appIcon')
  text('android', 'applicationId', APPLICATION_ID, 'an application id')
  text('android', 'appName')
  text('android', 'googleServices')
  text('android', 'res')
  const hosts = config.links?.hosts
  if (hosts !== undefined) {
    if (hosts === null || typeof hosts !== 'object' || Array.isArray(hosts)) fail('"links.hosts" must be an object')
    for (const [from, to] of Object.entries(hosts)) {
      if (!HOST.test(from)) fail(`"links.hosts" key is not a host: ${from}`)
      if (typeof to !== 'string' || !HOST.test(to)) fail(`"links.hosts" value for ${from} is not a host: ${to}`)
    }
  }
}

const walkFiles = (dir, prefix = '') =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      return entry.isDirectory() ? walkFiles(path.join(dir, entry.name), rel) : [rel]
    })

/**
 * Works out every change without writing anything.
 * @param {{root: string, config: object, configDir: string}} input
 * @returns {{writes: Map<string, string>, copies: {from: string, to: string}[], replaceDirs: {from: string, to: string}[], notes: string[]}}
 */
export const planIdentity = ({ root, config, configDir }) => {
  validate(config)
  const { ios = {}, android = {}, links = {} } = config
  const writes = new Map()
  const copies = []
  const replaceDirs = []
  const notes = []

  const read = (name) => {
    const rel = FILES[name]
    if (writes.has(rel)) return writes.get(rel)
    const full = path.join(root, rel)
    if (!fs.existsSync(full)) shape(rel, `not found in ${root}`)
    return fs.readFileSync(full, 'utf8')
  }
  const edit = (name, change, note) => {
    const before = read(name)
    const after = change(before, FILES[name])
    if (after !== before) {
      writes.set(FILES[name], after)
      notes.push(`${FILES[name]}: ${note}`)
    }
  }
  const source = (value, key, kind) => {
    const full = path.resolve(configDir, value)
    const stat = fs.existsSync(full) ? fs.statSync(full) : undefined
    if (!stat || (kind === 'dir' ? !stat.isDirectory() : !stat.isFile())) {
      fail(`"${key}": no such ${kind === 'dir' ? 'folder' : 'file'}: ${full}`)
    }
    return full
  }

  // ---- iOS ----
  if (ios.bundleId !== undefined || ios.teamId !== undefined) {
    edit(
      'pbxproj',
      (text, file) => {
        const blocks = text.match(/\t\t[0-9A-F]{24} \/\* [^*]+ \*\/ = \{\n\t\t\tisa = XCBuildConfiguration;[\s\S]*?\n\t\t\};/g)
        const own = (blocks ?? []).filter((block) => {
          const id = block.match(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/)?.[1]
          return id !== undefined && !id.includes(TEMPLATE_BUNDLE_ID)
        })
        if (own.length !== 2) shape(file, `expected the app target's two build configurations, found ${own.length}`)
        let out = text
        for (const block of own) {
          let next = block
          if (ios.bundleId !== undefined) {
            next = replaceOnce(
              next,
              /PRODUCT_BUNDLE_IDENTIFIER = [^;]+;/,
              `PRODUCT_BUNDLE_IDENTIFIER = ${pbxValue(ios.bundleId)};`,
              file,
              'PRODUCT_BUNDLE_IDENTIFIER in an app build configuration',
            )
          }
          if (ios.teamId !== undefined) {
            next = replaceOnce(
              next,
              /DEVELOPMENT_TEAM = [^;]*;/,
              `DEVELOPMENT_TEAM = ${ios.teamId};`,
              file,
              'DEVELOPMENT_TEAM in an app build configuration',
            )
          }
          out = out.replace(block, () => next)
        }
        return out
      },
      'the app target\'s bundle id and team',
    )
  }
  if (ios.teamId !== undefined || ios.provisioningProfile !== undefined) {
    edit(
      'xcconfig',
      (text, file) => {
        let out = text
        if (ios.teamId !== undefined) {
          out = replaceOnce(out, /^DEVELOPMENT_TEAM[ \t]*=.*$/m, `DEVELOPMENT_TEAM=${ios.teamId}`, file, 'DEVELOPMENT_TEAM line')
        }
        if (ios.provisioningProfile !== undefined) {
          out = replaceOnce(
            out,
            /^PROVISIONING_PROFILE_SPECIFIER[ \t]*=.*$/m,
            () => `PROVISIONING_PROFILE_SPECIFIER = ${ios.provisioningProfile}`,
            file,
            'PROVISIONING_PROFILE_SPECIFIER line',
          )
        }
        return out
      },
      'the signing team and profile',
    )
  }
  if (ios.bundleId !== undefined || ios.teamId !== undefined || ios.provisioningProfile !== undefined) {
    edit(
      'exportOptions',
      (text, file) => {
        let out = text
        if (ios.teamId !== undefined) {
          out = replaceOnce(
            out,
            /(<key>teamID<\/key>\s*<string>)[^<]*(<\/string>)/,
            (_, a, b) => `${a}${ios.teamId}${b}`,
            file,
            'teamID entry',
          )
        }
        if (ios.bundleId !== undefined || ios.provisioningProfile !== undefined) {
          out = replaceOnce(
            out,
            /(<key>provisioningProfiles<\/key>\s*<dict>\s*<key>)([^<]*)(<\/key>\s*<string>)([^<]*)(<\/string>\s*<\/dict>)/,
            (_, a, id, b, profile, c) =>
              `${a}${ios.bundleId !== undefined ? xml(ios.bundleId) : id}${b}${
                ios.provisioningProfile !== undefined ? xml(ios.provisioningProfile) : profile
              }${c}`,
            file,
            'provisioningProfiles entry with one profile',
          )
        }
        return out
      },
      'the export team and profile',
    )
  }
  if (ios.displayName !== undefined) {
    edit(
      'infoPlist',
      (text, file) =>
        replaceOnce(
          text,
          /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/,
          (_, a, b) => `${a}${xml(ios.displayName)}${b}`,
          file,
          'CFBundleDisplayName entry',
        ),
      'the display name',
    )
  }
  if (ios.googleServiceInfo !== undefined) {
    const from = source(ios.googleServiceInfo, 'ios.googleServiceInfo', 'file')
    read('googleServiceInfo')
    copies.push({ from, to: FILES.googleServiceInfo })
    notes.push(`${FILES.googleServiceInfo}: replaced`)
    const listed = fs.readFileSync(from, 'utf8').match(/<key>BUNDLE_ID<\/key>\s*<string>([^<]*)<\/string>/)?.[1]
    const bundleId = ios.bundleId ?? read('pbxproj').match(/PRODUCT_BUNDLE_IDENTIFIER = ([A-Za-z0-9.-]+);/)?.[1]
    if (listed !== bundleId) fail(`"ios.googleServiceInfo" is for bundle id ${listed}, and the app's is ${bundleId}`)
  }
  if (ios.appIcon !== undefined) {
    const from = source(ios.appIcon, 'ios.appIcon', 'dir')
    if (!fs.existsSync(path.join(from, 'Contents.json'))) fail(`"ios.appIcon": ${from} has no Contents.json`)
    if (!fs.existsSync(path.join(root, FILES.appIcon))) shape(FILES.appIcon, `not found in ${root}`)
    replaceDirs.push({ from, to: FILES.appIcon })
    notes.push(`${FILES.appIcon}: replaced with ${walkFiles(from).length} files`)
  }

  // ---- Android ----
  if (android.applicationId !== undefined) {
    edit(
      'buildGradle',
      (text, file) => {
        const namespaces = [...text.matchAll(/^[ \t]*namespace[ \t]+['"]([^'"]+)['"][ \t]*$/gm)]
        if (namespaces.length !== 1) shape(file, `expected one namespace line, found ${namespaces.length}`)
        const namespace = namespaces[0][1]
        // react-native-config finds BuildConfig by the application id. BuildConfig stays in the namespace, so an
        // application id that differs from it needs this resource, or every Config value reads as empty.
        const pin = (indent) => `${indent}resValue "string", "build_config_package", "${namespace}"`
        return replaceOnce(
          text,
          /^([ \t]*)applicationId[ \t]+"[^"]+"[ \t]*(\n[ \t]*resValue "string", "build_config_package", "[^"]+"[ \t]*)?$/m,
          (_, indent) =>
            `${indent}applicationId "${android.applicationId}"${
              android.applicationId === namespace ? '' : `\n${pin(indent)}`
            }`,
          file,
          'applicationId line',
        )
      },
      'the application id',
    )
  }
  if (android.appName !== undefined) {
    edit(
      'strings',
      (text, file) =>
        replaceOnce(
          text,
          /(<string name="app_name">)[^<]*(<\/string>)/,
          (_, a, b) => `${a}${androidString(android.appName)}${b}`,
          file,
          'app_name string',
        ),
      'the app name',
    )
  }
  if (android.googleServices !== undefined) {
    const from = source(android.googleServices, 'android.googleServices', 'file')
    read('googleServices')
    copies.push({ from, to: FILES.googleServices })
    notes.push(`${FILES.googleServices}: replaced`)
  }
  if (android.applicationId !== undefined || android.googleServices !== undefined) {
    // The google-services Gradle plugin stops the build when no client lists the application id. Say it here.
    const file = android.googleServices !== undefined ? source(android.googleServices, 'android.googleServices', 'file') : path.join(root, FILES.googleServices)
    let listed
    try {
      listed = JSON.parse(fs.readFileSync(file, 'utf8')).client.map((c) => c.client_info.android_client_info.package_name)
    } catch {
      fail(`${file}: not a google-services.json this script can read`)
    }
    const applicationId = android.applicationId ?? read('buildGradle').match(/^[ \t]*applicationId[ \t]+"([^"]+)"/m)?.[1]
    if (!listed.includes(applicationId)) {
      fail(`${file} lists ${listed.join(', ') || 'no application'}, not the application id ${applicationId}: give "android.googleServices" a file that does`)
    }
  }
  if (android.res !== undefined) {
    const from = source(android.res, 'android.res', 'dir')
    const files = walkFiles(from)
    if (files.length === 0) fail(`"android.res": ${from} is empty`)
    for (const rel of files) {
      const to = `${FILES.res}/${rel}`
      if (!fs.existsSync(path.join(root, to))) fail(`"android.res": ${rel} replaces nothing (no ${to})`)
      copies.push({ from: path.join(from, rel), to })
    }
    notes.push(`${FILES.res}: ${files.length} files replaced`)
  }

  // ---- Link hosts ----
  for (const [from, to] of Object.entries(links.hosts ?? {})) {
    // A whole host only: never the tail of a longer one, nor the start of one.
    const whole = (host) => new RegExp(`(?<![A-Za-z0-9.-])${escapeRegExp(host)}(?![A-Za-z0-9-]|\\.[A-Za-z0-9])`, 'g')
    let replaced = 0
    let already = 0
    for (const name of HOST_FILES) {
      const text = read(name)
      const count = [...text.matchAll(whole(from))].length
      already += [...text.matchAll(whole(to))].length
      if (count === 0) continue
      replaced += count
      writes.set(FILES[name], text.replace(whole(from), to))
      notes.push(`${FILES[name]}: ${from} → ${to} (${count})`)
    }
    if (replaced === 0 && already === 0) {
      fail(`"links.hosts": ${from} is in none of ${HOST_FILES.map((name) => FILES[name]).join(', ')}`)
    }
  }

  // A copied file would silently overwrite an edit made above (an "android.res" strings.xml over "android.appName").
  for (const { to } of copies) {
    if (writes.has(to)) fail(`${to} is both edited and replaced by a copied file: give one or the other`)
  }

  return { writes, copies, replaceDirs, notes }
}

/** Writes a plan into `root`. */
export const applyPlan = (root, plan) => {
  for (const [rel, content] of plan.writes) fs.writeFileSync(path.join(root, rel), content)
  for (const { from, to } of plan.copies) fs.copyFileSync(from, path.join(root, to))
  for (const { from, to } of plan.replaceDirs) {
    const target = path.join(root, to)
    fs.rmSync(target, { recursive: true, force: true })
    fs.cpSync(from, target, { recursive: true })
  }
}

/** @returns {number} the exit code */
export const main = (argv, env = process.env, out = console) => {
  let values
  try {
    ;({ values } = parseArgs({
      args: argv,
      options: { config: { type: 'string' }, root: { type: 'string' }, 'dry-run': { type: 'boolean' } },
    }))
  } catch (error) {
    out.error(`apply-app-identity: ${error.message}`)
    return 1
  }
  const configPath = values.config ?? (env.APP_IDENTITY_CONFIG || undefined)
  if (configPath === undefined) {
    out.log('apply-app-identity: no config given; nothing changed')
    return 0
  }
  const root = path.resolve(values.root ?? REPO_ROOT)
  try {
    let config
    try {
      config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    } catch (error) {
      fail(`cannot read the config ${configPath}: ${error.message}`)
    }
    const plan = planIdentity({ root, config, configDir: path.dirname(path.resolve(configPath)) })
    if (!values['dry-run']) applyPlan(root, plan)
    for (const note of plan.notes) out.log(`${values['dry-run'] ? 'would change' : 'changed'} ${note}`)
    if (plan.notes.length === 0) out.log('apply-app-identity: the config asks for nothing new; nothing changed')
    return 0
  } catch (error) {
    if (!(error instanceof IdentityError)) throw error
    out.error(`apply-app-identity: ${error.message}`)
    out.error('apply-app-identity: nothing was written')
    return 1
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)))
}
