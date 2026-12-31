import type { PublicEvent } from '../../shared/schemas/gallery';
import { useDeadlineClock } from '../useDeadlineClock';

/** A gallery can stay online after its portrait index expires. */
export function useFaceSearchAccess(event?: PublicEvent) {
  const ends = [event?.accessEndsAt, event?.faceSearchExpiresAt].map((iso) => iso ? Date.parse(iso) : null);
  const now = useDeadlineClock(ends);
  return event?.faceSearchEnabled === true && ends.every((end) => end === null || end > now);
}
