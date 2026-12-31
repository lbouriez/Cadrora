// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getSession, logoutSession } from '../../../src/app/admin/adminSession';
import { clearAdminDrafts, useAdminDraft } from '../../../src/app/admin/useAdminDraft';

const session = {
  id: 'login-1', authMode: 'password', subject: 'admin', access: 'manage', revokedAt: null,
  createdAt: '2030-01-01T10:00:00Z', expiresAt: '2030-01-01T18:00:00Z',
};

afterEach(() => { cleanup(); clearAdminDrafts(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('admin cookie rotation across tabs', () => {
  it('serializes both renewals and explicit logout behind the same origin lock', async () => {
    let queue: Promise<unknown> = Promise.resolve();
    const request = vi.fn((_name: string, run: () => Promise<Response>) => {
      const result = queue.then(run);
      queue = result;
      return result;
    });
    vi.stubGlobal('navigator', { locks: { request } });
    let release!: (value: Response) => void;
    const first = new Promise<Response>((resolve) => { release = resolve; });
    const fetcher = vi.fn<typeof fetch>().mockReturnValueOnce(first).mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetcher);
    const requests = [getSession(), getSession(), logoutSession()] as const;
    await Promise.resolve();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(request.mock.calls.map(([name]) => name)).toEqual(Array(3).fill('cadrora-admin-session'));
    release(Response.json(session));
    const [one, two, logout] = await Promise.all(requests);
    expect([one, two]).toEqual([session, session]);
    expect(logout.status).toBe(204);
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/admin/session', '/api/v1/admin/session', '/api/v1/admin/logout',
    ]);
  });

  it.each([false, true])('confirms a refusal if locks are absent or denied (denied=%s)', async (denied) => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', denied ? { locks: { request: () => Promise.reject(new Error('Unavailable')) } } : {});
    const refusal = () => new Response(null, { status: 401 });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(refusal()).mockResolvedValueOnce(Response.json(session))
      .mockResolvedValueOnce(refusal()).mockResolvedValueOnce(refusal());
    vi.stubGlobal('fetch', fetcher);
    await getSession();
    const edit = () => renderHook(() => useAdminDraft('gallery:1', 'Initial'));
    const draft = edit();
    act(() => draft.result.current.setValue('Still editing'));
    draft.unmount();
    const renewal = getSession();
    await vi.runAllTimersAsync();
    expect(await renewal).toEqual(session);
    const restored = edit();
    expect(restored.result.current.value).toBe('Still editing');
    restored.unmount();
    const expired = getSession();
    await vi.runAllTimersAsync();
    expect(await expired).toBeNull();
    expect(edit().result.current.value).toBe('Initial');
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('does not replay a logout on a transport failure', async () => {
    vi.stubGlobal('navigator', { locks: { request: (_name: string, run: () => Promise<Response>) => run() } });
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('Offline'));
    vi.stubGlobal('fetch', fetcher);
    await expect(logoutSession()).rejects.toThrow('Offline');
    expect(fetcher).toHaveBeenCalledOnce();
  });
});
