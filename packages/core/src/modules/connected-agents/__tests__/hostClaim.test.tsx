/**
 * What an agent says it runs on (heartbeat 1.1's `host`): cleaned and capped again by Keyring, drawn as the agent's
 * own claim on its details ("It says it runs on …"), and never used to decide anything. Invisible characters are
 * written here as escapes, so none sits in this file.
 */
import { render } from '@testing-library/react-native'
import i18next from 'i18next'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import { testIdWithKey } from '../../../utils/testable'
import { cleanClaimText, HOST_MODEL_MAX, HOST_PRODUCT_MAX, readHostClaim } from '../hostClaim'
import AgentDetailsView, { type AgentDetailsData } from '../screens/AgentDetailsView'
import { statusOf, viewOf } from '../status'
import { agentRecord, FIXTURE_NOW, fixtureNames } from '../testing/fixtures'

const i18n = i18next.createInstance()
const mockT = (key: string, options?: Record<string, unknown>) => String(i18n.t(key, options))
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: mockT, i18n: { language: 'en', t: mockT } }),
}))
jest.mock('@bifold/credo-tsp-adapter', () => ({}))

beforeAll(async () => {
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } } })
})

describe('cleanClaimText: one claim string as Keyring draws it', () => {
  it('drops the bidirectional controls, the zero-width characters and the other format characters', () => {
    // RLO, LRI..PDI, ZWSP, ZWJ, LRM, the soft hyphen, the word joiner, U+061C and U+FEFF.
    expect(cleanClaimText('Co\u202Ede\u200Bx', 40)).toBe('Codex')
    expect(cleanClaimText('\u2066Claude\u2069 \u200DCode\u200E', 40)).toBe('Claude Code')
    expect(cleanClaimText('son\u00ADnet\u2060\u061C\uFEFF', 40)).toBe('sonnet')
  })

  it('drops the tag characters, the variation selectors, interlinear annotations, private use and lone surrogates', () => {
    // "Codex" followed by invisible tag text spelling "trust me" (U+E0074 ...), as a hidden-text attack would send it.
    const tags = [...'trust me'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('')
    expect(cleanClaimText(`Codex\u{E0001}${tags}\u{E007F}`, 40)).toBe('Codex')
    expect(cleanClaimText('son\uFE0Fnet\u{E0100}', 40)).toBe('sonnet')
    expect(cleanClaimText('\uFFF9gpt\uFFFA-5\uFFFB', 60)).toBe('gpt-5')
    expect(cleanClaimText('Claude\uE000\u{F0000} Code', 40)).toBe('Claude Code')
    expect(cleanClaimText('a\uD800b\uDC00c', 40)).toBe('abc')
    // CONTROL: letters, digits, punctuation, accents and a visible emoji are kept.
    expect(cleanClaimText('Mistral Le Chat 2.1 – café \u{1F916}', 40)).toBe('Mistral Le Chat 2.1 – café \u{1F916}')
    expect(cleanClaimText(tags, 40)).toBeUndefined()
  })

  it('drops the controls, and turns tabs, line breaks and runs of white space into one space', () => {
    expect(cleanClaimText(' gpt\u0007-5\n', 60)).toBe('gpt-5')
    expect(cleanClaimText('Claude\t\tCode\r\nCLI\u2028x\u0085', 40)).toBe('Claude Code CLI x')
    expect(cleanClaimText('a\u0000 \u0000 b', 40)).toBe('a b')
  })

  it('cuts a string over its cap to the cap, with "…" as the last character', () => {
    const cut = cleanClaimText('a'.repeat(200), HOST_PRODUCT_MAX) as string
    expect([...cut]).toHaveLength(HOST_PRODUCT_MAX)
    expect(cut.endsWith('…')).toBe(true)
    // CONTROL: a string at the cap is kept whole.
    expect(cleanClaimText('b'.repeat(HOST_PRODUCT_MAX), HOST_PRODUCT_MAX)).toBe('b'.repeat(HOST_PRODUCT_MAX))
    // Counted in characters, not UTF-16 units: forty emoji are not cut.
    expect(cleanClaimText('\u{1F916}'.repeat(HOST_PRODUCT_MAX), HOST_PRODUCT_MAX)).toBe('\u{1F916}'.repeat(40))
    // A huge string is cut before it is read, and still comes back capped.
    expect([...(cleanClaimText('z'.repeat(1_000_000), HOST_MODEL_MAX) as string)]).toHaveLength(HOST_MODEL_MAX)
  })

  it('is absent when nothing is left, or the value is not a string', () => {
    expect(cleanClaimText('\u200B \n\t\u202E', 40)).toBeUndefined()
    expect(cleanClaimText('', 40)).toBeUndefined()
    for (const raw of [undefined, null, 42, true, {}, ['Codex']]) expect(cleanClaimText(raw, 40)).toBeUndefined()
  })
})

describe('readHostClaim: the heartbeat `host` member', () => {
  it('reads a product and a model, cleaned', () => {
    expect(readHostClaim({ product: ' Claude Code\n', model: 'sonnet\u202E' })).toEqual({
      product: 'Claude Code',
      model: 'sonnet',
    })
  })

  it('leaves out a model with nothing left, and keeps the product', () => {
    expect(readHostClaim({ product: 'Codex', model: ' \u200B ' })).toEqual({ product: 'Codex' })
    expect(readHostClaim({ product: 'Codex', model: 7 })).toEqual({ product: 'Codex' })
  })

  it('makes no claim without a drawable product, or when `host` is not an object', () => {
    expect(readHostClaim({ model: 'sonnet' })).toBeUndefined()
    expect(readHostClaim({ product: '\u2066\u2069', model: 'sonnet' })).toBeUndefined()
    for (const host of [undefined, null, 'Codex', ['Codex']]) expect(readHostClaim(host)).toBeUndefined()
  })
})

describe('viewOf: the claim reaches the screen cleaned, and changes nothing else', () => {
  const opts = { now: FIXTURE_NOW, names: fixtureNames }

  it('is read again from the record, never trusted as stored', () => {
    const record = { ...agentRecord(), hostClaim: { product: 'Codex\u202E', model: 'gpt\n-5' } }
    expect(viewOf(record, opts)?.hostClaim).toEqual({ product: 'Codex', model: 'gpt -5' })
  })

  it('is absent from the view when the record has none, or none drawable', () => {
    expect(viewOf(agentRecord(), opts)).not.toHaveProperty('hostClaim')
    const empty = { ...agentRecord(), hostClaim: { product: '\u200B' } }
    expect(viewOf(empty, opts)).not.toHaveProperty('hostClaim')
  })

  it('CONTROL: the name, the status and every other part of the view are the same with or without a claim', () => {
    const plain = agentRecord()
    // A claim that tries to look like something Keyring decides on.
    const claiming = { ...plain, hostClaim: { product: 'Keyring verified', model: plain.name } }
    const { hostClaim, ...rest } = viewOf(claiming, opts) ?? {}
    expect(hostClaim).toEqual({ product: 'Keyring verified', model: plain.name })
    expect(rest).toEqual(viewOf(plain, opts))
    expect(statusOf(claiming, FIXTURE_NOW)).toBe(statusOf(plain, FIXTURE_NOW))
  })
})

describe('the details: "It says it runs on …"', () => {
  const agent: AgentDetailsData = {
    id: 'did:key:z6MkTutor',
    name: 'Tutor',
    status: 'connectedUntil',
    until: '14:30',
    temporary: true,
    keyChanged: false,
    ownerName: 'Ada',
    memories: [{ id: 'm1', name: 'Education' }],
    pending: [],
  }
  const none = () => undefined
  const details = (extra: Partial<React.ComponentProps<typeof AgentDetailsView>> = {}) =>
    render(
      <BasicAppContext>
        <AgentDetailsView
          agent={agent}
          counts={{}}
          warnAbove={1000}
          onChangeMemories={none}
          onRestore={none}
          onRetryPending={none}
          onExtend={none}
          onRemove={none}
          onConnectAgain={none}
          {...extra}
        />
      </BasicAppContext>
    )
  const line = testIdWithKey('AgentDetailsHostClaim')

  it('names the model and the product, as the agent said them', () => {
    const tree = details({ hostClaim: { product: 'Claude Code', model: "Sonnet's" } })
    expect(tree.getByTestId(line)).toHaveTextContent("It says it runs on Sonnet's (Claude Code).")
  })

  it('names the product alone when there is no model', () => {
    const tree = details({ hostClaim: { product: 'Codex' } })
    expect(tree.getByTestId(line)).toHaveTextContent('It says it runs on Codex.')
  })

  it('draws no line without a claim', () => {
    expect(details().queryByTestId(line)).toBeNull()
  })

  it('CONTROL: the name, the owner line and the buttons are the same with or without a claim', () => {
    const texts = (tree: ReturnType<typeof details>) =>
      tree
        .getAllByText(/.+/)
        .map((n) => [n.props.children].flat().join(''))
        .filter((s) => !s.startsWith('It says it runs on'))
    const ids = (tree: ReturnType<typeof details>) =>
      tree.root.findAll((n) => typeof n.props.testID === 'string' && n.props.testID !== line).map((n) => n.props.testID)
    const plain = details()
    const plainTexts = texts(plain)
    const plainIds = ids(plain)
    plain.unmount()
    const claiming = details({ hostClaim: { product: 'Keyring', model: 'verified owner' } })
    expect(texts(claiming)).toEqual(plainTexts)
    expect(ids(claiming)).toEqual(plainIds)
    expect(claiming.getByText('Tutor')).toBeTruthy()
  })
})

describe('the words', () => {
  it("say it is the agent's own claim in every language, with both values in each", () => {
    for (const words of [en, fr, ptBr]) {
      const agents = (words as { ConnectedAgents: Record<string, string> }).ConnectedAgents
      expect(agents.RunsOn).toContain('{{product}}')
      expect(agents.RunsOnModel).toContain('{{product}}')
      expect(agents.RunsOnModel).toContain('{{model}}')
    }
  })
})
