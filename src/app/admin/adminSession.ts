import { AdminSessionResponseSchema, type Session } from '../../shared/schemas';
import { syncAdminDraftSession } from './useAdminDraft';

// A successful refresh replaces one shared HttpOnly cookie. Wait for the
// previous tab's response before issuing the next refresh or logging out.
async function sessionRequest(action: 'session' | 'logout') {
  let sent = false;
  const send = () => {
    sent = true;
    return fetch('/api/v1/admin/' + action, {
      credentials: 'same-origin', method: action === 'session' ? 'GET' : 'POST',
    });
  };
  try {
    if (navigator.locks) return await navigator.locks.request('cadrora-admin-session', send);
  } catch (error) {
    // Storage policies can deny access to Web Locks. Never repeat a request
    // that actually started and failed due to a transport error.
    if (sent) throw error;
  }
  const response = await send();
  if (action !== 'session' || response.status !== 401) return response;
  // Without locks another tab may be receiving the rotated cookie. Confirm
  // the denial once against the Worker before throwing away this tab's draft.
  await new Promise((resolve) => window.setTimeout(resolve, 250));
  return send();
}

export async function getSession(): Promise<Session | null> {
  const response = await sessionRequest('session');
  if (response.status === 401) {
    syncAdminDraftSession(null);
    return null;
  }
  if (!response.ok) throw new Error(`Session returned ${response.status}`);
  const session = AdminSessionResponseSchema.parse(await response.json());
  syncAdminDraftSession(`${session.id}:${session.subject}:${session.access}`);
  return session;
}

export function logoutSession() {
  return sessionRequest('logout');
}
