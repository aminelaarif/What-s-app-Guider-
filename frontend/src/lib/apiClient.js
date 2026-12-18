// Every request to the backend goes through here.
//  - Sends cookies (the session) and JSON.
//  - Adds the X-CSRF-Token header to requests that change data.
//  - Turns error responses into ApiError, with field details for forms.
//  - Tells the app when the session has expired (401), so it can show the login page.

let csrfToken = null;
let onUnauthorized = () => {};

export function setCsrfToken(token) {
  csrfToken = token;
}

export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details ?? [];
  }

  // { email: 'Enter a valid email address.', ... } for showing errors next to fields.
  fieldErrors() {
    return Object.fromEntries(this.details.map((d) => [d.path, d.message]));
  }
}

export async function api(path, { method = 'GET', body, signal, headers: extraHeaders } = {}) {
  const headers = { Accept: 'application/json', ...extraHeaders };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && csrfToken) headers['X-CSRF-Token'] = csrfToken;

  let res;
  try {
    res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
      signal,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'NETWORK_ERROR', 'errorNetwork');
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const error = data?.error ?? {};
    // A 401 on /auth/me just means "not logged in"; anywhere else the session expired.
    if (res.status === 401 && path !== '/auth/me' && path !== '/auth/login') onUnauthorized();
    throw new ApiError(res.status, error.code ?? 'UNKNOWN', error.message ?? 'errorGeneric', error.details);
  }
  return data;
}
