import { strict as assert } from 'node:assert'
import test from 'node:test'
import { checkReleaseSource } from './check-release-source.mjs'

const sha = 'a'.repeat(40)
const other = 'b'.repeat(40)
const main = 'refs/heads/master'
const ref = 'refs/tags/v4.0.1'

function check({ qualified, checkout = sha, branch = main, master = sha, tag, peeled, inventory = '["v4.0.0"]\n[]\n' } = {}) {
  return checkReleaseSource('4.0.1', {
    GITHUB_REPOSITORY: 'org/repo', GITHUB_REF: branch, GITHUB_SHA: sha, RELEASE_QUALIFIED_SHA: qualified,
  }, (cmd, args) => {
    if (cmd === 'gh') {
      assert.deepEqual(args, ['api', '--paginate', 'repos/org/repo/releases?per_page=100', '--jq', 'map(.tag_name) | @json'])
      if (inventory instanceof Error) throw inventory
      return inventory
    }
    assert.equal(cmd, 'git')
    if (args[0] === 'rev-parse') return checkout
    assert.deepEqual(args, ['ls-remote', 'origin', main, ref, ref + '^{}'])
    return [[master, main], [tag, ref], [peeled, ref + '^{}']]
      .filter(([oid]) => oid).map(row => row.join('\t')).join('\n')
  })
}

test('current master accepts a new version and retains lightweight and annotated tag checks', () => {
  assert.equal(check(), 'v4.0.1')
  assert.equal(check({ tag: sha }), 'v4.0.1')
  assert.equal(check({ tag: other, peeled: sha }), 'v4.0.1')
})

test('never replace a draft or release, even on a later page', () => {
  assert.throws(() => check({ inventory: '["v4.0.10"]\n["v4.0.1"]\n' }), /Existing draft/)
  assert.equal(check({ inventory: '["v4.0.10"]' }), 'v4.0.1')
})

test('reject a stale checkout, moved master, non-master dispatch or conflicting tag', () => {
  assert.throws(() => check({ checkout: other }), /Checkout/)
  assert.throws(() => check({ master: other }), /master/)
  assert.throws(() => check({ branch: 'refs/heads/test-build/qa' }), /must use master/)
  assert.throws(() => check({ branch: 'refs/tags/v4.0.0' }), /must use master/)
  assert.throws(() => check({ branch: ref }), /must use master/)
  assert.throws(() => check({ tag: other }), /conflicting/)
  assert.throws(() => check({ tag: sha, peeled: other }), /conflicting/)
  assert.throws(() => check({ branch: ref, tag: sha, qualified: sha }), /must use master/)
})

test('never treat failed or incomplete inventory reads as an available version', () => {
  for (const inventory of ['', 'null', '[]\n[null]', '[""]', '{}', new Error('API unavailable')]) {
    assert.throws(() => check({ inventory }))
  }
})


test('explicit QA source is exact and never a boolean or shortened hash', () => {
  assert.equal(check({ qualified: sha }), 'v4.0.1')
  for (const qualified of ['', other, 'approved', sha.slice(0, 8), sha.toUpperCase()]) {
    assert.throws(() => check({ qualified }), /Qualified source/)
  }
})
