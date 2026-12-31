import { app, clipboard, dialog, net, BrowserWindow } from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
import forge from 'node-forge';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { createRequire } from 'module';
import { ttnStudioOrigin } from './ttnPackage.js';
import { bridgePorts } from './bridgePorts.js';

const execFileAsync = promisify(execFile);
const requireCjs = createRequire(import.meta.url);

/** Certificate trust steps go to the app's log file too (main.log), so a failure can be explained later. */
function certLog(message: string): void {
  console.log(message);
  try { (requireCjs('electron-log') as { info: (m: string) => void }).info(message); } catch { /* tests, or no log */ }
}

/** What a failed `security`/`osascript` run said (stderr first: that's where they explain). */
function runError(error: unknown): string {
  const e = error as { stderr?: unknown; message?: unknown };
  return [typeof e?.stderr === 'string' ? e.stderr.trim() : '', typeof e?.message === 'string' ? e.message : String(error)].filter(Boolean).join(' | ').slice(0, 500);
}

/** Path of the cert last returned by generateSelfSignedCert (for Troubleshoot). */
let lastCertPath: string | null = null;

// Linux trust store locations. The system store is read by OpenSSL-based
// clients; the NSS user db is what Chrome/Chromium actually consult for
// user-added anchors, so we write to both when the tooling is available.
const LINUX_CA_DIR = '/usr/local/share/ca-certificates';
const LINUX_CA_PATH = path.join(LINUX_CA_DIR, 'bsv-desktop.crt');
const LINUX_NSSDB_DIR = path.join(os.homedir(), '.pki', 'nssdb');
const LINUX_NSSDB = `sql:${LINUX_NSSDB_DIR}`;
const NSS_NICKNAME = 'BSV Desktop localhost';

/** The commands a user would run by hand, shown when automation is unavailable. */
function linuxManualCommand(certPath: string): string {
  return [
    `sudo cp "${certPath}" ${LINUX_CA_PATH}`,
    'sudo update-ca-certificates'
  ].join('\n');
}

/** SHA-256 fingerprint of a PEM certificate, lowercase hex. */
function certFingerprint(pem: string): string {
  const parsed = forge.pki.certificateFromPem(pem);
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(parsed)).getBytes();
  const md = forge.md.sha256.create();
  md.update(der);
  return md.digest().toHex();
}

async function hasCommand(command: string): Promise<boolean> {
  try {
    await execFileAsync('which', [command]);
    return true;
  } catch {
    return false;
  }
}

/** Single-quote a string for safe interpolation into an sh -c script. */
function shQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

interface CertificateKeyPair {
  cert: string;
  key: string;
  certPath: string;
}

/** Serial number every certificate was generated with before randomSerial. */
const LEGACY_SERIAL = '01';

/**
 * A random positive 128-bit serial, as hex.
 *
 * Keychains identify certificates by issuer + serial. With a fixed serial and a
 * fixed issuer name, a regenerated certificate collides with the first one ever
 * installed: `add-trusted-cert` records trust for it but does not store it, and
 * Chromium, which finds trust anchors through the keychain, rejects the HTTPS
 * bridge with ERR_CERT_AUTHORITY_INVALID while `security verify-cert` passes.
 */
function randomSerial(): string {
  const bytes = forge.random.getBytesSync(16);
  // Clear the top bit so the DER INTEGER is positive; set the next one so the
  // leading byte is never zero (a zero byte would be dropped on encoding).
  const first = (bytes.charCodeAt(0) & 0x7f) | 0x40;
  return forge.util.bytesToHex(String.fromCharCode(first) + bytes.slice(1));
}

/**
 * Generates or loads a self-signed certificate for HTTPS server
 * Certificate is cached in user data directory for reuse
 */
export async function generateSelfSignedCert(): Promise<CertificateKeyPair> {
  const userDataPath = app.getPath('userData');
  const certDir = path.join(userDataPath, 'certs');
  const certPath = path.join(certDir, 'server.crt');
  const keyPath = path.join(certDir, 'server.key');

  // Check if certificate already exists and is valid
  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    try {
      const cert = fs.readFileSync(certPath, 'utf8');
      const key = fs.readFileSync(keyPath, 'utf8');

      // Parse and validate certificate expiration
      const forgeCert = forge.pki.certificateFromPem(cert);
      const now = new Date();

      if (forgeCert.serialNumber === LEGACY_SERIAL) {
        // Shares issuer + serial with every earlier BSV Desktop certificate, so
        // the macOS keychain may have refused to store it (see randomSerial).
        console.log('Existing certificate has the legacy fixed serial, generating new one');
      } else if (forgeCert.validity.notAfter > now) {
        console.log('Using existing SSL certificate');
        lastCertPath = certPath;
        return { cert, key, certPath };
      } else {
        console.log('Existing certificate expired, generating new one');
      }
    } catch (error) {
      console.log('Failed to load existing certificate, generating new one:', error);
    }
  }

  // Generate new certificate
  console.log('Generating new self-signed SSL certificate...');

  // Create directory if it doesn't exist
  if (!fs.existsSync(certDir)) {
    fs.mkdirSync(certDir, { recursive: true });
  }

  // Generate key pair
  const keys = forge.pki.rsa.generateKeyPair(2048);

  // Create certificate
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomSerial();

  // Valid for 1 year
  cert.validity.notBefore = new Date();
  cert.validity.notAfter = new Date();
  cert.validity.notAfter.setFullYear(cert.validity.notBefore.getFullYear() + 1);

  // Set certificate attributes
  const attrs = [
    { name: 'commonName', value: 'localhost' },
    { name: 'countryName', value: 'US' },
    { shortName: 'ST', value: 'California' },
    { name: 'localityName', value: 'San Francisco' },
    { name: 'organizationName', value: 'BSV Desktop' },
    { shortName: 'OU', value: 'Development' }
  ];

  cert.setSubject(attrs);
  cert.setIssuer(attrs);

  // Add extensions
  cert.setExtensions([
    {
      name: 'basicConstraints',
      cA: false
    },
    {
      name: 'keyUsage',
      digitalSignature: true,
      keyEncipherment: true
    },
    {
      name: 'extKeyUsage',
      serverAuth: true
    },
    {
      name: 'subjectAltName',
      altNames: [
        {
          type: 2, // DNS
          value: 'localhost'
        },
        {
          type: 7, // IP
          ip: '127.0.0.1'
        }
      ]
    }
  ]);

  // Self-sign certificate
  cert.sign(keys.privateKey, forge.md.sha256.create());

  // Convert to PEM format
  const certPem = forge.pki.certificateToPem(cert);
  const keyPem = forge.pki.privateKeyToPem(keys.privateKey);

  // Save to disk
  fs.writeFileSync(certPath, certPem);
  // The bridge's private key: readable by this user only.
  fs.writeFileSync(keyPath, keyPem, { mode: 0o600 });

  console.log('SSL certificate generated and saved');

  lastCertPath = certPath;
  return {
    cert: certPem,
    key: keyPem,
    certPath
  };
}

/**
 * SHA-1 thumbprint of a PEM certificate, lowercase hex.
 *
 * This is the identifier certutil prints as "Cert Hash(sha1)" and accepts as a
 * certificate ID, so it lets us ask Windows about the exact certificate we are
 * serving rather than about anything that happens to share a name.
 */
export function getCertSha1Thumbprint(certPem: string): string {
  const cert = forge.pki.certificateFromPem(certPem);
  const der = forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes();
  return forge.md.sha1.create().update(der).digest().toHex().toLowerCase();
}

/**
 * Distinguishes "certutil ran and said the certificate is not there" from
 * "certutil could not run at all".
 *
 * NTE_NOT_FOUND (0x80090011 / -2146893807) is certutil's genuine answer for an
 * absent certificate. Anything else — ENOENT because the binary is missing, a
 * WDAC/AppLocker denial, an EDR kill — means we learned nothing and should try
 * another route rather than reporting the certificate as untrusted.
 */
function isMissingCertError(error: unknown): boolean {
  const err = error as { code?: number | string; stdout?: string; stderr?: string };

  // Windows exit codes are DWORDs, and whether this one surfaces signed or
  // unsigned is not worth depending on, so accept both. The output check below
  // is the reliable signal: certutil always prints the code.
  if (err?.code === -2146893807 || err?.code === 2148073489) return true;

  const output = `${err?.stdout ?? ''}${err?.stderr ?? ''}`;
  return output.includes('0x80090011') || output.includes('NTE_NOT_FOUND');
}

/** Runs a PowerShell one-liner, resolving its trimmed stdout. */
async function runPowerShell(script: string): Promise<string> {
  const { stdout } = await execFileAsync('powershell', [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy', 'Bypass',
    '-Command', script
  ]);
  return stdout.trim();
}

/** Single-quoted PowerShell literal, with embedded quotes escaped. */
function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * certutil-free trust lookup, for machines where certutil is blocked.
 */
async function isCertInStoreViaPowerShell(thumbprint: string): Promise<boolean> {
  try {
    const out = await runPowerShell(
      `if (Test-Path ${psQuote(`Cert:\\CurrentUser\\Root\\${thumbprint.toUpperCase()}`)}) { 'FOUND' } else { 'MISSING' }`
    );
    return out.includes('FOUND');
  } catch (error) {
    console.error('PowerShell trust check also unavailable:', error);
    return false;
  }
}

/**
 * Reports whether group policy restricts user-installed root certificates.
 *
 * This is only ever used to explain a failure we have already observed, never
 * to predict one: the exact flag semantics are not worth guessing at, but the
 * mere presence of the policy is a strong hint about why a certificate that
 * installed successfully is still not being honoured.
 */
async function hasUserRootRestrictionPolicy(): Promise<boolean> {
  try {
    const { stdout } = await execFileAsync('reg', [
      'query',
      'HKLM\\SOFTWARE\\Policies\\Microsoft\\SystemCertificates\\Root\\ProtectedRoots',
      '/v', 'Flags'
    ]);
    return stdout.includes('Flags');
  } catch {
    return false;
  }
}

/**
 * Local wallet bridge ports.
 *
 * Defined here rather than in httpServer so the trust probe below and the
 * listeners cannot drift apart: a probe pointed at a port nobody serves would
 * fail silently and look like a trust problem. httpServer imports these.
 */
export const [HTTPS_BRIDGE_PORT, HTTP_BRIDGE_PORT] = ttnStudioOrigin
  ? [22121, 23321]
  : bridgePorts(process.env.BSV_DESKTOP_BRIDGE_PORTS, !!app?.isPackaged);


/** Probed to verify trust for real. Any HTTP response means TLS was accepted. */
const HTTPS_PROBE_URL = `https://127.0.0.1:${HTTPS_BRIDGE_PORT}/manifest.json`;
const HTTPS_PROBE_TIMEOUT_MS = 5_000;

/**
 * Asks the question that actually matters: does a real client accept our HTTPS
 * endpoint?
 *
 * Electron's net module uses Chromium's network stack, which validates against
 * the Windows certificate store exactly like the browsers and web apps that
 * talk to the bridge. Node's own https client would not — it uses its bundled
 * CA list and ignores the Windows store entirely, so it cannot answer this.
 *
 * This is ground truth, and it is why it runs before any store inspection.
 * Store-based checks are heuristics about a store, and on managed Windows
 * machines the store can say "installed" while the certificate is still not
 * honoured — most notably when group policy forbids user-installed root CAs
 * from being used for validation, in which case the install genuinely succeeds
 * and is then quietly ignored. Probing the endpoint cannot be fooled by that.
 *
 * Returns null when the probe is inconclusive (server not up, timed out), so
 * callers can fall back to inspecting the store rather than treating an
 * unknown as untrusted and prompting needlessly.
 */
async function isCertAcceptedByClients(): Promise<boolean | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: boolean | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => finish(null), HTTPS_PROBE_TIMEOUT_MS);

    let request: Electron.ClientRequest;
    try {
      request = net.request({ method: 'GET', url: HTTPS_PROBE_URL });
    } catch (error) {
      console.log('Certificate probe could not be started:', error);
      finish(null);
      return;
    }

    // Any HTTP response at all means the TLS handshake was accepted; the status
    // code is irrelevant.
    request.on('response', (response) => {
      response.on('data', () => { /* drain */ });
      response.on('end', () => { /* no-op */ });
      finish(true);
    });

    request.on('error', (error: Error & { code?: string }) => {
      // Electron's net module reports Chromium errors as `net::ERR_…` in
      // `error.message` and often leaves `error.code` unset. Classify from
      // both so a connection failure cannot be mistaken for a trust failure.
      const token = `${error.code ?? ''} ${error.message ?? ''}`;
      const inconclusive = [
        'ECONNREFUSED',
        'ECONNRESET',
        'ENOTFOUND',
        'ETIMEDOUT',
        'ERR_CONNECTION_REFUSED',
        'ERR_CONNECTION_RESET',
        'ERR_NAME_NOT_RESOLVED',
        'ERR_ADDRESS_UNREACHABLE',
        'ERR_CONNECTION_TIMED_OUT',
        'ERR_EMPTY_RESPONSE',
        'ERR_ABORTED'
      ];
      if (inconclusive.some((marker) => token.includes(marker))) {
        const label = error.code || error.message || 'unreachable';
        console.log(`Certificate probe inconclusive (${label}): bridge not reachable`);
        finish(null);
        return;
      }
      console.log(`Certificate probe rejected the endpoint: ${error.code || error.message}`);
      finish(false);
    });

    try {
      request.end();
    } catch (error) {
      console.log('Certificate probe could not be sent:', error);
      finish(null);
    }
  });
}

/**
 * Checks if the certificate is trusted by the system
 */
async function isCertTrusted(certPath: string): Promise<boolean> {
  try {
    if (process.platform === 'darwin') {
      // verify-cert consults the default keychain search list (login + System)
      // and both trust domains. The cert may have been installed into the
      // System keychain via the admin fallback, so a login-keychain
      // find-certificate is not a valid gate — it would report a successfully
      // installed System cert as untrusted.
      await execFileAsync('security', ['verify-cert', '-c', certPath, '-p', 'ssl', '-n', 'localhost']);
      return true;
    } else if (process.platform === 'win32') {
      // Windows: look the certificate up in the user's trusted root store by its
      // SHA-1 thumbprint.
      //
      // This used to search for "BSV Desktop", which never matched: certutil
      // resolves a name-style certificate ID against the common name, and the
      // CN here is "localhost" — "BSV Desktop" is only the organization. The
      // lookup therefore failed with NTE_NOT_FOUND even when the certificate
      // was installed and valid, execFileAsync rejected on the non-zero exit,
      // and the app re-prompted on every single launch.
      //
      // The thumbprint is also exact, so a stale localhost certificate left in
      // the store by an earlier install can no longer be mistaken for the one
      // we are actually serving, and it is not localized — matching on
      // certutil's human-readable output breaks on non-English Windows.
      const thumbprint = getCertSha1Thumbprint(fs.readFileSync(certPath, 'utf8'));

      try {
        const { stdout } = await execFileAsync('certutil', ['-user', '-verifystore', 'Root', thumbprint]);
        return stdout.toLowerCase().includes(thumbprint);
      } catch (certutilError) {
        // certutil.exe is a well-known dual-use binary and is routinely blocked
        // by WDAC, AppLocker or endpoint security on managed machines, where it
        // fails the same way a missing certificate does. Confirm via PowerShell
        // before concluding anything.
        if (!isMissingCertError(certutilError)) {
          console.log('certutil unavailable for trust check, falling back to PowerShell');
          return await isCertInStoreViaPowerShell(thumbprint);
        }
        return false;
      }
    } else {
      return await isCertTrustedLinux(certPath);
    }
  } catch {
    return false;
  }
}

/** How long to wait for the main window before prompting anyway. */
const WINDOW_VISIBLE_TIMEOUT_MS = 15_000;

/**
 * Resolves once the main window is actually on screen.
 *
 * The trust prompt used to appear before the app window did: the window is
 * created with `show: false` and only shown on 'ready-to-show', which waits for
 * the renderer's first paint, while the certificate work starts immediately
 * after createWindow(). On a cold start the dialog reliably won the race, so
 * the first thing a new user saw was an unexplained certificate prompt floating
 * over the desktop with no application behind it — and most people dismissed
 * it, leaving the HTTPS substrate untrusted.
 *
 * Falls through after a timeout so a window that never paints can never leave
 * the user unable to trust the certificate at all.
 */
async function waitForWindowVisible(window: BrowserWindow): Promise<void> {
  if (window.isDestroyed() || window.isVisible()) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      window.off('show', done);
      window.off('closed', done);
      resolve();
    };

    const timer = setTimeout(() => {
      console.log('Main window not visible after timeout, showing certificate prompt anyway');
      done();
    }, WINDOW_VISIBLE_TIMEOUT_MS);

    window.once('show', done);
    window.once('closed', done);
  });
}

/**
 * Shows a message box parented to the main window when one is available, so the
 * dialog is window-modal and visibly attached to the app rather than being a
 * free-floating top-level window with its own taskbar entry.
 */
async function showDialog(
  parentWindow: BrowserWindow | null | undefined,
  options: Electron.MessageBoxOptions
): Promise<Electron.MessageBoxReturnValue> {
  if (parentWindow && !parentWindow.isDestroyed()) {
    return dialog.showMessageBox(parentWindow, options);
  }
  return dialog.showMessageBox(options);
}

/**
 * Outcome of offering to install the certificate.
 *
 * Kept distinct because they warrant different follow-up: only an attempted
 * install is worth verifying, and only a verified-failed install is worth
 * warning about. Telling a user who chose "Not Now" that their connection is
 * broken would be scolding them for a decision they deliberately made.
 */
type InstallOutcome = 'installed' | 'declined' | 'failed';

/**
 * Linux trust check. Compares the SHA-256 fingerprint of the cert we generated
 * against whatever is installed, so a stale anchor from a previous cert (e.g.
 * after expiry regeneration) correctly reports as untrusted.
 */
async function isCertTrustedLinux(certPath: string): Promise<boolean> {
  let expected: string;
  try {
    expected = certFingerprint(fs.readFileSync(certPath, 'utf8'));
  } catch {
    return false;
  }

  // System store (OpenSSL clients, and Chrome via the p11-kit NSS module)
  try {
    if (fs.existsSync(LINUX_CA_PATH)) {
      if (certFingerprint(fs.readFileSync(LINUX_CA_PATH, 'utf8')) === expected) {
        return true;
      }
    }
  } catch {
    // Unreadable or malformed anchor — fall through to the NSS check
  }

  // NSS user db (Chrome/Chromium)
  try {
    const { stdout } = await execFileAsync('certutil', [
      '-d', LINUX_NSSDB, '-L', '-n', NSS_NICKNAME, '-a'
    ]);
    if (certFingerprint(stdout) === expected) {
      return true;
    }
  } catch {
    // certutil missing, db absent, or nickname not present
  }

  return false;
}

/**
 * Adds the cert to the per-user NSS db that Chrome/Chromium read.
 * Requires libnss3-tools; no root needed. Returns false if unavailable.
 */
async function installCertLinuxNss(certPath: string): Promise<boolean> {
  if (!(await hasCommand('certutil'))) {
    return false;
  }

  fs.mkdirSync(LINUX_NSSDB_DIR, { recursive: true });

  if (!fs.existsSync(path.join(LINUX_NSSDB_DIR, 'cert9.db'))) {
    await execFileAsync('certutil', ['-d', LINUX_NSSDB, '-N', '--empty-password']);
  }

  // Remove any anchor from a previous cert before adding the current one
  try {
    await execFileAsync('certutil', ['-d', LINUX_NSSDB, '-D', '-n', NSS_NICKNAME]);
  } catch {
    // Nothing to remove
  }

  // 'P,,' is trusted-peer for SSL, which is what this cert needs: it is a
  // self-signed leaf (CA:FALSE), not a CA, so 'C,,' would have NSS try to
  // build a chain through it and fail.
  await execFileAsync('certutil', [
    '-d', LINUX_NSSDB, '-A', '-t', 'P,,', '-n', NSS_NICKNAME, '-i', certPath
  ]);
  return true;
}

/**
 * Copies the cert into the system trust store via a single pkexec prompt.
 * Returns false if pkexec is unavailable.
 */
async function installCertLinuxSystem(certPath: string): Promise<boolean> {
  if (!(await hasCommand('pkexec'))) {
    return false;
  }

  const script = [
    `mkdir -p ${shQuote(LINUX_CA_DIR)}`,
    `install -m 644 ${shQuote(certPath)} ${shQuote(LINUX_CA_PATH)}`,
    'update-ca-certificates'
  ].join(' && ');

  await execFileAsync('pkexec', ['sh', '-c', script]);
  return true;
}

/**
 * Attempts to install the certificate to the system trust store
 */
async function installCertificate(
  certPath: string,
  parentWindow?: BrowserWindow | null
): Promise<InstallOutcome> {
  const platform = process.platform;

  let instructions = '';
  let canAutoInstall = false;

  // macOS: explained in the app first, for this account, and only with consent for the whole Mac.
  if (platform === 'darwin') return await installOnMac(certPath, parentWindow);

  if (platform === 'win32') {
    canAutoInstall = true;
    instructions = `BSV Browser adds its certificate to your Trusted Root Certification Authorities store so apps can connect to your wallet securely. Windows will ask you to confirm.

Certificate location: ${certPath}`;
  } else {
    // Linux: auto-install needs pkexec (system store) or certutil (NSS/Chrome).
    // Without either there is nothing to automate, so fall back to instructions.
    canAutoInstall = (await hasCommand('pkexec')) || (await hasCommand('certutil'));
    instructions = canAutoInstall
      ? `BSV Browser adds its certificate to your system trust store so apps can connect to your wallet securely. You'll be asked for your computer password.

Certificate location: ${certPath}`
      : `To let apps connect to your wallet securely, run these commands to trust the certificate:

${linuxManualCommand(certPath)}

Certificate location: ${certPath}`;
  }

  // Linux without pkexec/certutil: offer a Copy Command button, because the
  // detail text in a GTK message box is not selectable.
  const manualLinuxFallback = platform !== 'win32' && !canAutoInstall;

  const buttons = canAutoInstall
    ? ['Trust certificate', 'Not now']
    : manualLinuxFallback
      ? ['Copy commands', 'Close']
      : ['OK'];

  const response = await showDialog(parentWindow, {
    type: 'info',
    title: 'Trust certificate',
    message: 'Trust the BSV Browser certificate',
    detail: instructions,
    buttons,
    defaultId: 0,
    cancelId: buttons.length - 1
  });

  if (manualLinuxFallback) {
    if (response.response === 0) {
      clipboard.writeText(linuxManualCommand(certPath));
    }
    // Instructions only — nothing was installed for the user.
    return 'declined';
  }

  // User clicked "Not now" or dismissed
  if (response.response !== 0) {
    return 'declined';
  }

  if (!canAutoInstall) {
    return 'declined'; // Linux: instructions shown, nothing installed for them
  }

  try {
    if (platform === 'win32') {
      // Windows: Import to Trusted Root store.
      try {
        await execFileAsync('certutil', ['-addstore', '-user', 'Root', certPath]);
      } catch (certutilError) {
        // certutil is commonly blocked by WDAC/AppLocker/EDR on managed
        // machines. PowerShell's PKI module reaches the same store without it.
        console.log('certutil could not install the certificate, falling back to PowerShell:', certutilError);
        await runPowerShell(
          `Import-Certificate -FilePath ${psQuote(certPath)} -CertStoreLocation Cert:\\CurrentUser\\Root | Out-Null`
        );
      }

      return 'installed';
    } else {
      // Linux: write to both stores. The NSS db covers Chrome/Chromium and
      // needs no root, so try it first — if it succeeds we still attempt the
      // system store, but a pkexec failure there is no longer fatal.
      let nssInstalled = false;
      try {
        nssInstalled = await installCertLinuxNss(certPath);
      } catch (nssError) {
        console.error('Failed to add certificate to NSS db:', nssError);
      }

      try {
        await installCertLinuxSystem(certPath);
      } catch (systemError) {
        // pkexec exits 126 when the user dismisses the auth dialog — that is a
        // deliberate choice, not a failure worth an error popup.
        if ((systemError as { code?: number }).code === 126) {
          console.log('User dismissed the pkexec authentication prompt');
          return nssInstalled ? 'installed' : 'declined';
        }
        if (!nssInstalled) {
          throw systemError;
        }
        console.error('System trust store install failed, NSS db succeeded:', systemError);
      }

      return 'installed';
    }
  } catch (error) {
    console.error('Failed to install certificate:', error);

    const isLinux = platform !== 'win32';
    const manualCommand = linuxManualCommand(certPath);

    const failure = await showDialog(parentWindow, {
      type: 'error',
      title: 'Certificate not installed',
      message: "BSV Browser couldn't install its certificate.",
      detail: isLinux
        ? `Run these commands to trust it yourself:\n\n${manualCommand}\n\nError: ${error}`
        : `Trust the certificate yourself. It's saved at:\n${certPath}\n\nError: ${error}`,
      buttons: isLinux ? ['Copy commands', 'Close'] : ['Close'],
      defaultId: 0,
      cancelId: isLinux ? 1 : 0
    });

    if (isLinux && failure.response === 0) {
      clipboard.writeText(manualCommand);
    }

    return 'failed';
  }
}

// ---------------------------------------------------------------------------
// macOS: trust for this account first; the whole Mac only after an explanation
// ---------------------------------------------------------------------------

type Run = (file: string, args: string[]) => Promise<unknown>;
const run: Run = (file, args) => execFileAsync(file, args);

export type StepOutcome = { outcome: 'trusted' | 'cancelled' | 'failed'; detail?: string };

/** macOS says this when the person dismisses its password prompt (or osascript's). */
const CANCELLED = /cancel|\(-128\)|-128\b/i;

/**
 * Trust the certificate for this macOS account only (the user trust domain): no administrator
 * needed; macOS may ask for the account's own password. Steps, each forgiving what it can:
 *  1. put the certificate in the login keychain (no password); one already there is fine;
 *  2. mark it trusted for TLS in this account's trust settings;
 *  3. whatever step 2 said, ask the trust store: an earlier run (or this one, before an error)
 *     may already have done it.
 * A dismissed password prompt is "cancelled": the person said no, which must never escalate to
 * asking for an administrator.
 */
export async function trustForThisUser (certPath: string, deps: { run?: Run; isTrusted?: (p: string) => Promise<boolean>; log?: (m: string) => void } = {}): Promise<StepOutcome> {
  const exec = deps.run ?? run;
  const trusted = deps.isTrusted ?? isCertTrusted;
  const log = deps.log ?? certLog;
  const login = path.join(os.homedir(), 'Library/Keychains/login.keychain-db');
  try {
    await exec('security', ['add-certificates', '-k', login, certPath]);
  } catch (error) {
    const detail = runError(error);
    if (!/already in|already exists|duplicate|-25299/i.test(detail)) log(`[cert] adding to the login keychain failed: ${detail}`);
  }
  try {
    await exec('security', ['add-trusted-cert', '-r', 'trustRoot', '-p', 'ssl', '-k', login, certPath]);
    log('[cert] trusted for this account');
    return { outcome: 'trusted' };
  } catch (error) {
    const detail = runError(error);
    if (CANCELLED.test(detail)) { log(`[cert] trusting for this account: the person cancelled (${detail})`); return { outcome: 'cancelled', detail }; }
    if (await trusted(certPath)) { log(`[cert] trusting for this account reported an error, but it is trusted: ${detail}`); return { outcome: 'trusted' }; }
    log(`[cert] trusting for this account failed: ${detail}`);
    return { outcome: 'failed', detail };
  }
}

/**
 * Trust the certificate for every account on this Mac (the admin trust domain): macOS asks for an
 * administrator itself. Run as this user, not through an administrator osascript: macOS refuses
 * trust-setting changes from that context ("no user interaction was possible").
 */
export async function trustForThisMac (certPath: string, deps: { run?: Run; log?: (m: string) => void } = {}): Promise<StepOutcome> {
  const exec = deps.run ?? run;
  const log = deps.log ?? certLog;
  try {
    // An argument list, not a shell string: nothing in certPath can break out of it.
    await exec('security', ['add-trusted-cert', '-d', '-r', 'trustRoot', '-p', 'ssl', certPath]);
    log('[cert] trusted for this Mac (administrator)');
    return { outcome: 'trusted' };
  } catch (error) {
    const detail = runError(error);
    if (CANCELLED.test(detail)) { log(`[cert] trusting for this Mac: the person cancelled (${detail})`); return { outcome: 'cancelled', detail }; }
    log(`[cert] trusting for this Mac failed: ${detail}`);
    return { outcome: 'failed', detail };
  }
}

/** What the explanatory sheet is for: the first ask (this account), or the administrator step. */
export type CertAskKind = 'account' | 'admin';

/**
 * The in-app sheet (CertTrustSheet in the page), when the page has one mounted: it explains
 * first, and its button leads to macOS's own prompt. The page registers on 'cert-ui:ready';
 * until it does (still opening, or locked) we wait a while, then fall back to a native dialog
 * with the same words.
 */
let certUi: { sender: Electron.WebContents } | null = null;
/** whether the app wires the sheet at all (tests and early failures don't): only then is it worth waiting for */
let certUiWired = false;
const certAnswers = new Map<number, (yes: boolean) => void>();
let certAskId = 0;
const UI_WAIT_MS = 120_000;

export function registerCertTrustUi (ipcMain: Pick<Electron.IpcMain, 'handle'>, isTrusted: (event: Electron.IpcMainInvokeEvent) => boolean = () => true): void {
  certUiWired = true;
  // Only the main window's top frame (main.ts passes the check) may be the sheet that explains the ask.
  ipcMain.handle('cert-ui:ready', (event) => { if (!isTrusted(event)) return false; certUi = { sender: event.sender }; return true; });
  ipcMain.handle('cert-ui:answer', (event, args: unknown) => {
    const { id, yes } = (args ?? {}) as { id?: unknown; yes?: unknown };
    if (!certUi || event.sender !== certUi.sender || typeof id !== 'number') return false;
    const resolve = certAnswers.get(id);
    certAnswers.delete(id);
    resolve?.(yes === true);
    return true;
  });
}

async function askCertUi (kind: CertAskKind): Promise<boolean | null> {
  const started = Date.now();
  while (certUiWired && (!certUi || certUi.sender.isDestroyed()) && Date.now() - started < UI_WAIT_MS) await new Promise(r => setTimeout(r, 500));
  if (!certUi || certUi.sender.isDestroyed()) return null;
  const id = ++certAskId;
  return await new Promise<boolean>(resolve => {
    certAnswers.set(id, resolve);
    certUi!.sender.send('cert-ui:ask', { id, kind });
  });
}

const MAC_TEXT: Record<CertAskKind, { message: string; detail: string; yes: string }> = {
  account: {
    message: 'Allow secure connections',
    detail: 'Some apps need a secure link to your wallet on this Mac.\n\n'
      + '✓ Only works on this computer\n✓ Can\'t be used for any website\n✓ Remove it anytime in Keychain Access\n\n'
      + 'macOS will ask for your password.',
    yes: 'Allow',
  },
  admin: {
    message: 'Allow for this Mac',
    detail: 'Your account couldn\'t allow it on its own, so this needs an administrator.\n\n'
      + '✓ Only works on this computer\n✓ Can\'t be used for any website\n✓ Your password goes to macOS, never to BSV Browser\n\n'
      + 'macOS will ask for an administrator password.',
    yes: 'Continue',
  },
};

async function askMac (kind: CertAskKind, parentWindow?: BrowserWindow | null): Promise<boolean> {
  const inApp = await askCertUi(kind);
  if (inApp !== null) return inApp;
  const text = MAC_TEXT[kind];
  const { response } = await showDialog(parentWindow, { type: 'info', title: 'Trust certificate', message: text.message, detail: text.detail, buttons: [text.yes, 'Not now'], defaultId: 0, cancelId: 1 });
  return response === 0;
}

export async function installOnMac (certPath: string, parentWindow?: BrowserWindow | null): Promise<InstallOutcome> {
  if (!(await askMac('account', parentWindow))) return 'declined';
  const user = await trustForThisUser(certPath);
  if (user.outcome === 'trusted') return 'installed';
  if (user.outcome === 'cancelled') return 'declined';
  // This account couldn't: explain, and only on the person's say-so ask for an administrator.
  if (!(await askMac('admin', parentWindow))) return 'declined';
  const mac = await trustForThisMac(certPath);
  if (mac.outcome === 'trusted') return 'installed';
  if (mac.outcome === 'cancelled') return 'declined';
  await showDialog(parentWindow, {
    type: 'error', title: 'Certificate not installed', message: "BSV Browser couldn't install its certificate.",
    detail: `Trust the certificate yourself in Keychain Access. It's saved at:\n${certPath}\n\nError: ${mac.detail ?? ''}`,
    buttons: ['Close'],
  });
  return 'failed';
}

/**
 * Prompts user to trust the certificate if not already trusted.
 *
 * Pass the main window so the prompt can wait for it and parent itself to it.
 * Without that, the prompt appears before the app does on a cold start.
 */
export async function ensureCertTrusted(
  certPath: string,
  parentWindow?: BrowserWindow | null
): Promise<void> {
  // Ask a real client first. If the endpoint already works there is nothing to
  // fix, whatever any certificate store happens to say.
  const accepted = await isCertAcceptedByClients();
  if (accepted === true) {
    console.log('Certificate accepted by the network stack, nothing to do');
    return;
  }

  // Inconclusive probe (bridge not reachable yet) falls back to the store.
  const trusted = accepted === null ? await isCertTrusted(certPath) : false;

  if (trusted) {
    console.log('Certificate already trusted');
    return;
  }

  // Only wait once we know we actually need to prompt — the common case is
  // already-trusted, and that must stay a silent no-op.
  if (parentWindow && !parentWindow.isDestroyed()) {
    await waitForWindowVisible(parentWindow);
    if (parentWindow.isDestroyed()) {
      console.log('Main window closed before the certificate prompt could be shown');
      return;
    }
  }

  console.log('Certificate not trusted, attempting to install...');
  const outcome = await installCertificate(certPath, parentWindow);

  // 'declined' is the user's call and needs no follow-up; 'failed' already
  // showed its own error. Only an attempted install is worth verifying.
  if (outcome !== 'installed') {
    return;
  }

  // Verify against a real client again, not just the store. On managed Windows
  // machines the two can disagree: the certificate is genuinely in the store
  // and genuinely not honoured.
  //
  // On macOS they also disagree, but the other way around. Chromium loads
  // keychain trust at process start and does not pick up an add-trusted-cert
  // that just ran in this same process. The probe then returns
  // ERR_CERT_AUTHORITY_INVALID even though `security verify-cert` succeeds
  // and a fresh process accepts the endpoint. Treat a verified store as
  // success everywhere except Windows, where that combination is the policy
  // case the warning exists for.
  const nowAccepted = await isCertAcceptedByClients();
  if (nowAccepted === true) {
    console.log('Certificate successfully installed and verified');
    return;
  }

  if (await isCertTrusted(certPath)) {
    if (nowAccepted === false && process.platform === 'win32') {
      console.log('Certificate install reported success but verification failed');
      await explainVerificationFailure(certPath, parentWindow);
      return;
    }
    console.log(
      nowAccepted === null
        ? 'Certificate installed; endpoint not reachable to confirm end to end'
        : 'Certificate installed; network stack will honour it after restart'
    );
    return;
  }

  console.log('Certificate install reported success but verification failed');
  await explainVerificationFailure(certPath, parentWindow);
}

/**
 * Tells the user why a certificate that installed cleanly still is not trusted.
 *
 * Without this the app looks like it silently did nothing: the install succeeds,
 * the prompt disappears, and connectivity stays broken with no explanation. The
 * usual cause on a corporate or university machine is a policy that forbids
 * user-installed root CAs from being used for validation, which no amount of
 * retrying will overcome — it needs an administrator.
 */
async function explainVerificationFailure(
  certPath: string,
  parentWindow?: BrowserWindow | null
): Promise<void> {
  const policyRestricted = process.platform === 'win32' && await hasUserRootRestrictionPolicy();

  const detail = policyRestricted
    ? 'The certificate is installed, but a policy on this device blocks '
      + 'root certificates that users install themselves, so Windows ignores it.\n\n'
      + 'Ask your administrator to deploy the certificate for you, or to allow '
      + 'user-installed root certificates.\n\n'
      + `Certificate location: ${certPath}`
    : 'The certificate is installed, but this computer still rejects the secure '
      + 'local connection. Security software or a device management policy '
      + 'usually causes this.\n\n'
      + `Certificate location: ${certPath}`;

  await showDialog(parentWindow, {
    type: 'warning',
    title: 'Certificate not trusted',
    message: "Apps can't connect to your wallet securely",
    detail,
    buttons: ['Close']
  });
}

export interface CertRepairResult { trusted: boolean | null; repaired: boolean }
export interface CertRepairDeps {
  certPath: string | null
  probe: () => Promise<boolean | null>
  ensure: (certPath: string, parent?: BrowserWindow | null) => Promise<void>
  storeCheck: (certPath: string) => Promise<boolean>
}

/**
 * Troubleshoot's certificate step: if clients reject the HTTPS bridge, run the
 * normal trust flow (which may ask for the macOS password) and check again.
 * A verified store counts as trusted: Chromium in this process may not see a
 * trust setting added after it started (see ensureCertTrusted).
 */
/** Concurrent callers share one run, so the user never sees two trust prompts. */
let certRepairInFlight: Promise<CertRepairResult> | null = null

export function checkAndRepairCertTrust(
  parentWindow?: BrowserWindow | null,
  deps: Partial<CertRepairDeps> = {}
): Promise<CertRepairResult> {
  if (!certRepairInFlight) {
    certRepairInFlight = runCertRepair(parentWindow, deps).finally(() => { certRepairInFlight = null })
  }
  return certRepairInFlight
}

async function runCertRepair(
  parentWindow: BrowserWindow | null | undefined,
  deps: Partial<CertRepairDeps>
): Promise<CertRepairResult> {
  const certPath = deps.certPath !== undefined ? deps.certPath : lastCertPath
  const probe = deps.probe ?? isCertAcceptedByClients
  const ensure = deps.ensure ?? ensureCertTrusted
  const storeCheck = deps.storeCheck ?? isCertTrusted
  if (!certPath) return { trusted: null, repaired: false }

  if (await probe() === true) return { trusted: true, repaired: false }
  // Chromium in this process can't see trust added after start; the store is
  // authoritative, so don't prompt again when it already trusts the cert.
  if (await storeCheck(certPath)) return { trusted: true, repaired: false }
  await ensure(certPath, parentWindow ?? null)
  const trusted = (await probe()) === true || await storeCheck(certPath)
  return { trusted, repaired: trusted }
}
