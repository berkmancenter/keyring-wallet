/**
 * The app's i18next does not HTML-escape values (`initLanguages`, so names are drawn as typed). That is safe only while
 * no t() result reaches HTML or script, so every such sink in core's and the app's source is listed here, and a new
 * one fails this test until it is read: either it is never fed t() output, or it escapes there itself, and then it
 * joins the allow-list with that reason.
 *
 * The sinks looked for: a WebView (its `source` may be html), injected JavaScript, React's raw HTML, the DOM, the
 * print and PDF builders, and a `<Trans>` given `values` (its string is parsed for tags). Read from source, not tests.
 * Checked on 2026-12-05: the one WebView loads a URI (the home footer's page), and nothing else matches.
 */
import { existsSync, readdirSync, readFileSync } from 'fs'
import path from 'path'

const CORE = path.resolve(__dirname, '../../src')
const APP = path.resolve(__dirname, '../../../../app/src')

/** Each sink: a name and the source that is one. */
const SINKS: readonly (readonly [string, RegExp])[] = [
  ['WebView', /<WebView\b/],
  ['html source', /source=\{\{\s*html\s*:/],
  ['injected JavaScript', /\binjectJavaScript\b|\binjectedJavaScript\w*\b/],
  ['raw HTML', /dangerouslySetInnerHTML|\.innerHTML\b|\.outerHTML\b|document\.write\b/],
  ['print or PDF', /['"]react-native-print['"]|['"]react-native-html-to-pdf['"]|printToFileAsync|RNHTMLtoPDF/],
  ['Trans with values', /<Trans\b[^>]*\bvalues=/],
]

/**
 * Read and allowed, each with why: the file, the sink, and the line that must still hold for the reason to stand.
 * WebDisplay's WebView loads `destinationUrl` as a URI, never html; its only caller is the home footer.
 */
const ALLOWED: readonly { file: string; sink: string; holds: RegExp }[] = [
  { file: 'app/src/screens/WebDisplay.tsx', sink: 'WebView', holds: /source=\{\{\s*uri:\s*destinationUrl\s*\}\}/ },
]

function sources(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(full)
    return /\.(tsx?|jsx?)$/.test(entry.name) && !/\.test\.[jt]sx?$/.test(entry.name) ? [full] : []
  })
}

/** The sinks in `text`, by name. */
const sinksIn = (text: string): string[] => SINKS.filter(([, re]) => re.test(text)).map(([name]) => name)

const ROOT = path.resolve(__dirname, '../../../..')
const found = [...sources(CORE), ...sources(APP)].flatMap((file) =>
  sinksIn(readFileSync(file, 'utf8')).map((sink) => ({ file: path.relative(ROOT, file), sink }))
)

describe('no t() result reaches HTML or script', () => {
  it('reads both trees: core and the app', () => {
    expect(sources(CORE).length).toBeGreaterThan(100)
    expect(sources(APP).length).toBeGreaterThan(20)
  })

  it('every sink in the source is one read and allowed', () => {
    const unread = found.filter((f) => !ALLOWED.some((a) => a.file === f.file && a.sink === f.sink))
    expect(unread).toEqual([])
  })

  it('each allowed sink still holds for its reason, and is still there', () => {
    for (const a of ALLOWED) {
      const text = readFileSync(path.join(ROOT, a.file), 'utf8')
      expect([a.file, sinksIn(text)]).toEqual([a.file, expect.arrayContaining([a.sink])])
      expect([a.file, a.holds.test(text)]).toEqual([a.file, true])
    }
  })

  it('CONTROL: each sink is caught in a sample, and plain text is not', () => {
    expect(sinksIn('<WebView source={{ html: page }} />')).toEqual(['WebView', 'html source'])
    expect(sinksIn('ref.current?.injectJavaScript(code)')).toEqual(['injected JavaScript'])
    expect(sinksIn('<div dangerouslySetInnerHTML={{ __html: x }} />')).toEqual(['raw HTML'])
    expect(sinksIn("import RNPrint from 'react-native-print'")).toEqual(['print or PDF'])
    expect(sinksIn('<Trans i18nKey="A.B" values={{ name }} />')).toEqual(['Trans with values'])
    expect(sinksIn("<Trans i18nKey='A.B' components={{ b: <Text /> }} />")).toEqual([])
    expect(sinksIn("Share.share({ message: t('A.B', { name }) })")).toEqual([])
  })
})
