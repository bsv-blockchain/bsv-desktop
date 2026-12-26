import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' }, ipcMain: {}, BrowserWindow: class {}, nativeTheme: {}, screen: {}, session: {}, shell: { openExternal: vi.fn() } }))
import { shell } from 'electron'
import { registerGithubStarIpc, addressTitle, isGithub, isSignInElsewhere, isStarred, placeWindow, plainUserAgent, REPO_URL } from '../electron/githubStar'
import { resources } from '../src/lib/i18n/translations'
import { noteDayUsed, notePaymentSent, noteStarPromptAnswered, noteStarPromptShown, readStarPrompt, starPromptDue } from '../src/lib/utils/starPrompt'

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v) } } }

it('has its words where the app looks for them, in every language', () => {
  const keys = ['star_ask_title', 'star_ask_body', 'star_action', 'star_dismiss', 'star_waiting_title', 'star_waiting_body', 'star_use_browser', 'star_thanks_title', 'star_thanks_body', 'star_failed', 'settings_star_title', 'settings_star_hint']
  for (const [language, { translation }] of Object.entries(resources)) for (const key of keys) expect((translation as Record<string, string>)[key], `${language} ${key}`).toBeTruthy()
})

describe('the GitHub window', () => {
  it('shows github.com only', () => {
    expect(isGithub('https://github.com/login')).toBe(true)
    for (const url of ['http://github.com/', 'https://github.com.evil.io/', 'https://evil.io/github.com', 'https://github.com@evil.io/', 'https://gist.github.com/', 'javascript:alert(1)', 'nonsense']) expect(isGithub(url)).toBe(false)
  })
  it('opens beside the card, and always on the screen', () => {
    const screen = { x: 0, y: 25, width: 1920, height: 1055 }
    const beside = placeWindow({ x: 300, y: 100, width: 1300, height: 800 }, screen)
    expect(beside.x + beside.width).toBeLessThanOrEqual(1600 - 24 - 380)
    expect(placeWindow({ x: 0, y: 25, width: 900, height: 700 }, screen)).toEqual({ x: 0, y: 25, width: 860, height: 760 })
    expect(placeWindow({ x: 0, y: 0, width: 800, height: 600 }, { x: 0, y: 0, width: 800, height: 600 })).toEqual({ x: 0, y: 0, width: 800, height: 600 })
  })
  it('counts only a star GitHub accepted, on our repository', () => {
    const star = { method: 'POST', url: `${REPO_URL}/star`, statusCode: 200 }
    expect(isStarred(star)).toBe(true)
    expect(isStarred({ ...star, statusCode: 302, redirect: REPO_URL })).toBe(true)
    expect(isStarred({ ...star, statusCode: 302, redirect: '/login?return_to=x' })).toBe(false)
    expect(isStarred({ ...star, statusCode: 302 })).toBe(false)
    for (const redirect of ['https://[bad', '/settings', '/sessions/two-factor', 'http://github.com/bsv-blockchain/bsv-desktop', 'https://other.example/']) {
      expect(isStarred({ ...star, statusCode: 302, redirect })).toBe(false)
    }
    expect(isStarred({ ...star, statusCode: 422 })).toBe(false)
    expect(isStarred({ ...star, method: 'GET' })).toBe(false)
    expect(isStarred({ ...star, url: `${REPO_URL}/unstar` })).toBe(false)
    expect(isStarred({ ...star, url: 'https://github.com/other/repo/star' })).toBe(false)
  })
  it('knows a sign-in with another account from an ordinary link', () => {
    expect(isSignInElsewhere('https://accounts.google.com/o/oauth2/v2/auth?client_id=1')).toBe(true)
    expect(isSignInElsewhere('https://sso.example.com/saml?SAMLRequest=abc')).toBe(true)
    expect(isSignInElsewhere('https://docs.github.com/en')).toBe(false)
    expect(isSignInElsewhere('https://github.com/login/oauth/authorize?redirect_uri=x')).toBe(false)
  })
  it('shows the address without the query, and does not name the app to GitHub', () => {
    expect(addressTitle('https://github.com/login?code=secret#x')).toBe('https://github.com/login')
    expect(plainUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) bsv-desktop-electron/4.0.0 Chrome/146.0.0.0 Electron/41.0.0 Safari/537.36'))
      .toBe('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36')
  })
})

describe('when to ask', () => {
  const day = (n: number) => new Date(2026, 0, n, 12)
  it('waits for 3 days with 3 payments, or 7 days', () => {
    const store = memory()
    for (let i = 0; i < 3; i++) notePaymentSent(store)
    noteDayUsed(day(1), store); noteDayUsed(day(1), store); noteDayUsed(day(2), store)
    expect(starPromptDue(readStarPrompt(store))).toBe(false)
    noteDayUsed(day(5), store)
    expect(starPromptDue(readStarPrompt(store))).toBe(true)
    const quiet = memory()
    for (let i = 1; i <= 6; i++) noteDayUsed(day(i), quiet)
    expect(starPromptDue(readStarPrompt(quiet))).toBe(false)
    noteDayUsed(day(7), quiet)
    expect(starPromptDue(readStarPrompt(quiet))).toBe(true)
  })
  it('asks at most twice, a month apart, and never after an answer', () => {
    const store = memory(); const t0 = day(10).getTime(); const month = 30 * 86_400_000
    for (let i = 1; i <= 7; i++) noteDayUsed(day(i), store)
    noteStarPromptShown(t0, store)
    expect(starPromptDue(readStarPrompt(store), t0 + month - 1)).toBe(false)
    expect(starPromptDue(readStarPrompt(store), t0 + month)).toBe(true)
    noteStarPromptShown(t0 + month, store)
    expect(starPromptDue(readStarPrompt(store), t0 + 9 * month)).toBe(false)
    const answered = memory()
    for (let i = 1; i <= 7; i++) noteDayUsed(day(i), answered)
    noteStarPromptAnswered(answered)
    expect(starPromptDue(readStarPrompt(answered))).toBe(false)
  })
  it('never asks when the answer could not be kept', () => {
    expect(starPromptDue(readStarPrompt(null))).toBe(false)
    expect(starPromptDue(readStarPrompt({ getItem: () => '{broken', setItem: () => {} }))).toBe(false)
    expect(noteStarPromptShown(1, { getItem: () => null, setItem: () => { throw new Error('full') } })).toBe(false)
  })
})

it('only opens a trusted Desktop draft and reports browser launch failures to the form', async () => {
  const handle = vi.fn()
  let trusted = false
  registerGithubStarIpc({ handle }, () => null, () => trusted)
  const open = handle.mock.calls.find(([channel]) => channel === 'github-feedback:open')![1]
  const draft = REPO_URL + '/issues/new?title=Feedback&body=Testing'
  expect(await open({}, draft)).toBe(false)
  trusted = true
  for (const url of [REPO_URL, draft.replace('bsv-desktop', 'bsv-browser'), draft + '&labels=bug', 'file:///test', null]) {
    expect(await open({}, url)).toBe(false)
  }
  expect(shell.openExternal).not.toHaveBeenCalled()
  vi.mocked(shell.openExternal).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce()
  expect(await open({}, draft)).toBe(false)
  expect(await open({}, draft)).toBe(true)
  expect(shell.openExternal).toHaveBeenLastCalledWith(draft)
})
