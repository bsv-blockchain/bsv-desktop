/**
 * Wiring checks for the settings screens' loading, refresh and backup moments (source-level:
 * the renderer isn't mounted in this node test run).
 */
import { describe, it, expect } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, '../src/lib', file), 'utf-8')

describe('settings quality-of-life wiring', () => {
  it('Advanced settings reloads fees and message box status on the refresh shortcut', () => {
    const page = read('pages/Dashboard/Settings/AdvancedSettings.tsx')
    expect(page).toMatch(/useWalletRefresh\(/)
    expect(page).toMatch(/<FeeSettings[^>]*reloadKey=\{reloadKey\}/)
    expect(page).toMatch(/<MessageBoxConfig reloadKey=\{reloadKey\}/)
    expect(page).not.toMatch(/PageLoading/)
  })

  it('fee settings draw skeletons only before the first policy arrives', () => {
    const fees = read('pages/Dashboard/Settings/FeeSettings.tsx')
    expect(fees).toMatch(/busy && !view && !error && \(\s*<SkeletonRegion/)
    expect(fees).toMatch(/<LoadFailed[^>]*onRetry=\{\(\) => void refresh\(\)\}/)
  })

  it('message box status waits in skeleton form instead of guessing "Not anointed"', () => {
    const config = read('components/MessageBoxConfig/index.tsx')
    expect(config).toMatch(/statusKnown \? \(\s*<Chip/)
    expect(config).toMatch(/checkAnointmentStatus\(\)/)
  })

  it('the backup page celebrates a saved recovery file and created shares, and copies quietly', () => {
    const security = read('pages/Dashboard/Security/index.tsx')
    expect(security).toMatch(/setCelebration\(t\('security_celebrate_saved'\)\)/)
    expect(security).toMatch(/setCelebration\(t\('security_celebrate_shares'\)\)/)
    expect(security).not.toMatch(/navigator\.clipboard/)
    expect(security).not.toMatch(/trust_entity_copied_tooltip/)
  })

  it('the funding address copies with CopyButton, without a toast', () => {
    const funding = read('components/WalletFundingFlow.tsx')
    expect(funding).toMatch(/<CopyButton value=\{paymentAddress\}/)
    expect(funding).not.toMatch(/wallet_funding_address_copied/)
  })
})
