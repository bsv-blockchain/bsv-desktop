/** Electron's hook runs before app/uninstaller/installer updater hashes. */
const { execFileSync } = require('node:child_process');
const path = require('node:path');

function signingPlan(configuration, env = process.env) {
  const file = configuration.path;
  if (typeof file !== 'string' || !file || /[\r\n]/.test(file)) throw new Error('Expected one Windows signing path');
  if (env.WIN_SIGNING_MODE === 'unsigned') {
    if (env.CI && !/^refs\/heads\/test-build\//.test(env.GITHUB_REF || '')) {
      throw new Error('Unsigned Windows mode is restricted to internal test-build branches');
    }
    return undefined;
  }
  if (env.WIN_SIGNING_MODE !== 'azure') throw new Error('Explicit Azure or unsigned internal QA signing mode is required');
  if (env.CI && (env.GITHUB_REF !== 'refs/heads/master' ||
      !/^[0-9a-f]{40}$/.test(env.RELEASE_QUALIFIED_SHA || '') || env.RELEASE_QUALIFIED_SHA !== env.GITHUB_SHA)) {
    throw new Error('Azure signing requires the exact internally qualified master commit');
  }
  return ['-NoLogo', '-NoProfile', '-NonInteractive', '-File',
    path.join(__dirname, '..', 'scripts', 'azure-sign-file.ps1'), '-File', file];
}

exports.signingPlan = signingPlan;
exports.default = async function sign(configuration) {
  const args = signingPlan(configuration);
  if (args === undefined) return;
  execFileSync('pwsh', args, { stdio: 'inherit' });
};
