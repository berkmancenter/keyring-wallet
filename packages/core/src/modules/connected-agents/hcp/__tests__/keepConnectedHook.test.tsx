/**
 * `useHcpKeepConnected` (T9, T10): no button while the VTA's answer is pending, failed or absent; offered only once the
 * act is listed and the record is eligible; `keep` reaches the port with the owner check.
 */
import { renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { HcpPortsProvider, useHcpKeepConnected, type HcpPorts } from '../hooks'
import type { HcpKeepConnectedService } from '../keepConnected'
import type { HcpConnection } from '../types'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const record: HcpConnection = {
  id: 'did:key:z6MkClient',
  name: 'Notes',
  grantId: 'urn:uuid:3f1c0e8a-5b2d-4c7e-9a1f-6d8e2b4c0a91',
  threadId: 'thread-1',
  approvedAt: '2026-12-01T11:00:00Z',
  expiresAt: '2026-12-01T15:00:00Z',
  persistence: 'temporary',
}

function render(keepConnected?: HcpKeepConnectedService) {
  const ports = { keepConnected, clock: () => new Date(NOW) } as unknown as HcpPorts
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <HcpPortsProvider ports={ports}>{children}</HcpPortsProvider>
  )
  return renderHook(() => useHcpKeepConnected(), { wrapper })
}

const service = (supported: () => Promise<boolean>): HcpKeepConnectedService => ({
  supported: jest.fn(supported),
  keepConnected: jest.fn(async () => ({ ok: true as const })),
  settle: jest.fn(async () => 0),
})

describe('useHcpKeepConnected', () => {
  it('without the port: never supported, never offered, keep is notOffered', async () => {
    const { result } = render()
    expect(result.current.supported).toBe(false)
    expect(result.current.offered(record)).toBe(false)
    await expect(result.current.keep(record.id, async () => true)).resolves.toEqual({ ok: false, code: 'notOffered' })
  })

  it('pending, then absent: no button at any point', async () => {
    let answer: (v: boolean) => void = () => undefined
    const s = service(() => new Promise((r) => (answer = r)))
    const { result } = render(s)
    expect(result.current.offered(record)).toBe(false)
    answer(false)
    await waitFor(() => expect(s.supported).toHaveBeenCalled())
    expect(result.current.offered(record)).toBe(false)
  })

  it('a failed ask: no button', async () => {
    const s = service(() => Promise.reject(new Error('timeout')))
    const { result } = render(s)
    await waitFor(() => expect(s.supported).toHaveBeenCalled())
    expect(result.current.supported).toBe(false)
  })

  it('listed: offered for an eligible record only, and keep passes the owner check to the port', async () => {
    const s = service(async () => true)
    const { result } = render(s)
    await waitFor(() => expect(result.current.supported).toBe(true))
    expect(result.current.offered(record)).toBe(true)
    expect(result.current.offered({ ...record, persistence: 'persistent' })).toBe(false)
    expect(result.current.offered({ ...record, revokedAt: '2026-12-01T11:30:00Z' })).toBe(false)
    const confirm = async () => true
    await expect(result.current.keep(record.id, confirm)).resolves.toEqual({ ok: true })
    expect(s.keepConnected).toHaveBeenCalledWith(record.id, confirm)
  })
})
