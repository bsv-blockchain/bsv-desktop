import { toast } from './lib/utils/toast';
// Electron native handlers that wrap the IPC calls
export async function isFocused(): Promise<boolean> {
  return window.electronAPI.isFocused();
}

export async function onFocusRequested(): Promise<void> {
  return window.electronAPI.requestFocus();
}

export async function onFocusRelinquished(): Promise<void> {
  return window.electronAPI.relinquishFocus();
}

/**
 * Saves a file the way a desktop app should: a Save dialog (so you choose where, and see that it
 * happened), then a toast naming where it went. Cancelling is quiet and returns false; a failure
 * says so. Recovery files hold secrets, so they are never dropped silently into Downloads.
 */
export async function onDownloadFile(fileData: Blob, fileName: string): Promise<boolean> {
  try {
    const content = Array.from(new Uint8Array(await fileData.arrayBuffer()));
    const result = await window.electronAPI.saveFile(fileName, content);
    if (result.success) { toast.success(`Saved “${(result.path || fileName).split(/[\\/]/).pop()}”`); return true }
    if (!result.canceled) toast.error("Couldn't save the file. Try another folder.");
    return false;
  } catch (error) {
    console.error('Save failed:', error);
    toast.error("Couldn't save the file. Try another folder.");
    return false;
  }
}

// Export bundled functions for UserInterface
export const electronFunctions = {
  isFocused,
  onFocusRequested,
  onFocusRelinquished,
  onDownloadFile,
};
