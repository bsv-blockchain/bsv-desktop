import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { checkAzureSigningLeaf, checkSigningConfig } from './verify-azure-signing-profile.mjs'

const temp = mkdtempSync(join(tmpdir(), 'desktop-signing-fixture-'))
after(() => rmSync(temp, { recursive: true, force: true }))
// Exact CN and O on the active Azure Public Trust profile.
const publisher = 'Peer to Peer Privacy Systems Research LLC'
const profile = '1.3.6.1.4.1.311.97.9.72.18'
const publicTrust = '1.3.6.1.4.1.311.97.1.0'
const codeSigning = '1.3.6.1.5.5.7.3.3'
const scope = [profile, publicTrust, codeSigning]

function leaf({ cn = publisher, organization = publisher, eku = scope, ca = false } = {}) {
  const pem = execFileSync('openssl', [
    'req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
    '-nodes', '-days', '3', '-keyout', join(temp, 'disposable.key'),
    '-subj', '/CN=' + cn + '/O=' + organization,
    '-addext', 'basicConstraints=critical,CA:' + (ca ? 'TRUE' : 'FALSE'),
    '-addext', 'extendedKeyUsage=' + eku.join(',')
  ], { stdio: ['ignore', 'pipe', 'ignore'] })
  return new X509Certificate(pem)
}

test('two distinct rotating leaves retain the same approved publisher and EKU', () => {
  const first = leaf()
  const second = leaf()
  assert.notEqual(first.fingerprint256, second.fingerprint256)
  for (const cert of [first, second]) checkAzureSigningLeaf(cert, profile)
})

test('reject a different legal identity, common name, or certification authority', () => {
  for (const attributes of [{ cn: 'Another Wallet' }, { organization: 'Another LLC' }, { ca: true }]) {
    assert.throws(() => checkAzureSigningLeaf(leaf(attributes), profile), /publisher/)
  }
})

test('reject the previous publisher spelling even with the approved EKU', () => {
  const old = 'Peer to Peer Privacy Systems Research, LLC'
  for (const attributes of [{ cn: old }, { organization: old }, { cn: old, organization: old }]) {
    assert.throws(() => checkAzureSigningLeaf(leaf(attributes), profile), /publisher/)
  }
})

test('require code signing, Microsoft Public Trust and the unique approved profile; reject test lifetime EKU', () => {
  for (const missing of scope) {
    assert.throws(() => checkAzureSigningLeaf(leaf({ eku: scope.filter(value => value !== missing) }), profile), /Public Trust/)
  }
  assert.throws(() => checkAzureSigningLeaf(leaf(), profile + '.1'), /Public Trust/)
  assert.throws(() => checkAzureSigningLeaf(leaf({ eku: [...scope, '1.3.6.1.4.1.311.10.3.13'] }), profile), /Public Trust/)
})

test('configuration rejects unbound identities, lookalike endpoints and broad profile EKUs before login', () => {
  const uuid = '12345678-1111-2222-3333-444444444444'
  const config = { AZURE_CLIENT_ID: uuid, AZURE_TENANT_ID: uuid, AZURE_SUBSCRIPTION_ID: uuid,
    AZURE_ARTIFACT_SIGNING_ACCOUNT: 'desktop', AZURE_ARTIFACT_SIGNING_PROFILE: 'desktop-public',
    AZURE_ARTIFACT_SIGNING_PROFILE_EKU: profile, AZURE_ARTIFACT_SIGNING_ENDPOINT: 'https://eus.codesigning.azure.net/' }
  checkSigningConfig(config)
  for (const name of Object.keys(config)) assert.throws(() => checkSigningConfig({ ...config, [name]: '' }))
  for (const endpoint of ['http://eus.codesigning.azure.net', 'https://eus.codesigning.azure.net.example', 'https://evil@eus.codesigning.azure.net']) {
    assert.throws(() => checkSigningConfig({ ...config, AZURE_ARTIFACT_SIGNING_ENDPOINT: endpoint }), /endpoint/)
  }
  for (const oid of [publicTrust, codeSigning, '1.3.6.1.4.1.311.97.', profile + '.01']) {
    assert.throws(() => checkSigningConfig({ ...config, AZURE_ARTIFACT_SIGNING_PROFILE_EKU: oid }), /EKU/)
  }
})
