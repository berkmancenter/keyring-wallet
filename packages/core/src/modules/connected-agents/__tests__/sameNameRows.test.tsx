/**
 * Two base agents of one name on the AI agents list (eb, 12-05): each such row says when it was connected ("Connected
 * 3 Mar"), with the time when the two were connected on the same local day, so the owner can tell them apart. A row
 * whose name no other row shares says nothing, and the Memory access rows are left as they are. The dates are our own
 * locale files' words (`utils/localDay`), never the engine's.
 */
import { render, within } from '@testing-library/react-native'
import i18next from 'i18next'
import React from 'react'
import type * as reactI18next from 'react-i18next'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import { agentRow } from '../../../screens/agents/AgentDetailsScreen'
import { dateWords } from '../../../utils/localDay'
import { testIdWithKey } from '../../../utils/testable'
import MemoryAccessRow from '../components/MemoryAccessRow'
import AgentListView, { AgentRowData, connectedOnDates } from '../screens/AgentListView'
import { viewOf } from '../status'
import { agentRecord, FIXTURE_NOW, fixtureNames } from '../testing/fixtures'

import { formatSampleTime, HCP_CONNECTED, HCP_LIST_NOW } from './fixtures/screenStatesHcpList'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
const mockUses24HourClock = jest.fn(() => true)
jest.mock('react-native-localize', () => ({
  ...jest.requireActual('../../../../__mocks__/custom/react-native-localize'),
  uses24HourClock: () => mockUses24HourClock(),
}))

const words18n = i18next.createInstance()
words18n.init({
  lng: 'en',
  resources: { en: { translation: en }, fr: { translation: fr }, 'pt-BR': { translation: ptBr } },
  initImmediate: false,
})

const id = testIdWithKey
// This year, so a short date has no year (shortDate's 'auto').
const YEAR = new Date().getFullYear()
const at = (month: number, day: number, hour: number, minute: number) =>
  new Date(YEAR, month, day, hour, minute).toISOString()
const NOW = new Date(YEAR, 11, 4, 12, 0)

const row = (over: Partial<AgentRowData>): AgentRowData => ({
  id: 'did:key:z6MkNotes',
  name: 'Notes helper',
  status: 'connected',
  temporary: false,
  keyChanged: false,
  ...over,
})

const englishWords = () => dateWords(words18n.getFixedT('en'))

describe('connectedOnDates', () => {
  it('dates each row whose name another shares, case and spacing aside; a unique name gets none', () => {
    const dates = connectedOnDates(
      [
        row({ id: 'a', name: 'Notes helper', createdAt: at(2, 3, 9, 5) }),
        row({ id: 'b', name: '  notes   HELPER ', createdAt: at(2, 5, 16, 1) }),
        row({ id: 'c', name: 'Travel agent', createdAt: at(2, 3, 9, 5) }),
      ],
      englishWords(),
      true,
      NOW
    )
    expect(dates).toEqual({ a: '3 Mar', b: '5 Mar' })
  })

  it('adds the time on rows of one name connected the same local day, and only on those', () => {
    const dates = connectedOnDates(
      [
        row({ id: 'a', createdAt: at(2, 3, 9, 5) }),
        row({ id: 'b', createdAt: at(2, 3, 16, 1) }),
        row({ id: 'c', createdAt: at(2, 4, 8, 0) }),
      ],
      englishWords(),
      true,
      NOW
    )
    expect(dates).toEqual({ a: '3 Mar, 09:05', b: '3 Mar, 16:01', c: '4 Mar' })
  })

  it('CONTROL: the same day under two different names is no reason for the time, nor for a line', () => {
    const dates = connectedOnDates(
      [
        row({ id: 'a', name: 'Notes helper', createdAt: at(2, 3, 9, 5) }),
        row({ id: 'b', name: 'Travel agent', createdAt: at(2, 3, 16, 1) }),
      ],
      englishWords(),
      true,
      NOW
    )
    expect(dates).toEqual({})
  })

  it('a row with no readable date gets no line; its twin still gets its own', () => {
    const dates = connectedOnDates(
      [row({ id: 'a', createdAt: at(2, 3, 9, 5) }), row({ id: 'b' }), row({ id: 'c', createdAt: 'not a date' })],
      englishWords(),
      true,
      NOW
    )
    expect(dates).toEqual({ a: '3 Mar' })
  })
})

describe('the rows carry when each was connected', () => {
  it("viewOf gives the record's createdAt, and the list row keeps it", () => {
    const record = agentRecord()
    const view = viewOf(record, { now: FIXTURE_NOW, names: fixtureNames })
    if (!view) throw new Error('no view')
    expect(view.createdAt).toBe(record.createdAt)
    expect(agentRow(view).createdAt).toBe(record.createdAt)
  })
})

describe('AgentListView: the "Connected <date>" line', () => {
  let spy: jest.SpyInstance | undefined
  const speak = async (language: string) => {
    await words18n.changeLanguage(language)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const i18nModule = require('react-i18next') as typeof reactI18next
    spy = jest.spyOn(i18nModule, 'useTranslation').mockReturnValue({
      t: words18n.t.bind(words18n),
      i18n: words18n,
    } as unknown as ReturnType<typeof reactI18next.useTranslation>)
  }
  afterEach(async () => {
    spy?.mockRestore()
    spy = undefined
    mockUses24HourClock.mockReturnValue(true)
    await words18n.changeLanguage('en')
  })

  const none = () => undefined
  const show = (agents: AgentRowData[], other?: React.ComponentProps<typeof AgentListView>['other']) =>
    render(
      <BasicAppContext>
        <AgentListView
          agents={agents}
          read
          onOpen={none}
          onConnect={none}
          onExtend={none}
          onRemove={none}
          onConnectAgain={none}
          other={other}
        />
      </BasicAppContext>
    )
  const lineOf = (rowNode: ReturnType<ReturnType<typeof show>['getAllByTestId']>[number]) =>
    within(rowNode).queryByTestId(id('AgentRowConnectedOn'))

  it('two rows of one name each say when they were connected; a uniquely named row says nothing', async () => {
    await speak('en')
    const tree = show([
      row({ id: 'a', status: 'revoked', createdAt: at(2, 3, 9, 5) }),
      row({ id: 'b', name: 'notes helper', createdAt: at(2, 5, 16, 1) }),
      row({ id: 'c', name: 'Travel agent', createdAt: at(2, 3, 9, 5) }),
    ])
    const rows = tree.getAllByTestId(id('AgentRow'))
    expect(rows).toHaveLength(3)
    expect(lineOf(rows[0])?.props.children).toBe('Connected 3 Mar')
    expect(lineOf(rows[1])?.props.children).toBe('Connected 5 Mar')
    // Control: the unique name has no line.
    expect(lineOf(rows[2])).toBeNull()
    expect(tree.getAllByTestId(id('AgentRowConnectedOn'))).toHaveLength(2)
    // The row's own status stays as it was.
    expect(within(rows[0]).getByText(en.ConnectedAgents.StatusRevoked)).toBeTruthy()
    // A screen reader hears it too, so the two rows are not read the same.
    expect(within(rows[0]).getByTestId(id('AgentRowOpen')).props.accessibilityLabel).toContain('Connected 3 Mar')
    expect(within(rows[2]).getByTestId(id('AgentRowOpen')).props.accessibilityLabel).not.toContain('Connected')
  })

  it('two rows of one name connected the same day say the time too', async () => {
    await speak('en')
    const tree = show([row({ id: 'a', createdAt: at(2, 3, 9, 5) }), row({ id: 'b', createdAt: at(2, 3, 16, 1) })])
    const rows = tree.getAllByTestId(id('AgentRow'))
    expect(lineOf(rows[0])?.props.children).toBe('Connected 3 Mar, 09:05')
    expect(lineOf(rows[1])?.props.children).toBe('Connected 3 Mar, 16:01')
  })

  it("on a 12-hour phone, the phone's clock", async () => {
    await speak('en')
    mockUses24HourClock.mockReturnValue(false)
    const tree = show([row({ id: 'a', createdAt: at(2, 3, 9, 5) }), row({ id: 'b', createdAt: at(2, 3, 16, 1) })])
    const rows = tree.getAllByTestId(id('AgentRow'))
    expect(lineOf(rows[1])?.props.children).toBe('Connected 3 Mar, 4:01 PM')
  })

  it("in French and Portuguese, the language's own months", async () => {
    await speak('fr')
    let rows = show([
      row({ id: 'a', createdAt: at(2, 3, 9, 5) }),
      row({ id: 'b', createdAt: at(2, 5, 9, 5) }),
    ]).getAllByTestId(id('AgentRow'))
    expect(lineOf(rows[0])?.props.children).toBe('Connecté le 3 mars')
    spy?.mockRestore()
    await speak('pt-BR')
    rows = show([
      row({ id: 'a', createdAt: at(2, 3, 9, 5) }),
      row({ id: 'b', createdAt: at(2, 5, 9, 5) }),
    ]).getAllByTestId(id('AgentRow'))
    expect(lineOf(rows[0])?.props.children).toBe('Conectado em 3 de mar.')
  })

  it('the Memory access rows are untouched: their names do not count, and they get no line', async () => {
    await speak('en')
    const memoryRows = {
      count: 1,
      failed: false,
      rows: (
        <MemoryAccessRow
          connection={HCP_CONNECTED}
          now={HCP_LIST_NOW}
          formatTime={formatSampleTime}
          onOpen={none}
          onRevoke={none}
          onWhatItSaw={none}
        />
      ),
    }
    // One base "Notes helper" beside a Memory access "Notes helper": no line anywhere.
    const alone = show([row({ id: 'a', createdAt: at(2, 3, 9, 5) })], memoryRows)
    expect(alone.getByTestId(id('HcpAgentRow'))).toBeTruthy()
    expect(alone.queryByTestId(id('AgentRowConnectedOn'))).toBeNull()
    // Two base rows of that name: the two base rows have their lines, the Memory access row none.
    const twins = show(
      [row({ id: 'a', createdAt: at(2, 3, 9, 5) }), row({ id: 'b', createdAt: at(2, 5, 9, 5) })],
      memoryRows
    )
    expect(twins.getAllByTestId(id('AgentRowConnectedOn'))).toHaveLength(2)
    expect(twins.getAllByTestId(id('AgentRow')).map((r) => lineOf(r)?.props.children)).toEqual([
      'Connected 3 Mar',
      'Connected 5 Mar',
    ])
    expect(within(twins.getByTestId(id('HcpAgentRow'))).queryByTestId(id('AgentRowConnectedOn'))).toBeNull()
  })
})
