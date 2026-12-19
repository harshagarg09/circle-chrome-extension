/**
 * Is this script still connected to the extension? After Circle is reloaded or updated,
 * scripts already running in open tabs lose their connection: every chrome.* call throws
 * "Extension context invalidated", while plain page code keeps working. Those scripts
 * must step aside for the fresh copy the background injects.
 */
export function extensionAlive(): boolean {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}
