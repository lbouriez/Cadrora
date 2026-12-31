import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AdminSelectionUpdateSchema, SelectionUpdateSchema, SharedSelectionSchema,
  type SharedSelection, type SelectionUpdate, type AdminSelectionUpdate,
} from '../../shared/schemas/selection';
import { apiFetch } from '../apiFetch';
import './resources';
import './selection.css';

type Side = 'admin' | 'guest';
type Change = SelectionUpdate | AdminSelectionUpdate;

async function transfer(side: Side, id: string, change?: Change, historicalVersion?: number) {
  const prefix = side === 'admin' ? '/api/v1/admin' : '/api/v1';
  const suffix = historicalVersion ? '?version=' + historicalVersion : '';
  const url = prefix + '/galleries/' + encodeURIComponent(id) + '/selection' + suffix;
  const schema = side === 'admin' ? AdminSelectionUpdateSchema : SelectionUpdateSchema;
  const response = await apiFetch(url, {
    cache: 'no-store', credentials: 'same-origin',
    ...(change ? {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(schema.parse(change)),
    } : {}),
  });
  if (!response.ok) throw new Error(response.status === 409 ? 'conflict' : 'unavailable');
  return SharedSelectionSchema.parse(await response.json());
}

export function selectionFence(board: SharedSelection) {
  return { revision: board.revision, eventRevision: board.eventRevision };
}

export function useSelection(side: Side, id: string, enabled = true) {
  const client = useQueryClient();
  const key = [side === 'admin' ? 'admin-selection' : 'guest-selection', id];
  const query = useQuery({
    queryKey: key, queryFn: () => transfer(side, id), enabled, gcTime: 0,
    retry: false, refetchOnWindowFocus: false,
  });
  const refreshPhotos = () => {
    const targets = side === 'admin'
      ? [['admin-event', id], ['admin-favorites', id], ['admin-events'], ['admin-selection-history', id]]
      : [['public-event', id], ['public-photos', id]];
    for (const queryKey of targets) void client.invalidateQueries({ queryKey });
  };
  const change = useMutation({
    mutationFn: (input: Change) => transfer(side, id, input),
    retry: false,
    onSuccess: (board) => {
      client.setQueryData(key, board);
      if (side === 'admin') refreshPhotos();
    },
  });
  const refresh = () => {
    change.reset();
    void query.refetch();
    refreshPhotos();
  };
  return {
    board: enabled && !query.isError ? query.data : undefined,
    change: change.mutate,
    refresh,
    busy: query.isFetching || change.isPending,
    conflict: change.error?.message === 'conflict',
    failed: query.isError || change.isError,
  };
}

export type SelectionControls = ReturnType<typeof useSelection>;

export function useSelectionHistory(id: string, version: number | null) {
  return useQuery({
    queryKey: ['admin-selection-history', id, version],
    queryFn: () => transfer('admin', id, undefined, version ?? undefined),
    enabled: version !== null, gcTime: 0, retry: false,
  });
}
