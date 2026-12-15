/** Tour content. Targets are `data-tour` attribute values. */
export const TOUR_TARGETS = ['balance', 'pay-get-paid', 'nav-payments', 'nav-activity', 'nav-apps', 'nav-settings', 'need-help'] as const
export type TourTarget = typeof TOUR_TARGETS[number]
export interface TourStep { id: string; route: string; target?: TourTarget; title: string; body: string }

export const TOUR_STEPS: TourStep[] = [
  { id: 'welcome', route: '/dashboard', title: 'Welcome to BSV Browser',
    body: 'Keep using your normal web browser. When a website wants your wallet, you approve it here.' },
  { id: 'balance', route: '/dashboard', target: 'balance', title: 'Your balance',
    body: "The BSV you can spend. It updates as payments come and go." },
  { id: 'pay', route: '/dashboard', target: 'pay-get-paid', title: 'Pay and get paid',
    body: "Send BSV to a person or an address. To get paid, share your link or QR code." },
  { id: 'apps', route: '/dashboard', target: 'nav-apps', title: 'Apps',
    body: "Apps you've used show up here. They open in your browser, and you approve their requests here." },
  { id: 'approvals', route: '/dashboard', title: 'Approving requests',
    body: "When an app wants to spend BSV or use your data, you'll see who's asking and why. Approve only what you expect." },
  { id: 'activity', route: '/dashboard/activity', target: 'nav-activity', title: 'Activity',
    body: "Every payment and app action, newest first." },
  { id: 'settings', route: '/dashboard', target: 'nav-settings', title: 'Settings',
    body: "Back up your wallet, change your password and set spending limits for apps." },
  { id: 'help', route: '/dashboard', target: 'need-help', title: 'Need help?',
    body: "Something not right? Run Troubleshoot. It checks your wallet and fixes common problems." },
]
