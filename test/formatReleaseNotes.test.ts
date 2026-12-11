import { describe, expect, it } from 'vitest'
import { normalizeReleaseNotes, releaseNotesToHtml, splitCredits } from '../src/lib/utils/formatReleaseNotes'

describe('normalizeReleaseNotes', () => {
  it('joins electron-updater note arrays into markdown', () => {
    expect(normalizeReleaseNotes([
      { version: '2.8.2', note: 'Fix cert install' },
      { version: '2.8.1', note: 'Linux icon' }
    ])).toBe('## 2.8.2\n\nFix cert install\n\n## 2.8.1\n\nLinux icon')
  })

  it('returns an empty string for missing notes', () => {
    expect(normalizeReleaseNotes(null)).toBe('')
    expect(normalizeReleaseNotes(undefined)).toBe('')
  })
})

describe('releaseNotesToHtml', () => {
  it('typesets a GitHub-style markdown release body', () => {
    const html = releaseNotesToHtml(
      'Release v2.8.2\n\n## What\'s Changed\n\n* Fix Local Certificate Installation and detection bug\n* See https://github.com/bsv-blockchain/bsv-desktop/pull/76\n'
    )

    expect(html).toContain('<h2>What\'s Changed</h2>')
    expect(html).toContain('<ul>')
    expect(html).toContain('<li>Fix Local Certificate Installation and detection bug</li>')
    expect(html).toContain('href="https://github.com/bsv-blockchain/bsv-desktop/pull/76"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('typesets a GitHub body when the heading sits directly above the list', () => {
    const html = releaseNotesToHtml(
      'Release v2.8.2\n\n## What\'s Changed\n* Fix Local Certificate Installation and detection bug\n'
    )

    expect(html).toContain('<p>Release v2.8.2</p>')
    expect(html).toContain('<h2>What\'s Changed</h2>')
    expect(html).toContain('<ul><li>Fix Local Certificate Installation and detection bug</li></ul>')
  })

  it('keeps existing HTML and forces safe link targets', () => {
    const html = releaseNotesToHtml(
      '<p>Read the <a href="https://docs.bsvblockchain.org">docs</a>.</p>'
    )

    expect(html).toContain('href="https://docs.bsvblockchain.org"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('<p>Read the')
  })

  it('renders markdown links and bold', () => {
    const html = releaseNotesToHtml('See [the changelog](https://example.com/notes) for **breaking** changes.')

    expect(html).toContain('<a target="_blank" rel="noopener noreferrer" href="https://example.com/notes">the changelog</a>')
    expect(html).toContain('<strong>breaking</strong>')
  })
})

describe('GitHub links in release notes', () => {
  it('shows a link written out in full as a named GitHub mark', async () => {
    const { githubLinkLabel } = await import('../src/lib/utils/formatReleaseNotes')
    expect(githubLinkLabel('https://github.com/bsv-blockchain/bsv-desktop/pull/123')).toBe('Pull request #123')
    expect(githubLinkLabel('https://github.com/bsv-blockchain/bsv-desktop/issues/7')).toBe('Issue #7')
    expect(githubLinkLabel('https://github.com/bsv-blockchain/bsv-desktop/commit/1a2b3c4d5e6f')).toBe('Commit 1a2b3c4')
    expect(githubLinkLabel('https://github.com/bsv-blockchain/bsv-desktop/compare/v1...v2')).toBe('All changes')
    const html = releaseNotesToHtml('- Fix the thing by @someone in https://github.com/bsv-blockchain/bsv-desktop/pull/123')
    expect(html).toContain('class="notes-gh"')
    expect(html).toContain('aria-label="Pull request #123"')
    expect(html).not.toContain('>https://github.com')
    expect(html).toContain('by @someone <a')
  })
  it('leaves links with their own words alone', () => {
    const html = releaseNotesToHtml('- See [the guide](https://github.com/bsv-blockchain/bsv-desktop/wiki)')
    expect(html).toContain('>the guide</a>')
    expect(html).not.toContain('notes-gh')
  })
})

describe('one line per credited entry', () => {
  it('splits the change from its credit, keeping the name and mark whole', () => {
    const html = '<ul><li>fix(recovery): only link recovery flows (#88) by @codenlighten <a href="https://github.com/a/b/pull/88" class="notes-gh" aria-label="Pull request #88" title="Pull request #88"></a></li><li>Plain entry</li><li>Outer<ul><li>inner by @x</li></ul></li></ul>'
    const out = splitCredits(html)
    expect(out).toContain('<li class="notes-credited"><span class="notes-what" title="fix(recovery): only link recovery flows (#88)">fix(recovery): only link recovery flows (#88)</span> <span class="notes-by">by @codenlighten <a href="https://github.com/a/b/pull/88" class="notes-gh"')
    expect(out).toContain('<li>Plain entry</li>')
    expect(out).toContain('<li>Outer<ul><li class="notes-credited">')
  })
})
