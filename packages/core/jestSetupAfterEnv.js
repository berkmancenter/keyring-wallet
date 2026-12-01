/* eslint-disable no-undef */
// This runs after Jest environment is set up, so Jest globals like beforeEach are available

// Clear notification exclusion list before each test to prevent cross-test pollution
beforeEach(() => {
  // Dynamic import to avoid issues with module resolution timing
  try {
    const { clearExcludedNotificationConnectionIds } = require('./src/hooks/notifications')
    if (clearExcludedNotificationConnectionIds) {
      clearExcludedNotificationConnectionIds()
    }
  } catch (_e) {
    // Module may not be loaded yet, that's okay
  }
})

// RNTL's async helpers (waitFor, findBy*) give an awaited read 1000 ms by default, which is a budget, not a
// correctness bound: a test that reads state produced by a mocked async call fails on a loaded machine while
// passing on an idle one. jest's own testTimeout is 12 s, so the 1 s cliff is the narrower limit and the one
// that flakes. 3000 ms leaves room for a slow CI runner, still fails a genuinely hung read well inside
// testTimeout (three sequential waits fit inside the 12 s), and stays under the 4 s the hang detector
// treats as hung, so a real hang still reads as a hang rather than as a budget overrun.
require('@testing-library/react-native').configure({ asyncUtilTimeout: 3000 })

// A failed `expect(element).toBeNull()` makes jest print the element it received. A rendered element is a
// react-test-renderer instance, which points at React's whole fiber tree, and printing that takes about 400 ms on a
// developer's machine and over a second on the CI runner, with the thread held throughout. Inside `waitFor` every
// failed poll pays it, so two or three polls use up the whole wait and the test fails with nothing wrong in the app.
// Measured 2026-12-01 on src/screens/agents/__tests__/answersOthersWiring.test.tsx:213, which the merge queue had
// failed twice: a CPU profile of the step shows the time under jest's message for `toBeNull`, in pretty-format, and
// the sheet the test waits for closing in the first tick the thread is free.
//
// So a rendered element says what it is in one line. jest's printer calls `toJSON` on a value that has one
// (jest-matcher-utils `stringify`, pretty-format `callToJSON`), and react-test-renderer's instances have none of
// their own. `__tests__/renderedElementPrints.test.tsx` holds this.
try {
  const React = require('react')
  const testRenderer = require('react-test-renderer')
  let made
  testRenderer.act(() => {
    made = testRenderer.create(React.createElement('View'))
  })
  const instance = Object.getPrototypeOf(made.root)
  if (!Object.prototype.hasOwnProperty.call(instance, 'toJSON')) {
    Object.defineProperty(instance, 'toJSON', {
      configurable: true,
      writable: true,
      enumerable: false,
      value: function describeRenderedElement() {
        const type = this.type
        const name = typeof type === 'string' ? type : (type && (type.displayName || type.name)) || 'Component'
        const props = this.props || {}
        const said = { element: name }
        if (props.testID !== undefined) said.testID = props.testID
        if (props.accessibilityLabel !== undefined) said.accessibilityLabel = props.accessibilityLabel
        return said
      },
    })
  }
  testRenderer.act(() => made.unmount())
} catch (_e) {
  // A suite that replaces React or the renderer keeps jest's own printing.
}
