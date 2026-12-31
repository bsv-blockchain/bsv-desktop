const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { Arch, Platform } = require('electron-builder')
const yaml = require('js-yaml')
const { checkSource, checkCompiled, checkSigned } = require('./check.cjs')
const { options } = require('./sign.cjs')

test('the opt-in workflow only builds the shared QA tip on two macOS jobs', () => {
  const contents = readFileSync(join(__dirname, '../../.github/workflows/qa-mac-check.yml'), 'utf8')
  const workflow = yaml.load(contents)
  assert.deepEqual(workflow.on, { push: { branches: ['qa-mac-check/*'] } })
  assert.deepEqual(Object.keys(workflow.jobs), ['mac'])
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.deepEqual(workflow.jobs.mac.strategy.matrix.arch, ['arm64', 'x64'])
  assert.equal(workflow.jobs.mac['runs-on'], 'macos-latest')
  assert.match(contents, /git rev-parse refs\/remotes\/origin\/codex\/epic-desktop-wallets/)
  assert.match(contents, /npm ci --ignore-scripts/)
  assert.doesNotMatch(contents, /upload-artifact|DIGICERT|GH_TOKEN|--publish|windows-|VITE_/)
})
test('source and output inspections exclude private trial inputs', (t) => {
  checkSource('.', {})
  for (const key of [
    'VITE_COLOR_TTN',
    'VITE_EPIC_TTN',
    'VITE_EPIC_LOCAL',
    'EPIC_ISSUER_PAIR_FILE',
    'STUDIO',
    'WALLET_WORK',
    'BSV_DESKTOP_USER_DATA',
  ])
    assert.throws(() => checkSource('.', { [key]: '1' }))
  const root = mkdtempSync(join(tmpdir(), 'app-check-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  for (const dir of ['dist', 'dist-electron', 'electron', 'node_modules']) mkdirSync(join(root, dir))
  for (const path of [
    'dist/index.html',
    'dist-electron/main.js',
    'dist-electron/preload.js',
    'dist-electron/updater.cjs',
    'electron/updater.cjs',
  ])
    writeFileSync(join(root, path), '')
  const marker = join(root, 'dist-electron/ttnPackage.js')
  writeFileSync(marker, 'export const ttnStudioOrigin = null;')
  checkCompiled(root)
  writeFileSync(marker, 'export const ttnStudioOrigin = "https://trial.invalid";')
  assert.throws(() => checkCompiled(root))
  writeFileSync(marker, 'export const ttnStudioOrigin = null;')
  for (const name of ['ttnPost', 'ttnCheckDeposit']) {
    writeFileSync(join(root, 'dist-electron/preload.js'), 'exposeInMainWorld("' + name + '")')
    assert.throws(() => checkCompiled(root))
  }
  writeFileSync(join(root, 'dist-electron/preload.js'), '')
  writeFileSync(join(root, 'dist-electron/qa.js'), '')
  assert.throws(() => checkCompiled(root))
})
for (const cpu of ['x64', 'arm64'])
  test(cpu + ' only verifies the inspected app, with no distributable targets', async () => {
    const team = 'A'.repeat(10)
    const calls = []
    const mock = () => calls.push('checked')
    const { request, requireVerified } = options(cpu, team, mock, mock)
    assert.deepEqual(request.targets, new Map([[Platform.MAC, new Map([[Arch[cpu], ['dir']]])]]))
    assert.equal(request.publish, 'never')
    assert.equal(request.config.forceCodeSigning, true)
    assert.equal(request.config.mac.notarize, true)
    const context = { arch: Arch[cpu], appOutDir: 'out', electronPlatformName: 'darwin' }
    await assert.rejects(request.config.afterSign(context))
    await assert.rejects(request.config.afterPack({ ...context, arch: Arch.ia32 }))
    await request.config.afterPack(context)
    assert.throws(requireVerified)
    await request.config.afterSign(context)
    requireVerified()
    assert.equal(calls.length, 2)
  })
test('missing ticket, invalid authority, wrong team, missing hardened runtime and Gatekeeper rejection all fail', () => {
  const team = 'A'.repeat(10)
  const valid =
    'Authority=Developer ID Application: Example\nTeamIdentifier=' + team + '\nflags=0x10000(runtime)\n'
  const check = (stderr, run = () => {}) =>
    checkSigned('Example.app', team, run, () => ({ status: 0, stderr }))
  check(valid)
  for (const info of [
    valid.replace('Developer ID Application', 'Apple Development'),
    valid.replace(team, 'other'),
    valid.replace('(runtime)', ''),
  ])
    assert.throws(() => check(info))
  for (const binary of ['codesign', 'xcrun', 'spctl'])
    assert.throws(() =>
      check(valid, (cmd) => {
        if (cmd.endsWith(binary)) throw Error('rejected')
      })
    )
})
