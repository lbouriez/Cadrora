import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { ServiceIdSchema } from '../../shared/schemas/services';
import type { ServiceCard } from '../../shared/schemas/services';

export function sessionFromQuery(params: URLSearchParams) {
  const ids = params.getAll('session');
  return ids.length === 1 ? ServiceIdSchema.safeParse(ids[0]).data : undefined;
}

/** Only opening a detail creates history. A shared link has no known parent,
 * so closing it removes only its own query parameter in the current entry. */
export function useSessionDetails(cards: readonly ServiceCard[]) {
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const id = sessionFromQuery(params);
  const card = cards.find(item => item.id === id);
  const selectedId = card?.id;
  const previous = useRef<string | undefined>(undefined);

  useEffect(() => {
    // A pop from Contact or a shared URL has no opener in the modal's focus
    // stack. Restore the current trigger by ID after the app is interactive.
    const closed = previous.current;
    previous.current = selectedId;
    if (!closed || selectedId) return;
    const trigger = document.querySelector<HTMLElement>(`[data-session-trigger="${closed}"]`);
    (trigger ?? document.getElementById('public-content'))?.focus();
  }, [selectedId]);

  const open = (session: string) => {
    params.set('session', session);
    void navigate({ search: params.toString(), hash: location.hash }, { state: { sessionDialog: session } });
  };
  const close = () => {
    const state: unknown = location.state;
    if (state && typeof state === 'object' && 'sessionDialog' in state && state.sessionDialog === id) {
      void navigate(-1);
      return;
    }
    params.delete('session');
    void navigate({ search: params.toString(), hash: location.hash }, { replace: true });
  };

  return { card: card ?? null, open, close };
}
