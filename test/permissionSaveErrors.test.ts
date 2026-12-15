import { describe, it, expect, vi } from 'vitest'

const warning = vi.fn()
vi.mock('../src/lib/utils/toast', () => ({ toast: { warning: (...a: unknown[]) => warning(...a) } }))
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }))

import { catchPermissionSave } from '../src/lib/components/permissions/saveErrors'

describe('a permission answer that could not be saved', () => {
  it('is caught, logged and told to the person instead of surfacing as an uncaught error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(catchPermissionSave(Promise.reject(new Error('WERR_INSUFFICIENT_FUNDS')), 'protocol grant')).resolves.toBeUndefined()
    expect(warning).toHaveBeenCalledWith('perm_save_failed')
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('passes a successful answer through untouched, and tolerates a missing manager', async () => {
    warning.mockClear()
    await expect(catchPermissionSave(Promise.resolve('ok'), 'grant')).resolves.toBe('ok')
    expect(catchPermissionSave(undefined, 'grant')).toBeUndefined()
    expect(warning).not.toHaveBeenCalled()
  })
})
