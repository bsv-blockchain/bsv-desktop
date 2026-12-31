# Check an ordinary macOS build

Once the shared QA branch has been reviewed, opt in by creating a branch named
`qa-mac-check/<full commit SHA>` pointing at the current tip of
`codex/epic-desktop-wallets`. Only the creation event qualifies. Confirm the
two architecture checks and their summaries on that exact commit. A skipped
job or an unsigned local build provides no signing evidence.

Each macOS runner builds a normal app from the lockfile, checks the packaged
runtime before signing, and submits the signed app to Apple for notarization.
The final checks require the expected team, hardened runtime, stapled ticket
and Gatekeeper approval. Only the verification summary remains on GitHub.
No installers, releases or update metadata are published. A private trial
projection must never be used with this workflow.

For a local check without signing, run `node --test qa/macos/check.test.cjs`
after a locked dependency install. After `npm run build`, run
`node qa/macos/check.cjs compiled`. These commands need no Apple credentials.
