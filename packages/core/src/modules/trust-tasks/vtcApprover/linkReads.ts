/**
 * The holds' read of this phone's stored links, from the wallet itself (holds `refreshHolds`). Called before a request
 * is checked; nothing calls it yet.
 *
 * @module trust-tasks/vtcApprover/linkReads
 */
import type { Agent } from '@credo-ts/core'

import { GenericRecordsVtaLinkStore } from '../module/VtaLinkStore'

import { refreshHolds, type EndsKeys } from './holds'

/**
 * Read the stored links and settle the holds. False when they could not be read. The store's own list, never a summary
 * of it that answers an empty list when the read fails.
 */
export const readHolds = (agent: Agent, keys: EndsKeys): Promise<boolean> =>
  refreshHolds(() => new GenericRecordsVtaLinkStore(agent).list(), keys)
