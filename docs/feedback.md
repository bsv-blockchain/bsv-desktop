# Wallet feedback

Both apps open a draft in their own public GitHub repository. Users can review it, edit it and decide whether to publish with their GitHub account. Neither app posts on their behalf. Selecting a reaction or skipping a question sends nothing. This also means maintainers only receive feedback that someone publishes, so the resulting issues cannot be used to calculate a satisfaction score.

## When to ask

* Count successful outgoing payments and sent payment requests together, across wallets on the installation. Do not count page visits or a reopened receipt. A payment request counts when sent, regardless of when the other person pays.
* Beginning with the second completion, look for a quiet return to the wallet or start screen. Wait 4.5 seconds and drop the opportunity after two minutes. If the person is still busy, wait for a fresh completion. The question is a small card with three labelled reactions. It does not take focus or block the task.
* On Desktop, the existing GitHub star request takes priority. Where that feature is available, wait until the star request is answered or has appeared twice, then wait 30 days from the last appearance or answer. Require a new successful task after that date. Keep the manual star action in Settings.
* Save the one-time invitation as used **before** showing the question. Closing, ignoring, reacting, skipping or leaving it cannot cause another automatic survey. Opening feedback manually also retires the survey. If storage is unavailable, skip automatic invitations.
* Settings → Give feedback always opens a fresh form. There is no need to wait for a payment or star prompt.
* Browser has an independent screenshot shortcut on iOS and Android 14+. Each supported screenshot can show the shortcut while the app is in the foreground. Dismissal closes that occurrence. The switch on the card or in Settings turns it off until re-enabled. Suppress it on sensitive routes, during approvals and locks, and while editing feedback. Desktop has no screenshot listener or shortcut.

## Starring the project

The desktop product is named BSV Browser. Its star action and feedback drafts both use the bsv-desktop repository. Settings can open the star window at any time. The automatic card waits for three active days and three successful payments, or seven active days. Only the completed send counts. Reopening its receipt leaves that total unchanged. The card waits for Home, focus, connectivity and no active dialog or text input. Choosing to star or dismissing it retires the card. With no response, it may appear once more after 30 days.

The GitHub window uses a sandboxed in-memory session with the configured proxy. Signing in elsewhere hands off to the default browser. A handoff does not confirm that the user starred the repository. Only GitHub's star response or an already-starred control on the repository can trigger a thank-you.

## Privacy and publication

Before opening GitHub, the app checks for some common accidental pastes such as long keys and runs of recovery words. This check is a precaution and cannot identify every secret. The draft includes the comment, task category, optional reaction, app version and platform. The title is derived from the first line. No payment, balance, page URL, log, identifier or image is added automatically. The separate Browser site-report shortcut still includes the site host.

Review on GitHub passes the draft in a URL. GitHub receives that text when the URL is opened, and the URL can appear in browser history even if the issue is never published. The wallet does not retain the draft on disk. On desktop, redact any screenshot before attaching it in the GitHub editor. [GitHub attachments on public repositories are publicly accessible](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/attaching-files). Do not use this form for security vulnerabilities or private support requests.

## Design references

* [Stripe’s customer portal](https://docs.stripe.com/customer-management/cancellation-page) ties an optional question to a specific action and lets customers finish without answering. The wallet follows that pattern after a completed task.
* [Apple’s timing guidance](https://developer.apple.com/app-store/ratings-and-reviews/) recommends asking after a task without interrupting it. The thresholds above are wallet design decisions.
* [Google Maps](https://support.google.com/maps/answer/3094045?co=GENIE.Platform%3DiOS) offers a separate feedback gesture with an optional screenshot. The wallet uses [iOS screenshot notifications](https://developer.apple.com/documentation/uikit/uiapplication/userdidtakescreenshotnotification) and [Android screenshot detection](https://developer.android.com/about/versions/14/features/screenshot-detection) for an event only, without gallery access.
* [VS Code’s issue reporter](https://code.visualstudio.com/updates/v1_20) gives users a chance to review what they share. [GitHub’s issue URL parameters](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue#creating-an-issue-from-a-url-query) let each app open an editable draft without storing a GitHub access token.

## Manual checks

Use a test installation with dummy information. Verify that pending or failed payments do not count, the first completion stays quiet, and the second waits for a quiet screen. Verify Desktop's star priority separately. React, skip, restart, switch profiles and complete another task. The prompt should stay gone and Settings should still work. On mobile, take two screenshots with a dismissal between them, turn off the shortcut, restart and try again. Confirm the form contains no image. Inspect the draft destination and close GitHub without publishing.
