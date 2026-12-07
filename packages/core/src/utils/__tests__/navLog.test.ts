import fs from 'node:fs'
import path from 'node:path'

import { Screens, Stacks, TabStacks } from '../../types/navigators'
import { focusedScreenLabel, logScreenChange, resetScreenLog } from '../navLog'

// MainStack's state: the tabs, Contacts focused, with `top` pushed over them when given.
const main = (contactRoutes: any[] = [{ name: Screens.Contacts }], top?: any) => ({
  type: 'stack',
  index: top ? 1 : 0,
  routes: [
    {
      name: Stacks.TabStack,
      state: {
        type: 'tab',
        index: 1,
        routes: [
          { name: TabStacks.HomeStack, state: { type: 'stack', index: 0, routes: [{ name: Screens.Home }] } },
          {
            name: TabStacks.ContactStack,
            state: { type: 'stack', index: contactRoutes.length - 1, routes: contactRoutes },
          },
        ],
      },
    },
    ...(top ? [top] : []),
  ],
})

const SECRET_PARAMS = {
  connectionId: 'conn-secret-1',
  did: 'did:peer:2.Ez6LSsecretsecret',
  link: 'https://example.org/invite?oob=secretsecret',
  name: 'Alice Secretname',
}

let info: jest.SpyInstance
beforeEach(() => {
  resetScreenLog()
  info = jest.spyOn(console, 'info').mockImplementation(() => undefined)
})
afterEach(() => info.mockRestore())

const logged = () => info.mock.calls.map((args) => args.join(' '))

describe('the problem report says which screen the person was on', () => {
  it('a change of focus logs the new screen once, with its stack', () => {
    logScreenChange(main() as any)
    logScreenChange(main([{ name: Screens.Contacts }, { name: Screens.ContactDetails }]) as any)
    expect(logged()).toEqual([
      `[Nav] ${TabStacks.ContactStack} › ${Screens.Contacts}`,
      `[Nav] ${TabStacks.ContactStack} › ${Screens.ContactDetails}`,
    ])
  })

  it('control: a state change on the same focused screen logs nothing', () => {
    logScreenChange(main() as any)
    // The same screen with new params, and the other tab's stack changing underneath: still Contacts.
    logScreenChange(main([{ name: Screens.Contacts, params: { filter: 'x' } }]) as any)
    const otherTab = main() as any
    otherTab.routes[0].state.routes[0].state.routes.push({ name: Screens.Settings })
    logScreenChange(otherTab)
    expect(logged()).toEqual([`[Nav] ${TabStacks.ContactStack} › ${Screens.Contacts}`])
  })

  it('a screen with params logs its name and none of their values', () => {
    logScreenChange(main(undefined, { name: Screens.Chat, params: SECRET_PARAMS }) as any)
    logScreenChange(main([{ name: Screens.Contacts }, { name: Screens.ContactDetails, params: SECRET_PARAMS }]) as any)
    expect(logged()).toEqual([`[Nav] ${Screens.Chat}`, `[Nav] ${TabStacks.ContactStack} › ${Screens.ContactDetails}`])
    const all = logged().join('\n')
    for (const value of Object.values(SECRET_PARAMS)) expect(all).not.toContain(value)
    expect(all).not.toMatch(/secret/i)
  })

  it('no state, or a state with no routes, logs nothing', () => {
    logScreenChange(undefined)
    logScreenChange({ type: 'stack', index: 0, routes: [] } as any)
    expect(focusedScreenLabel(undefined)).toBeUndefined()
    expect(info).not.toHaveBeenCalled()
  })

  it('a top-level screen with no stack around it logs its name alone', () => {
    logScreenChange({ type: 'stack', index: 0, routes: [{ name: Screens.Onboarding }] } as any)
    expect(logged()).toEqual([`[Nav] ${Screens.Onboarding}`])
  })
})

describe('NavContainer wires it', () => {
  it('logs on every state change and once the container is ready', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../contexts/navigation.tsx'), 'utf8')
    expect(source).toMatch(/onStateChange=\{onStateChange\}/)
    expect(source).toMatch(/noteNavigationState\(state\)\s*\n\s*logScreenChange\(state\)/)
    expect(source).toMatch(/onReady=\{\(\) => logScreenChange\(navigationRef\?\.getRootState\(\)\)\}/)
  })
})
