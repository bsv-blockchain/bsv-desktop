#!/usr/bin/env node
// Check the flattened release before upload. Run verify-update-metadata.mjs
// alongside this check to recompute each updater SHA-512 from the signed bytes.
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const directory = process.argv[2]
if (!directory) throw new Error('Usage: node scripts/verify-release-assets.mjs artifacts')

const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable release version')

const mac = ['arm64', 'x64'].flatMap(arch =>
  ['dmg', 'zip'].map(ext => `BSV-Browser-${version}-${arch}-mac.${ext}`))
const linux = [
  `BSV-Browser-${version}-x86_64.AppImage`,
  `bsv-desktop-electron_${version}_amd64.deb`,
  `bsv-desktop-electron-${version}.x86_64.rpm`,
]
const channels = {
  'latest-mac.yml': mac,
  'latest-linux.yml': linux,
  'latest.yml': [`BSV-Browser-Setup-${version}.exe`],
}
const expected = [
  ...Object.keys(channels), ...Object.values(channels).flat(),
  `${linux[0]}.asc`, 'SHA256SUMS', 'SHA256SUMS.asc',
]

function requireExactSet(label, actual, required) {
  const missing = required.filter(name => !actual.includes(name))
  const extra = actual.filter((name, i) => !required.includes(name) || actual.indexOf(name) !== i)
  if (missing.length || extra.length) {
    throw new Error(`${label}: missing [${missing}], unexpected or duplicate [${extra}]`)
  }
}

// Only accept the simple top-level fields and files list emitted by electron-builder.
// Keep filenames literal. No external URLs, subdirectories, aliases or second lists.
function checkChannel(name, text, required) {
  const lines = text.split(/\r?\n/)
  const field = key => {
    const matches = lines.filter(line => line.startsWith(key + ':'))
    if (matches.length !== 1) throw new Error(`${name}: expected one ${key} field`)
    return matches[0].slice(key.length + 1).trim()
  }
  if (field('version') !== version) throw new Error(`${name}: expected version ${version}`)
  if (field('files') !== '') throw new Error(`${name}: expected a files list`)
  const urls = []
  let inFiles = false
  for (const line of lines) {
    if (!line.trim()) continue
    if (/^\S/.test(line)) {
      inFiles = line.trimEnd() === 'files:'
      continue
    }
    const entry = line.match(/^  - url: (\S+)\s*$/)
    if (inFiles && entry) urls.push(entry[1])
    else if (!inFiles || !urls.length || !/^    (sha512|size|blockMapSize): \S+\s*$/.test(line)) {
      throw new Error(`${name}: unexpected updater entry`)
    }
  }
  requireExactSet(`${name} URLs`, urls, required)
  const path = field('path')
  if (!required.includes(path) || (required === mac && !path.endsWith('.zip'))) {
    throw new Error(`${name}: invalid legacy updater path`)
  }
}

requireExactSet('Release assets', await readdir(directory), expected)
for (const name of expected) {
  const file = await lstat(join(directory, name))
  if (!file.isFile() || !file.size) throw new Error(`${name}: expected a nonempty regular file`)
}
for (const [name, required] of Object.entries(channels)) {
  checkChannel(name, await readFile(join(directory, name), 'utf8'), required)
}

const sums = await readFile(join(directory, 'SHA256SUMS'), 'utf8')
const entries = sums.trimEnd().split(/\r?\n/).map(line => {
  const match = line.match(/^([a-f0-9]{64}) [ *](\S+)$/)
  if (!match) throw new Error('Malformed SHA256SUMS entry')
  return { name: match[2], digest: match[1] }
})
requireExactSet('SHA256SUMS', entries.map(entry => entry.name), linux)
for (const { name, digest } of entries) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(join(directory, name))) hash.update(chunk)
  if (hash.digest('hex') !== digest) throw new Error(`${name}: SHA256SUMS mismatch`)
}
console.log(`Verified ${expected.length} release assets for ${version}, updater URLs and Linux SHA256SUMS.`)
