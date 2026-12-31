import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Check before signing and again before creating the draft. Failed inventory
// reads must stop the workflow even when no matching release is visible.
export function checkReleaseSource(version, env, run) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Expected a stable version')
  const tag = 'v' + version
  const ref = 'refs/tags/' + tag
  const main = 'refs/heads/master'
  const sha = env.GITHUB_SHA
  if (env.RELEASE_QUALIFIED_SHA !== undefined &&
      (!/^[0-9a-f]{40}$/.test(env.RELEASE_QUALIFIED_SHA) || env.RELEASE_QUALIFIED_SHA !== sha)) {
    throw new Error('Qualified source must be the full selected commit after internal QA')
  }
  if (!/^[0-9a-f]{40}$/.test(sha) || run('git', ['rev-parse', 'HEAD']).trim() !== sha) {
    throw new Error('Checkout does not match the selected commit')
  }
  if (env.GITHUB_REF !== main && env.GITHUB_REF !== ref) {
    throw new Error('Use master or the matching version tag ' + tag)
  }
  const refs = new Map(run('git', ['ls-remote', 'origin', main, ref, ref + '^{}'])
    .trim().split('\n').map(line => line.split('\t').reverse()))
  if (refs.get(main) !== sha) throw new Error('Release must match current master')
  const tagged = refs.get(ref + '^{}') ?? refs.get(ref)
  if ((env.GITHUB_REF === ref || tagged !== undefined) && tagged !== sha) {
    throw new Error('Missing or conflicting tag ' + tag)
  }
  const pages = run('gh', [
    'api', '--paginate',
    'repos/' + env.GITHUB_REPOSITORY + '/releases?per_page=100',
    '--jq', 'map(.tag_name) | @json',
  ]).trim().split('\n').map(line => JSON.parse(line))
  if (!pages.every(page =>
    Array.isArray(page) && page.every(name => typeof name === 'string' && name))) {
    throw new Error('Incomplete release inventory')
  }
  if (pages.flat().includes(tag)) throw new Error('Existing draft or release for ' + tag)
  return tag
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (!process.env.RELEASE_QUALIFIED_SHA) throw new Error('A full internally qualified source commit is required')
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
  const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
  console.log('Verified release source for ' + checkReleaseSource(version, process.env, run))
}
