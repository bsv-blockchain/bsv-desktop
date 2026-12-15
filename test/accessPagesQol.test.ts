import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

const read = (file: string) => fs.readFileSync(path.join(__dirname, '../src/lib', file), 'utf-8')

const ACCESS_PAGES = ['AppAccess', 'BasketAccess', 'ProtocolAccess', 'CertificateAccess', 'CounterpartyAccess']
  .map(name => `pages/Dashboard/${name}/index.tsx`)

describe('access, identity and trust screens', () => {
  it('copy through CopyButton, with no ad-hoc clipboard code or copied state', () => {
    for (const file of [...ACCESS_PAGES, 'pages/Dashboard/App/Index.tsx', 'pages/Dashboard/MyIdentity/index.tsx', 'pages/Dashboard/MyIdentity/CertificateCard.tsx', 'pages/Dashboard/Trust/TrustedEntity.tsx']) {
      const source = read(file)
      expect(source, file).toContain('CopyButton')
      expect(source, file).not.toMatch(/navigator\.clipboard/)
      expect(source, file).not.toMatch(/setCopied\(/)
    }
  })

  it('draw skeletons in the page layout on first load instead of a spinner', () => {
    for (const file of ACCESS_PAGES) {
      const source = read(file)
      expect(source, file).toContain('<AccessPageSkeleton')
      expect(source, file).not.toMatch(/<CircularProgress|<AppLogo rotate/)
    }
    expect(read('components/SpendingAuthorizationList.tsx')).toMatch(/<SkeletonRegion label=\{t\('spending_auth_list_loading'\)\}/)
    const identity = read('pages/Dashboard/MyIdentity/index.tsx')
    expect(identity).toMatch(/certificates\.length === 0 && certsLoading/)
    expect(identity).toContain('<LoadFailed')
  })

  it('undoes removing a trusted provider instead of confirming it first', () => {
    const source = read('pages/Dashboard/Trust/TrustedEntity.tsx')
    expect(source).toContain('undoToast(')
    expect(source).not.toContain('CustomDialog')
  })
})
