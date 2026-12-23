/**
 * Where real values are, for the privacy promises in the UI. Over the LAN (the
 * only way the app is served on HTTPS) the browser and the host both hold them,
 * so "this machine" would be false.
 */
export const OVER_LAN = globalThis.location?.protocol === 'https:';
export const YOUR_DEVICE = OVER_LAN ? 'your own devices' : 'this device';
