// Google Drive integration, entirely client-side.
//
// Auth: OAuth 2.0 authorization code flow with PKCE in a popup (default), or the Google
// Identity Services token model (VITE_GOOGLE_AUTH_MODE=gis). Scope is drive.file only, so the
// app can see files the user picks in the Picker or files the app created, nothing else.
// Tokens live in sessionStorage (cleared when the tab closes) and are never sent anywhere but
// Google. No refresh tokens are requested; when the access token expires the user re-consents
// with one click (usually silent).

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
const API_KEY = import.meta.env.VITE_GOOGLE_API_KEY as string | undefined;
const APP_ID = import.meta.env.VITE_GOOGLE_APP_ID as string | undefined;
const AUTH_MODE = ((import.meta.env.VITE_GOOGLE_AUTH_MODE as string | undefined) || 'pkce').toLowerCase();
const CLIENT_SECRET = import.meta.env.VITE_GOOGLE_CLIENT_SECRET as string | undefined;

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const TOKEN_KEY = 'pq-google-token';

interface StoredToken {
  accessToken: string;
  expiresAt: number;
  email?: string;
}

export const driveConfigured = () => !!CLIENT_ID && !!API_KEY;
export const driveAvailable = () => driveConfigured() && typeof window !== 'undefined' && !('__TAURI_INTERNALS__' in window);

function readToken(): StoredToken | null {
  try {
    const t = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null') as StoredToken | null;
    return t && t.expiresAt > Date.now() + 60_000 ? t : null;
  } catch {
    return null;
  }
}

function writeToken(t: StoredToken | null) {
  if (t) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(t));
  else sessionStorage.removeItem(TOKEN_KEY);
  listeners.forEach((fn) => fn(t));
}

const listeners = new Set<(t: StoredToken | null) => void>();
export function onAuthChange(fn: (t: StoredToken | null) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export const currentAuth = () => readToken();

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`Could not load ${src}. Are you offline?`));
    document.head.appendChild(s);
  });
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

async function pkceAuthorize(interactive: boolean, loginHint?: string): Promise<StoredToken> {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const redirectUri = new URL('oauth-callback.html', window.location.href).href.split('?')[0];
  const params = new URLSearchParams({
    client_id: CLIENT_ID!,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: `${DRIVE_SCOPE} openid email`,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    include_granted_scopes: 'true',
    prompt: interactive ? 'consent' : 'none',
  });
  if (loginHint) params.set('login_hint', loginHint);
  const popup = window.open(`https://accounts.google.com/o/oauth2/v2/auth?${params}`, 'pq-google-auth', 'width=500,height=650');
  if (!popup) throw new Error('The sign-in popup was blocked. Allow popups for this site and try again.');

  const code = await new Promise<string>((resolve, reject) => {
    const timer = setInterval(() => {
      if (popup.closed) {
        cleanup();
        reject(new Error('Sign-in was cancelled.'));
      }
    }, 500);
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || ev.data?.source !== 'pq-oauth') return;
      cleanup();
      popup.close();
      if (ev.data.state !== state) return reject(new Error('OAuth state mismatch; sign-in aborted.'));
      if (ev.data.error) return reject(new Error(ev.data.error === 'access_denied' ? 'Access was denied.' : `Google sign-in error: ${ev.data.error}`));
      resolve(ev.data.code);
    };
    const cleanup = () => {
      clearInterval(timer);
      window.removeEventListener('message', onMsg);
    };
    window.addEventListener('message', onMsg);
  });

  const body = new URLSearchParams({ client_id: CLIENT_ID!, code, code_verifier: verifier, grant_type: 'authorization_code', redirect_uri: redirectUri });
  if (CLIENT_SECRET) body.set('client_secret', CLIENT_SECRET);
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error_description || json.error || 'Token exchange failed.');
  let email: string | undefined;
  try {
    email = JSON.parse(atob(json.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email;
  } catch {
    /* no id token */
  }
  return { accessToken: json.access_token, expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000, email };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const google: any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const gapi: any;

async function gisAuthorize(interactive: boolean, loginHint?: string): Promise<StoredToken> {
  await loadScript('https://accounts.google.com/gsi/client');
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: DRIVE_SCOPE,
      login_hint: loginHint,
      callback: (r: { access_token?: string; expires_in?: number; error?: string }) => {
        if (r.error || !r.access_token) reject(new Error(r.error || 'Authorization failed.'));
        else resolve({ accessToken: r.access_token, expiresAt: Date.now() + (r.expires_in ?? 3600) * 1000, email: loginHint });
      },
      error_callback: (e: { type?: string }) => reject(new Error(e?.type === 'popup_closed' ? 'Sign-in was cancelled.' : 'Sign-in failed.')),
    });
    client.requestAccessToken({ prompt: interactive ? 'consent' : '' });
  });
}

let lastEmail: string | undefined;

/** Valid access token, signing in (or silently re-authorizing after expiry) as needed. */
export async function getAccessToken(): Promise<string> {
  if (!driveConfigured()) throw new Error('Google Drive is not configured for this build. See README.');
  const t = readToken();
  if (t) return t.accessToken;
  const authorize = AUTH_MODE === 'gis' ? gisAuthorize : pkceAuthorize;
  let tok: StoredToken;
  try {
    // Expired session with a known account: try a quiet re-authorization first.
    tok = lastEmail ? await authorize(false, lastEmail) : await authorize(true);
  } catch (e) {
    if (!lastEmail) throw e;
    tok = await authorize(true, lastEmail);
  }
  lastEmail = tok.email ?? lastEmail;
  writeToken(tok);
  return tok.accessToken;
}

export async function signOut() {
  const t = readToken();
  writeToken(null);
  lastEmail = undefined;
  if (t) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: t.accessToken }),
      });
    } catch {
      /* offline: the token simply expires */
    }
  }
}

async function driveFetch(url: string, init: RequestInit = {}, retry = true): Promise<Response> {
  const token = await getAccessToken();
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  if (res.status === 401 && retry) {
    writeToken(null); // expired or revoked: re-authorize once
    return driveFetch(url, init, false);
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error?.message ?? msg;
    } catch {
      /* not JSON */
    }
    throw new Error(`Google Drive: ${msg}`);
  }
  return res;
}

export interface PickedFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
}

/** Open the Google Picker for model files. Resolves with the picked files (empty if cancelled). */
export async function pickModelFiles(): Promise<PickedFile[]> {
  const token = await getAccessToken();
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise<void>((resolve, reject) => gapi.load('picker', { callback: resolve, onerror: () => reject(new Error('Could not load Google Picker.')) }));
  return new Promise((resolve) => {
    const view = new google.picker.DocsView(google.picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false)
      .setMode(google.picker.DocsViewMode.LIST);
    const builder = new google.picker.PickerBuilder()
      .addView(view)
      .enableFeature(google.picker.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(token)
      .setDeveloperKey(API_KEY)
      .setTitle('Choose STL, 3MF, OBJ or STEP files')
      .setCallback((data: { action: string; docs?: { id: string; name: string; mimeType: string; sizeBytes?: number }[] }) => {
        if (data.action === google.picker.Action.PICKED)
          resolve((data.docs ?? []).map((d) => ({ id: d.id, name: d.name, mimeType: d.mimeType, sizeBytes: d.sizeBytes })));
        else if (data.action === google.picker.Action.CANCEL) resolve([]);
      });
    if (APP_ID) builder.setAppId(APP_ID);
    builder.setOrigin(window.location.origin);
    builder.build().setVisible(true);
  });
}

export async function downloadFile(id: string): Promise<ArrayBuffer> {
  const res = await driveFetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`);
  return res.arrayBuffer();
}

/** Upload a file the app created (drive.file grants access to it). Returns the web link. */
export async function uploadFile(name: string, blob: Blob, mimeType: string): Promise<string> {
  const meta = { name, mimeType };
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob);
  const res = await driveFetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method: 'POST', body: form });
  const json = await res.json();
  return json.webViewLink as string;
}
