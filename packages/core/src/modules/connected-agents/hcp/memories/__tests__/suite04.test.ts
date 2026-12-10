/**
 * The vendored `hcp/entries/create/0.2` and `hcp/management-client/{get,set,removal-notice}/0.1` schemas (suite
 * 6c015127, `fixtures/hcp-suite-v4-6c015127`) resolve, carry the type URIs a Management Client will send, and refuse
 * each of the suite's own invalid examples. Nothing sends these yet: this only proves the pin is intact.
 */
import Ajv, { type ValidateFunction } from 'ajv/dist/2020'
import { readFileSync, readdirSync } from 'fs'
import { join } from 'path'

const HERE = join(__dirname, 'fixtures', 'hcp-suite-v4-6c015127')

const TASKS = [
  'hcp/entries/create/0.2',
  'hcp/management-client/get/0.1',
  'hcp/management-client/set/0.1',
  'hcp/management-client/removal-notice/0.1',
].map((path) => [`https://trusttasks.org/spec/${path}`, `specs/${path}`] as const)

const read = (file: string) => JSON.parse(readFileSync(join(HERE, file), 'utf8')) as Record<string, unknown>

type Example = { note: string; variant?: string; payload: unknown }

function build() {
  const ajv = new Ajv({ strict: false, allErrors: true, logger: false })
  // Keyring has no `ajv-formats`: the two formats these schemas use are checked by hand, so the examples that are
  // invalid only by format (an instant that is not one) are refused as the suite intends.
  ajv.addFormat('date-time', /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/)
  ajv.addFormat('uri', /^[a-zA-Z][a-zA-Z0-9+.-]*:\S*$/)
  for (const file of readdirSync(join(HERE, 'specs/hcp/_shared/0.1')))
    ajv.addSchema(read(`specs/hcp/_shared/0.1/${file}`))
  // These two have an `$id` without a file name, but are referenced by file path: add each under the URL of its file.
  for (const file of [
    'specs/_framework/0.2/framework.schema.json',
    'specs/hcp/_shared/0.2/management-client-key.schema.json',
  ]) {
    const schema = { ...read(file) }
    delete schema.$id
    ajv.addSchema(schema, `https://trusttasks.org/${file.replace(/^specs\//, 'spec/')}`)
  }
  const out: Record<string, { request: ValidateFunction; response: ValidateFunction; invalid: Example[] }> = {}
  for (const [type, dir] of TASKS) {
    const schema = { ...read(`${dir}/payload.schema.json`) }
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

describe('the vendored hcp suite at 6c015127: entries/create 0.2 and the management-client tasks', () => {
  const S = build()

  it('has its pin recorded', () => {
    expect(readFileSync(join(HERE, 'SUITE_COMMIT.sha'), 'utf8')).toBe('6c015127837fad6158b7be526c275b0e1d9abbef\n')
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

  it('takes the minimal management-client requests', () => {
    const did = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
    expect(S['https://trusttasks.org/spec/hcp/management-client/get/0.1'].request({})).toBe(true)
    const set = S['https://trusttasks.org/spec/hcp/management-client/set/0.1'].request
    expect(set({ did })).toBe(true)
    expect(set({})).toBe(false)
    const notice = S['https://trusttasks.org/spec/hcp/management-client/removal-notice/0.1'].request
    expect(notice({})).toBe(false)
  })
})
