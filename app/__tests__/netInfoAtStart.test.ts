/**
 * The app applies its netinfo configuration when it starts (283.5): `netInfoConfig` was defined from the first commit
 * and never applied, so netinfo ran its default check and the "No internet connection" banner stayed up while messages
 * flowed. Read from App.tsx's source, as a module-level call before the component, so it runs before NetworkProvider
 * mounts. (Importing App.tsx under jest would start the whole app.)
 */
import { readFileSync } from 'fs'
import path from 'path'

const app = readFileSync(path.resolve(__dirname, '../App.tsx'), 'utf8')

test('App.tsx calls configureNetInfo() at module level, before the App component', () => {
  const call = app.search(/^configureNetInfo\(\)\s*$/m)
  const component = app.search(/^const App = /m)
  expect(call).toBeGreaterThan(-1)
  expect(component).toBeGreaterThan(call)
  expect(app).toMatch(/^import \{ configureNetInfo \} from '@\/utils\/net-info-config'$/m)
})
