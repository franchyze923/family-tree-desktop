// Small platform words for the UI. Tauri's webview reports the OS in the user agent.
const ua = typeof navigator === "undefined" ? "" : navigator.userAgent;
export const isWindows = /Windows/i.test(ua);
export const isMac = /Macintosh|Mac OS/i.test(ua);

/** What the system's file browser is called, for button labels. */
export const fileManager = isWindows ? "File Explorer" : isMac ? "Finder" : "the file manager";
