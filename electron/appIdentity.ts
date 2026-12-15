/**
 * The app's internal name, kept fixed whatever it's called on screen.
 *
 * People see "BSV Browser" (build.productName: the .app, Dock, Start menu, installers). Electron's
 * `app.name`, though, decides where the wallet lives: the data folder (~/Library/Application
 * Support/<name>, %APPDATA%\<name>, ~/.config/<name>) and the "<name> Safe Storage" keychain entry
 * that encrypts the vault and Touch ID key. It comes from package.json `name`, so it has always
 * been "bsv-desktop-electron"; if it ever changed, existing installs would open an empty wallet.
 *
 * Imported first in main.ts, before anything reads a path.
 */
import { app } from 'electron';

export const INTERNAL_APP_NAME = 'bsv-desktop-electron';

if (app.getName() !== INTERNAL_APP_NAME) app.setName(INTERNAL_APP_NAME);
