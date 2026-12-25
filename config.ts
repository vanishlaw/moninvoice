/**
 * MonInvoice configuration. This is the only file you should need to edit.
 * None of these values are secrets. Never put a client secret here.
 */
export const config = {
  /** Azure › App registrations › MonInvoice › Application (client) ID */
  clientId: 'YOUR-CLIENT-ID',

  /** Azure › App registrations › MonInvoice › Directory (tenant) ID */
  tenantId: 'YOUR-TENANT-ID',

  /** Microsoft 365 user names (UPN) that may use the app, in lower case. */
  allowedUsers: ['niv@vanishlaw.com'],

  /** Target folder, relative to the root of the signed-in user's OneDrive. */
  folder: 'ניהול/הנהלת חשבונות/חשבוניות לטיפול',

  /**
   * The path the site is served from.
   * GitHub Pages project site: '/moninvoice/'. Custom subdomain: '/'.
   */
  basePath: '/moninvoice/',

  /**
   * Optional. The OneDrive host of the tenant, e.g. 'vanishlaw-my.sharepoint.com'.
   *
   * Microsoft Graph upload sessions send the file to this host and not to
   * graph.microsoft.com, so the Content-Security-Policy has to allow it.
   * Empty: the policy stays limited to login.microsoftonline.com and
   *   graph.microsoft.com, and every file is sent in one request (up to 250 MB).
   * Set: files over 4 MB use createUploadSession with chunks, and the policy
   *   also allows this one host.
   */
  uploadSessionHost: '',
};
