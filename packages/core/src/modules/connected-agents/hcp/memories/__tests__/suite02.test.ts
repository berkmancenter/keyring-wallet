/**
 * The vendored `hcp/export/0.1` and `hcp/entries/{get,revise,withdraw}/0.2` schemas (suite d1b09942a) resolve, carry
 * the type URIs a Management Client will send, and refuse each of the suite's own invalid examples. Nothing sends
 * these yet: this only proves the pin is intact for the memories list and its edit and delete (C10, T16).
 */
import Ajv, { type ValidateFunction } from 'ajv/dist/2020'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

import { HCP_SUITE_DIR } from '../../__tests__/fixtures/hcpSchemas'

const HERE = join(__dirname, 'fixtures', 'hcp-suite-d1b09942a')
const ANSWERS_ON = join(__dirname, '../../answersOn/__tests__/fixtures/hcp-suite-d1b09942a')
const WHAT_IT_SAW = join(__dirname, '../../whatItSaw/__tests__/fixtures/hcp-suite-d1b09942a')

const TASKS = {
  'https://trusttasks.org/spec/hcp/export/0.1': 'specs/hcp/export/0.1',
  'https://trusttasks.org/spec/hcp/entries/get/0.2': 'specs/hcp/entries/get/0.2',
  'https://trusttasks.org/spec/hcp/entries/revise/0.2': 'specs/hcp/entries/revise/0.2',
  'https://trusttasks.org/spec/hcp/entries/withdraw/0.2': 'specs/hcp/entries/withdraw/0.2',
}

const read = (dir: string, file: string) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>

type Example = { note: string; variant?: string; payload: unknown }

function build() {
  const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false })
  for (const file of readdirSync(join(HCP_SUITE_DIR, 'specs/hcp/_shared/0.1')))
    ajv.addSchema(read(HCP_SUITE_DIR, `specs/hcp/_shared/0.1/${file}`))
  ajv.addSchema(read(ANSWERS_ON, 'specs/hcp/_shared/0.1/directive.schema.json'))
  ajv.addSchema(read(WHAT_IT_SAW, 'specs/hcp/_shared/0.1/audit-event.schema.json'))
  const out: Record<string, { request: ValidateFunction; response: ValidateFunction; invalid: Example[] }> = {}
  for (const [type, dir] of Object.entries(TASKS)) {
    const schema = { ...read(HERE, `${dir}/payload.schema.json`) }
    expect(schema.$id).toBe(type)
    const url = `${type}/payload.schema.json`
    delete schema.$id
    ajv.addSchema(schema, url)
    out[type] = {
      request: ajv.getSchema(url) as ValidateFunction,
      response: ajv.compile({ $ref: `${url}#/$defs/Response` }),
      invalid: JSON.parse(readFileSync(join(HERE, dir, 'payload.invalid-examples.json'), 'utf8')) as Example[],
    }
  }
  return out
}

describe('the vendored hcp suite, export and the 0.2 entries tasks', () => {
  const S = build()

  it('has its pin recorded, the same in every fixture folder', () => {
    for (const dir of [HERE, HCP_SUITE_DIR, ANSWERS_ON])
      expect(readFileSync(join(dir, 'SUITE_COMMIT.sha'), 'utf8')).toBe('d1b09942a68b2ee6bc42fb7491114c6eaf23dc23\n')
  })

  it('holds the four tasks, each with its own invalid examples', () => {
    expect(Object.keys(S)).toHaveLength(4)
    for (const { invalid } of Object.values(S)) expect(invalid.length).toBeGreaterThan(0)
  })

  it("refuses every invalid example in the suite's own files", () => {
    for (const [type, { request, response, invalid }] of Object.entries(S))
      for (const example of invalid) {
        const validate = example.variant === 'response' ? response : request
        if (validate(example.payload)) throw new Error(`${type} accepted: ${example.note}`)
      }
  })

  it('takes a tokenless request: export with no members, the 0.2 tasks addressed by entryId', () => {
    expect(S['https://trusttasks.org/spec/hcp/export/0.1'].request({})).toBe(true)
    const get = S['https://trusttasks.org/spec/hcp/entries/get/0.2'].request
    const entryId = 'urn:uuid:11111111-1111-4111-8111-111111111111'
    expect(get({ entryId, purpose: 'urn:example:purpose:manage' })).toBe(true)
    expect(get({ entryId, purpose: 'urn:example:purpose:manage', accessToken: 'x' })).toBe(true)
    expect(get({ entryId })).toBe(false)
  })
})
