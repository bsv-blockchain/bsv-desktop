// The test bundle is never offered a public update.
const disabled = () => {};
module.exports = {
  initAutoUpdater: disabled,
  checkForUpdates: disabled,
  downloadUpdate: disabled,
  quitAndInstall: disabled,
  getUpdateState: () => ({ status: 'idle' }),
};
