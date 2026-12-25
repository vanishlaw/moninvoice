import {
  AuthError,
  CacheLookupPolicy,
  InteractionRequiredAuthError,
  PublicClientApplication,
  type AccountInfo,
} from '@azure/msal-browser';
import { config } from '../../config';

const SCOPES = ['User.Read', 'Files.ReadWrite'];
const USER_KEY = 'moninvoice.user';
const AUTO_SIGN_IN_KEY = 'moninvoice.autoSignIn';

export type Access = 'setup' | 'signed-out' | 'denied' | 'ready';

/** Thrown when Microsoft needs a visit to its sign-in page. */
export class SignInNeeded extends Error {}

/** Thrown when the signed-in account is not on the allowed list. */
export class AccessDenied extends Error {}

/** The last account whose user name Microsoft Graph confirmed. */
interface KnownUser {
  accountId: string;
  upn: string;
}

let msal: PublicClientApplication;
export let signInError = '';

function knownUser(): KnownUser | undefined {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

function account(): AccountInfo | undefined {
  return msal.getActiveAccount() ?? msal.getAllAccounts()[0];
}

/** Null when nobody has signed in on this device. */
export function currentUpn(): string | null {
  const known = knownUser();
  const current = account();
  if (!current) return known?.upn ?? null;
  return known?.accountId === current.homeAccountId ? known.upn : current.username;
}

const isAllowed = (upn: string) =>
  config.allowedUsers.some((user) => user.toLowerCase() === upn.toLowerCase());

export function access(): Access {
  if (isUnconfigured()) return 'setup';
  const upn = currentUpn();
  if (!upn) return 'signed-out';
  return isAllowed(upn) ? 'ready' : 'denied';
}

const isUnconfigured = () =>
  config.clientId.startsWith('YOUR-') || config.tenantId.startsWith('YOUR-');

export async function initAuth(): Promise<void> {
  if (isUnconfigured()) return;
  msal = new PublicClientApplication({
    auth: {
      clientId: config.clientId,
      authority: `https://login.microsoftonline.com/${config.tenantId}`,
      redirectUri: new URL(import.meta.env.BASE_URL, location.origin).href,
    },
    cache: { cacheLocation: 'localStorage' },
    system: { allowPlatformBroker: false },
  });
  await msal.initialize();
  try {
    const response = await msal.handleRedirectPromise({ navigateToLoginRequestUrl: false });
    if (response) msal.setActiveAccount(response.account);
  } catch (error) {
    console.error('Sign-in failed', error);
    signInError = 'Sign-in did not complete. Please try again.';
  }
}

/** Leaves the page for the Microsoft sign-in page. */
export async function signIn(options: { chooseAccount?: boolean } = {}): Promise<void> {
  await msal.loginRedirect({
    scopes: SCOPES,
    ...(options.chooseAccount
      ? { prompt: 'select_account' }
      : { loginHint: currentUpn() ?? undefined }),
  });
}

/**
 * Microsoft ends a browser app's token after 24 hours, whatever the app does.
 * The user is normally still signed in at Microsoft, so a quick round trip
 * renews it without typing anything. Tried once, so it can't loop.
 */
export async function trySignInAutomatically(): Promise<boolean> {
  if (sessionStorage.getItem(AUTO_SIGN_IN_KEY)) return false;
  sessionStorage.setItem(AUTO_SIGN_IN_KEY, '1');
  await signIn();
  return true;
}

export async function getToken(options: { forceRefresh?: boolean } = {}): Promise<string> {
  const current = account();
  if (!current) throw new SignInNeeded();
  try {
    const response = await msal.acquireTokenSilent({
      scopes: SCOPES,
      account: current,
      cacheLookupPolicy: options.forceRefresh
        ? CacheLookupPolicy.RefreshToken
        : CacheLookupPolicy.AccessTokenAndRefreshToken,
    });
    sessionStorage.removeItem(AUTO_SIGN_IN_KEY);
    return response.accessToken;
  } catch (error) {
    // Microsoft reports an expired or revoked refresh token as invalid_grant.
    const expired = error instanceof AuthError && error.errorCode === 'invalid_grant';
    if (expired || error instanceof InteractionRequiredAuthError) throw new SignInNeeded();
    throw error;
  }
}

/** Confirms the user name with Microsoft Graph, once per account. */
export async function verifyUser(fetchUpn: () => Promise<string>): Promise<void> {
  const current = account();
  if (!current) throw new SignInNeeded();
  if (knownUser()?.accountId !== current.homeAccountId) {
    const known: KnownUser = { accountId: current.homeAccountId, upn: await fetchUpn() };
    localStorage.setItem(USER_KEY, JSON.stringify(known));
  }
  if (access() !== 'ready') throw new AccessDenied();
}
