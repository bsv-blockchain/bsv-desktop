// Check the packaged runtime itself. A checkout or a linked node_modules
// directory can satisfy tests while the installed app cannot start storage.
import { extractFile, listPackage } from '@electron/asar'
import { posix } from 'node:path'

const archive = process.argv[2]
const files = new Set(listPackage(archive).map(path => path.replace(/^\//, '')))
const visited = new Set()
function check(file) {
  if (visited.has(file)) return
  visited.add(file)
  const pkg = JSON.parse(extractFile(archive, file))
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    if (Object.hasOwn(pkg.optionalDependencies ?? {}, name)) continue
    let base = posix.dirname(file)
    while (true) {
      const path = posix.join(base, 'node_modules', name, 'package.json')
      if (files.has(path)) {
        check(path)
        break
      }
      if (base === '.') throw new Error('Missing runtime dependency ' + name + ' required by ' + pkg.name)
      base = posix.dirname(base)
    }
  }
}
check('package.json')
console.log('Checked', visited.size, 'packaged runtime manifests')
