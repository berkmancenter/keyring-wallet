/**
 * The Developer-only preview of the linked agent views (plan §11 Q11; 2026-12-01-bam-3.md section 5, T27): the example
 * banner, the example list as the AI agents list would draw it, and each example's details and Revoke sheet.
 */
import { fireEvent, render, waitFor, within } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import LinkedAgentsPreviewScreen from '../LinkedAgentsPreviewScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = () =>
  render(
    <BasicAppContext>
      <LinkedAgentsPreviewScreen />
    </BasicAppContext>
  )

/** Every testID on the screen, top to bottom. */
const idsInOrder = (tree: ReturnType<typeof show>): string[] =>
  tree.UNSAFE_root.findAll((node) => typeof node.type === 'string' && typeof node.props.testID === 'string').map(
    (node) => String(node.props.testID).replace('com.ariesbifold:id/', '')
  )

describe('the linked agents preview', () => {
  it('shows the example banner above every row', () => {
    const tree = show()
    expect(tree.getByText('LinkedAgents.PreviewBanner')).toBeTruthy()
    const ids = idsInOrder(tree)
    const banner = ids.indexOf('LinkedPreviewBanner')
    expect(banner).toBeGreaterThanOrEqual(0)
    expect(banner).toBeLessThan(ids.indexOf('LinkedAgentRow'))
    expect(banner).toBeLessThan(ids.indexOf('LinkedPreviewUnlinked'))
  })

  it('draws the five linked examples as one row each, and the two unlinked ones apart', () => {
    const tree = show()
    expect(tree.getAllByTestId(id('LinkedAgentRow'))).toHaveLength(5)
    expect(tree.getAllByTestId(id('LinkedPreviewUnlinked'))).toHaveLength(2)
    expect(tree.getByText('Example: Travel helper (not linked)')).toBeTruthy()
    expect(tree.getByText('Example: Recipe helper (not linked)')).toBeTruthy()
  })

  it('a row opens its details under the banner, and Revoke there opens the sheet, which ends both', async () => {
    const tree = show()
    const first = tree.getAllByTestId(id('LinkedAgentRow'))[0]
    expect(within(first).getByText('Example: Notes helper')).toBeTruthy()
    // CONTROL: nothing is open yet.
    expect(tree.queryByTestId(id('LinkedAgentDetails'))).toBeNull()
    expect(tree.getAllByTestId(id('LinkedPreviewBanner'))).toHaveLength(1)

    fireEvent.press(within(first).getByTestId(id('LinkedAgentRowOpen')))
    expect(tree.getByTestId(id('LinkedAgentDetails'))).toBeTruthy()
    expect(tree.getAllByTestId(id('LinkedPreviewBanner'))).toHaveLength(2)

    fireEvent.press(tree.getByTestId(id('LinkedAgentDetailsRevoke')))
    expect(tree.getByTestId(id('LinkedRevokeSheet'))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('LinkedRevokeConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeDone'))).toBeTruthy())

    fireEvent.press(tree.getByTestId(id('LinkedRevokeClose')))
    expect(tree.queryByTestId(id('LinkedRevokeSheet'))).toBeNull()
  })

  it('the refused example\'s "Try again" opens a sheet that shows the refused half, never done', async () => {
    const tree = show()
    const refused = tree.getAllByTestId(id('LinkedAgentRow'))[3]
    expect(within(refused).getByText('Example: Inbox sorter')).toBeTruthy()
    fireEvent.press(within(refused).getByTestId(id('LinkedAgentRowTryAgain')))
    fireEvent.press(tree.getByTestId(id('LinkedRevokeConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeTryAgain'))).toBeTruthy())
    const sheet = tree.getByTestId(id('LinkedRevokeSheet'))
    expect(within(sheet).getByTestId(id('LinkedHalfLineGrant'))).toBeTruthy()
    expect(within(sheet).queryByTestId(id('LinkedRevokeDone'))).toBeNull()
  })
})
