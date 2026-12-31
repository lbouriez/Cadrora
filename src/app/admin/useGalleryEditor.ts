import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import type { Event } from '../../shared/schemas';
import { createEvent, GalleryRevisionConflict, getAdminEvent, updateEvent } from './adminEventsApi';
import { galleryEditorFields, galleryPatch, galleryPayload, reconcileGalleryFields } from './galleryEditorFields';
import type { GalleryFields } from './galleryEditorFields';
import { useAdminDraft } from './useAdminDraft';

/** Reconcile per group and only retry an independent edit once. Passwords are never cached or replayed. */
export function useGalleryEditor(event: Event | undefined, directory: boolean, readOnly: boolean) {
  const client = useQueryClient();
  const latest = galleryEditorFields(event);
  const draft = useAdminDraft(event ? `gallery:edit:${event.id}` : 'gallery:create', latest, !readOnly);
  const [credential, setCredential] = useState<{ value: string; revision: number | undefined }>();
  const password = credential?.value ?? '';
  const setPassword = (value: string) => setCredential(value ? { value, revision: event?.revision } : undefined);
  const { fields, conflicts, acceptServer } = reconcileGalleryFields(draft.saved, draft.value, latest);
  const changedPasswordBase = !!credential && credential.revision !== event?.revision;
  const conflict = conflicts.length > 0 || changedPasswordBase;

  const save = useMutation({
    mutationFn: async () => {
      if (!event) return createEvent(galleryPayload(fields, password, directory));
      const patch = galleryPatch(fields, password, directory, event);
      if (!patch) return event;
      try {
        return await updateEvent(event.id, patch);
      } catch (error) {
        if (!(error instanceof GalleryRevisionConflict)) throw error;
        const current = await client.fetchQuery({
          queryKey: ['admin-event', event.id], queryFn: () => getAdminEvent(event.id), staleTime: 0,
        });
        const merged = reconcileGalleryFields(draft.saved, draft.value, galleryEditorFields(current));
        if (password || merged.conflicts.length) throw error;
        const retry = galleryPatch(merged.fields, '', directory, current);
        return retry ? updateEvent(event.id, retry) : current;
      }
    },
    onSuccess: async (updated) => {
      setPassword('');
      const saved = galleryEditorFields(event ? updated : undefined);
      draft.rebase(saved, saved);
      const keys = [['admin-events'], ['admin-event', updated.id], ['publication-summary', updated.id], ['admin-face-index', updated.id],
        ['public-event'], ['public-photos'], ['protected-gallery-preview'], ['public-events'], ['public-gallery-index']];
      const refresh = Promise.all(keys.map((queryKey) => client.invalidateQueries({ queryKey })));
      // Creation is already confirmed, even if the gallery is outside the first page.
      if (event) await refresh;
    },
  });
  const resolve = (keepLocal: boolean) => {
    setPassword('');
    draft.rebase(latest, keepLocal ? fields : acceptServer);
    save.reset();
  };
  const change = (patch: Partial<GalleryFields>) => {
    draft.rebase(latest, { ...fields, ...patch });
  };
  const unsaved = !readOnly && (JSON.stringify(fields) !== JSON.stringify(latest) || password !== '');
  return { fields, change, password, setPassword, save, unsaved, conflict, conflicts, resolve };
}
