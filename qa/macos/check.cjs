const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const { existsSync, lstatSync, readdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

const id = 'com.bsvblockchain.bsvdesktop'
const product = 'BSV Browser'
const sqlite = 'node_modules/better-sqlite3/build/Release/better_sqlite3.node'
const disabled = 'export const ttnStudioOrigin = null;'
const trial =
  /ttn:post|ttnPost|ttn:deposit|ttnCheckDeposit|ttn-profile-ready|\.ttnqa\b|BSV Desktop TTN|invoice\.ttn\.invalid|epic-ttn-1color-v1|EPIC · TTN|127\.0\.0\.1:3328[12]/
const privatePath =
  /(^|\/)(?:\.env(?:\..*)?|.*\.(?:p12|pfx|pem|sqlite|db)|boot-config\.json|vault\.dat|ttn-profile-ready|qa\/ttn|dist-electron\/(?:qa|transport)\.js)($|\/)/i
const read = (file) => readFileSync(file, 'utf8')

function checkSource(root, env) {
  assert(
    !Object.keys(env).some((key) =>
      /^(?:VITE_|TTN(?:_|$)|EPIC_|COLOR_TTN|WALLET_WORK$|STUDIO$|BSV_DESKTOP_|BSV_WALLET_COPY_|ELECTRON_DIST$)/i.test(
        key
      )
    ),
    'Remove trial and local overrides before checking a signed build'
  )
  assert(!readdirSync(root).some((name) => privatePath.test(name)), 'Unexpected local data')
  const pkg = JSON.parse(read(join(root, 'package.json')))
  assert.equal(pkg.main, 'dist-electron/main.js')
  assert.equal(pkg.build.productName, product)
  assert.equal(pkg.build.appId, id)
  const marker = read(join(root, 'electron/ttnPackage.ts'))
    .replace(/^\/\/.*$/gm, '')
    .trim()
  assert(
    marker === 'export const ttnStudioOrigin: string | null = null;',
    'Expected a disabled trial origin'
  )
  for (const path of ['electron/qa.ts', 'electron/transport.ts', 'profile', 'epic-local'])
    assert(!existsSync(join(root, path)), 'Trial projection in ordinary source')
  assert(!trial.test(read(join(root, 'electron/preload.ts'))), 'Trial preload')
}

function checkOutputs(names, text) {
  assert(!names.some((name) => privatePath.test(name)), 'Unexpected trial or private file')
  const marker = text('dist-electron/ttnPackage.js')
    .replace(/^\/\/.*$/gm, '')
    .trim()
  assert(marker === disabled, 'The trial origin must be disabled')
  for (const name of names) {
    if (/^dist(?:-electron)?\/.*\.(?:[cm]?js|html|json)$/.test(name))
      assert(!trial.test(text(name)), 'Trial code in compiled app')
  }
  for (const name of [
    'dist/index.html',
    'dist-electron/main.js',
    'dist-electron/preload.js',
    'dist-electron/updater.cjs',
  ])
    assert(names.includes(name), 'Missing ordinary application entry point')
}

function checkCompiled(root) {
  assert(lstatSync(join(root, 'node_modules')).isDirectory(), 'Use a complete locked install')
  const names = ['dist', 'dist-electron'].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true }).map((f) => dir + '/' + f)
  )
  checkOutputs(names, (name) => read(join(root, name)))
  assert(
    readFileSync(join(root, 'dist-electron/updater.cjs')).equals(
      readFileSync(join(root, 'electron/updater.cjs'))
    )
  )
}

function checkArchive(path, pkg, lock) {
  const asar = require('@electron/asar')
  const names = asar.listPackage(path).map((file) => file.replace(/^\//, ''))
  const text = (name) => asar.extractFile(path, name).toString()
  checkOutputs(names, text)
  const metadata = JSON.parse(text('package.json'))
  for (const key of ['main', 'name', 'version']) assert.equal(metadata[key], pkg[key])
  // A linked dependency tree can leave a seemingly valid but incomplete ASAR.
  for (const dep of Object.keys(pkg.dependencies)) {
    const dir = 'node_modules/' + dep
    assert.equal(JSON.parse(text(dir + '/package.json')).version, lock.packages[dir].version, dep)
  }
  assert(asar.statFile(path, sqlite).unpacked, 'Native SQLite must be unpacked')
}

function checkBundle(path, arch, run = execFileSync) {
  const contents = join(path, 'Contents')
  const resources = join(contents, 'Resources')
  const cpu = { arm64: 'arm64', x64: 'x86_64' }[arch]
  assert(cpu, 'Unexpected CPU')
  const bundleId = run('/usr/bin/plutil', [
    '-extract',
    'CFBundleIdentifier',
    'raw',
    '-o',
    '-',
    join(contents, 'Info.plist'),
  ])
  assert.equal(bundleId.toString().trim(), id)
  assert(
    !readdirSync(resources, { recursive: true }).some((name) => privatePath.test(name)),
    'Unexpected app resource'
  )
  const file = join(resources, 'app.asar')
  checkArchive(file, require('../../package.json'), require('../../package-lock.json'))
  for (const executable of [join(contents, 'MacOS', product), join(file + '.unpacked', sqlite)])
    run('/usr/bin/lipo', [executable, '-verify_arch', cpu])
  for (const platform of ['arm64', 'x86_64'])
    run('/usr/bin/lipo', [join(resources, 'bin/bsv-copy-helper'), '-verify_arch', platform])
  run(process.execPath, [join(__dirname, '../ttn/check-archive.mjs'), file])
}

function checkSigned(path, team, run = execFileSync, inspect = spawnSync) {
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path])
  const signer = inspect('/usr/bin/codesign', ['-d', '--verbose=4', path], { encoding: 'utf8' })
  assert.equal(signer.status, 0)
  const info = signer.stderr
  assert(
    info.includes('Authority=Developer ID Application:') &&
      info.includes('TeamIdentifier=' + team + '\n') &&
      info.includes('(runtime)'),
    'Expected a hardened Developer ID signature for this team'
  )
  run('/usr/bin/xcrun', ['stapler', 'validate', path])
  run('/usr/sbin/spctl', ['--assess', '--type', 'execute', path])
}

module.exports = { checkSource, checkCompiled, checkArchive, checkBundle, checkSigned, product }
if (require.main === module) {
  const mode = process.argv[2]
  assert(['source', 'compiled'].includes(mode))
  checkSource('.', process.env)
  if (mode === 'compiled') checkCompiled('.')
}
