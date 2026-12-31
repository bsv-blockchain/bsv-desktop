import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
const appImage = `BSV-Browser-${version}-x86_64.AppImage`
const deb = `bsv-desktop-electron_${version}_amd64.deb`
const rpm = `bsv-desktop-electron-${version}.x86_64.rpm`
const win = `BSV-Browser-Setup-${version}.exe`
const mac = [
  `BSV-Browser-${version}-x64-mac.zip`, `BSV-Browser-${version}-arm64-mac.zip`,
  `BSV-Browser-${version}-arm64-mac.dmg`, `BSV-Browser-${version}-x64-mac.dmg`,
]

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'desktop-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = name => join(dir, name)
  const put = (name, content) => writeFileSync(file(name), content)
  const change = (name, fn) => put(name, fn(readFileSync(file(name), 'utf8')))
  function channel(name, files) {
    const hash = url => createHash('sha512').update(url).digest('base64')
    const lines = [`version: ${version}`, 'files:']
    for (const url of files) {
      put(url, url)
      lines.push(`  - url: ${url}`, `    sha512: ${hash(url)}`, `    size: ${url.length}`)
    }
    lines.push(`path: ${files[0]}`, `sha512: ${hash(files[0])}`, "releaseDate: '2026-12-01T00:00:00.000Z'")
    put(name, lines.join('\n') + '\n')
  }
  channel('latest-mac.yml', mac)
  channel('latest-linux.yml', [deb, rpm, appImage])
  channel('latest.yml', [win])
  put('SHA256SUMS', [appImage, deb, rpm].map(name =>
    createHash('sha256').update(name).digest('hex') + '  ' + name + '\n').join(''))
  put('SHA256SUMS.asc', 'signature')
  put(appImage + '.asc', 'signature')
  function run(error, script = 'verify-release-assets.mjs') {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, script), dir], { encoding: 'utf8' })
    assert.equal(result.status, error ? 1 : 0, result.stderr)
    if (error) assert.match(result.stderr, error)
    return result.stdout
  }
  return { file, put, change, run }
}

test('assembled desktop release passes the inventory and updater checks', t => {
  const { run } = fixture(t)
  assert.match(run(), /Verified 14 release assets/)
  assert.match(run(null, 'verify-update-metadata.mjs'), /8 artifact\(s\) match/)
})

test('reject missing, empty, unexpected and nonregular assets', t => {
  const { file, put, run } = fixture(t)
  rmSync(file(mac[1]))
  run(/missing .*arm64-mac.zip/)
  symlinkSync(file(mac[0]), file(mac[1]))
  run(/regular file/)
  rmSync(file(mac[1]))
  put(mac[1], mac[1])
  put('builder-debug.yml', 'debug')
  run(/unexpected .*builder-debug/)
  rmSync(file('builder-debug.yml'))
  put('SHA256SUMS.asc', '')
  run(/nonempty/)
})

for (const [reason, channel, mutate, error] of [
  ['wrong version', 'latest.yml', text => text.replace(version, '0.0.0'), /expected version/],
  ['duplicate version', 'latest.yml', text => text + 'version: 1.0.0\n', /one version/],
  ['missing architecture', 'latest-mac.yml', text => text.replace(/  - url: .*arm64-mac.zip\n(    .*\n)+/, ''), /missing .*arm64-mac.zip/],
  ['duplicate URL', 'latest-linux.yml', text => text.replace(rpm, deb), /duplicate/],
  ['wrong channel', 'latest.yml', text => text.replace(win, appImage), /URLs/],
  ['external URL', 'latest.yml', text => text.replace(win, 'https://example.org/' + win), /URLs/],
  ['invalid legacy path', 'latest-mac.yml', text => text.replace('path: ' + mac[0], 'path: ' + mac[2]), /legacy updater path/],
  ['missing Linux sum', 'SHA256SUMS', text => text.split('\n').slice(1).join('\n'), /missing .*AppImage/],
  ['duplicate Linux sum', 'SHA256SUMS', text => text + text, /duplicate/],
  ['malformed Linux sum', 'SHA256SUMS', text => text.slice(1), /Malformed/],
]) {
  test('reject ' + reason, t => {
    const { change, run } = fixture(t)
    change(channel, mutate)
    run(error)
  })
}

test('detect changed package bytes even if the Linux checksum list is complete', t => {
  const { put, run } = fixture(t)
  put(deb, 'other build')
  run(/SHA256SUMS mismatch/)
})
