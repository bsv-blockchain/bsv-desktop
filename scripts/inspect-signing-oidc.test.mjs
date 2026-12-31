import assert from 'node:assert/strict'
import test from 'node:test'
import { signingClaims, inspectSigningIdentity } from './inspect-signing-oidc.mjs'

const workflow = 'bsv-blockchain/bsv-desktop/.github/workflows/azure-signing-check.yml@refs/heads/master'
const env = { GITHUB_REPOSITORY: 'bsv-blockchain/bsv-desktop', GITHUB_REPOSITORY_ID: '1069524834',
  GITHUB_REF: 'refs/heads/master', GITHUB_WORKFLOW_REF: workflow, GITHUB_ACTOR_ID: '123',
  ACTIONS_ID_TOKEN_REQUEST_URL: 'https://runner.example/id?api-version=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'private-runner-token' }
const claims = { iss: 'https://token.actions.githubusercontent.com', aud: 'api://AzureADTokenExchange',
  repository: env.GITHUB_REPOSITORY, repository_id: env.GITHUB_REPOSITORY_ID,
  ref: env.GITHUB_REF, workflow_ref: workflow, actor_id: env.GITHUB_ACTOR_ID,
  event_name: 'workflow_dispatch', sub: 'repo:bsv-blockchain/bsv-desktop:ref:refs/heads/master',
  private_extra: 'DO_NOT_RETURN' }
const token = value => 'header.' + Buffer.from(JSON.stringify(value)).toString('base64url') + '.signature'

test('allowlisted identity receipt never returns the JWT or additional claims', () => {
  const receipt = signingClaims(token(claims), env)
  assert.deepEqual(Object.keys(receipt), ['sub', 'aud', 'repository_id', 'ref', 'workflow_ref'])
  assert.equal(receipt.sub, claims.sub)
  assert.ok(!JSON.stringify(receipt).includes('DO_NOT_RETURN'))
  assert.ok(!JSON.stringify(receipt).includes('signature'))
})

test('wrong audience, repository ID, actor, branch or workflow cannot establish federation', () => {
  for (const [name, value] of Object.entries({ iss: 'https://example.com', aud: 'other', repository: 'other/repo',
    repository_id: '1', actor_id: '999', ref: 'refs/heads/test-build/qa', workflow_ref: workflow.replace('master', 'other'),
    event_name: 'push', sub: 'invalid\nsubject' })) {
    assert.throws(() => signingClaims(token({ ...claims, [name]: value }), env), /unexpected/)
  }
  for (const change of [{ GITHUB_REF: 'refs/heads/other' }, { GITHUB_REPOSITORY_ID: '1' },
    { GITHUB_WORKFLOW_REF: 'other' }, { GITHUB_ACTOR_ID: '' }]) {
    assert.throws(() => signingClaims(token(claims), { ...env, ...change }), /unexpected/)
  }
  for (const value of ['', 'bad', 'a.b.c', 'a.'.repeat(20000)]) {
    assert.throws(() => signingClaims(value, env), /invalid/)
  }
})

test('credential-free discovery requests the Azure audience directly from runner API', async () => {
  const result = await inspectSigningIdentity(env, async (url, options) => {
    assert.equal(url.searchParams.get('audience'), 'api://AzureADTokenExchange')
    assert.equal(options.headers.Authorization, 'Bearer private-runner-token')
    assert.equal(options.redirect, 'error')
    return { ok: true, json: async () => ({ value: token(claims) }) }
  })
  assert.equal(result.repository_id, '1069524834')
  for (const request of [async () => ({ ok: false }), async () => ({ ok: true, json: async () => { throw Error('private body') } }),
    async () => ({ ok: true, json: async () => ({ value: 'bad' }) })]) {
    await assert.rejects(inspectSigningIdentity(env, request))
  }
})
