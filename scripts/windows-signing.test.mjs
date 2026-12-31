import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
const require = createRequire(import.meta.url)
const { signingPlan } = require('../build/win-sign.cjs')
const sha = 'a'.repeat(40)
const env = { CI: 'true', WIN_SIGNING_MODE: 'azure', GITHUB_REF: 'refs/heads/master',
  GITHUB_SHA: sha, RELEASE_QUALIFIED_SHA: sha }
const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')

test('Azure hook preserves a literal file argument and signs all Electron targets before metadata', () => {
  const file = String.raw`C:\wallet's build\Setup & app.exe`
  const args = signingPlan({ path: file }, env)
  assert.deepEqual(args.slice(0, 4), ['-NoLogo', '-NoProfile', '-NonInteractive', '-File'])
  assert.ok(args[4].endsWith('scripts/azure-sign-file.ps1'))
  assert.deepEqual(args.slice(5), ['-File', file])
  assert.ok(!args.includes('-Command'))
  const manifest = JSON.parse(read('package.json'))
  assert.equal(manifest.build.win.signtoolOptions.sign, 'build/win-sign.cjs')
  assert.deepEqual(manifest.build.win.target, [{ target: 'nsis', arch: ['x64'] }])
})

test('CI fails closed for absent mode, unsigned release or unqualified Azure source', () => {
  for (const change of [ { WIN_SIGNING_MODE: '' }, { WIN_SIGNING_MODE: 'unsigned' },
    { RELEASE_QUALIFIED_SHA: '' }, { RELEASE_QUALIFIED_SHA: 'b'.repeat(40) },
    { GITHUB_REF: 'refs/tags/v4.0.1' } ]) {
    assert.throws(() => signingPlan({ path: 'setup.exe' }, { ...env, ...change }))
  }
  assert.equal(signingPlan({ path: 'setup.exe' }, {
    ...env, WIN_SIGNING_MODE: 'unsigned', GITHUB_REF: 'refs/heads/test-build/qa',
  }), undefined)
})

test('signing uses pinned module and only the federated Azure CLI credential', () => {
  const ps = read('scripts/azure-sign-file.ps1')
  assert.match(ps, /Import-Module ArtifactSigning -RequiredVersion 0\.1\.8/)
  assert.match(ps, /ExcludeAzureCliCredential = \$false/)
  for (const credential of ['Environment', 'WorkloadIdentity', 'ManagedIdentity', 'SharedTokenCache',
    'VisualStudio', 'VisualStudioCode', 'AzurePowerShell', 'AzureDeveloperCli', 'InteractiveBrowser']) {
    assert.ok(ps.includes('Exclude' + credential + 'Credential = $true'))
  }
  assert.match(ps, /TimestampRfc3161 = 'http:\/\/timestamp\.acs\.microsoft\.com'/)
  assert.match(ps, /Invoke-ArtifactSigning @params/)
  assert.match(ps, /verify-azure-windows.ps1/)
})

test('release is manual after QA, Azure signing precedes updater verification, draft only', () => {
  const release = read('.github/workflows/release.yml')
  assert.match(release, /qualified_sha:/)
  assert.doesNotMatch(release, /push:|tags:/)
  assert.match(release, /id-token: write/)
  assert.match(release, /Azure\/login@a641126d1b8aa4d1fa005f4f92df94a3a4c4c906/)
  assert.ok(release.indexOf('Build and Azure-sign') < release.indexOf('verify auto-update metadata (Windows)'))
  assert.match(release, /--draft --target/)
  assert.doesNotMatch(release, /DigiCert|DIGICERT|smctl|WIN_SIGN_SHA1/)
  const qa = read('.github/workflows/test-build.yml')
  assert.match(qa, /WIN_SIGNING_MODE: unsigned/)
  assert.doesNotMatch(qa, /Azure\/login|DIGICERT|smctl|WIN_SIGN_SHA1/)
})

test('Windows verification includes trust, timestamp and independent publisher/profile validation', () => {
  const ps = read('scripts/verify-azure-windows.ps1')
  assert.match(ps, /Get-AuthenticodeSignature -LiteralPath \$File/)
  assert.match(ps, /TimeStamperCertificate/)
  assert.match(ps, /verify \/pa \/all \/tw \$File/)
  assert.match(ps, /verify-azure-signing-profile.mjs/)
  const diag = read('.github/workflows/azure-signing-check.yml')
  assert.match(diag, /get-access-token --scope https:\/\/codesigning\.azure\.net\/\.default --output none/)
  assert.doesNotMatch(diag, /Invoke-ArtifactSigning|sign-file/)
  assert.match(diag, /verify_azure:/)
  assert.equal((diag.match(/if: inputs.verify_azure/g) || []).length, 2)
  assert.ok(diag.indexOf('inspect-signing-oidc.mjs') < diag.indexOf('Azure/login'))
})


test('only the Windows job receives OIDC; its separate fresh inventory job can see drafts', () => {
  const workflow = read('.github/workflows/release.yml')
  const matrix = workflow.slice(workflow.indexOf('  publish-electron:'), workflow.indexOf('  check-windows-release:'))
  const inventory = workflow.slice(workflow.indexOf('  check-windows-release:'), workflow.indexOf('  publish-windows:'))
  const windows = workflow.slice(workflow.indexOf('  publish-windows:'), workflow.indexOf('  create-release:'))
  assert.doesNotMatch(matrix, /id-token:/)
  assert.doesNotMatch(matrix, /windows-2022/)
  assert.match(inventory, /needs: publish-electron/)
  assert.match(inventory, /contents: write/)
  assert.match(inventory, /node scripts\/check-release-source.mjs/)
  assert.doesNotMatch(inventory, /id-token:/)
  assert.match(windows, /needs: check-windows-release/)
  assert.match(windows, /contents: read/)
  assert.match(windows, /id-token: write/)
  assert.doesNotMatch(windows, /contents: write|node scripts\/check-release-source.mjs/)
  assert.match(workflow, /needs: \[publish-electron, publish-windows\]/)
})
