const assert = require('node:assert/strict')
const { join } = require('node:path')
const { appendFileSync } = require('node:fs')
const { build, Arch, Platform } = require('electron-builder')
const { checkSource, checkCompiled, checkBundle, checkSigned, product } = require('./check.cjs')

function options(cpu, team, inspect = checkBundle, verify = checkSigned) {
  assert(['x64', 'arm64'].includes(cpu))
  const arch = Arch[cpu]
  const bundle = (context) => {
    assert.equal(context.electronPlatformName, 'darwin')
    assert.equal(context.arch, arch)
    return join(context.appOutDir, product + '.app')
  }
  let packed, verified
  return {
    request: {
      publish: 'never',
      targets: Platform.MAC.createTarget('dir', arch),
      config: {
        // Native modules were rebuilt for this architecture before the signing step.
        npmRebuild: false,
        forceCodeSigning: true,
        mac: { type: 'distribution', notarize: true },
        async afterPack(context) {
          const path = bundle(context)
          inspect(path, cpu)
          packed = path
        },
        async afterSign(context) {
          const path = bundle(context)
          assert.equal(path, packed)
          verify(path, team)
          verified = path
        },
      },
    },
    requireVerified() {
      assert(verified, 'No verified signed bundle')
    },
  }
}

async function main(env) {
  assert(
    process.platform === 'darwin' && env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'push'
  )
  assert(
    /^[a-f0-9]{40}$/.test(env.GITHUB_SHA) &&
      env.GITHUB_REF === 'refs/heads/qa-mac-check/' + env.GITHUB_SHA
  )
  for (const name of [
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    'APPLE_ID',
    'APPLE_APP_SPECIFIC_PASSWORD',
    'APPLE_TEAM_ID',
  ])
    assert(env[name], 'Missing ' + name)
  assert(
    /^[A-Za-z0-9+/=\s]+$/.test(env.CSC_LINK) && env.CSC_LINK.length > 2048,
    'Expected embedded certificate'
  )
  assert(/^[A-Z0-9]{10}$/.test(env.APPLE_TEAM_ID), 'Expected team ID')
  checkSource('.', env)
  checkCompiled('.')
  const { request, requireVerified } = options(env.ARCH, env.APPLE_TEAM_ID)
  // The locked builder imports CSC_LINK in a temporary keychain and sends
  // only this ordinary signed app to Apple for notarization and stapling.
  await build(request)
  requireVerified()
  appendFileSync(
    env.GITHUB_STEP_SUMMARY,
    'Verified macOS ' +
      env.ARCH +
      ' at ' +
      env.GITHUB_SHA +
      ' · Developer ID, hardened runtime, notarization ticket and Gatekeeper passed. No artifacts retained.\n'
  )
}
module.exports = { options }
if (require.main === module)
  main(process.env).catch(() => {
    console.error('macOS signing or validation failed. Do not distribute this build.')
    process.exitCode = 1
  })
