import { useQuery } from '@tanstack/react-query';
import type { UseQueryResult } from '@tanstack/react-query';

import type { SiteSettings } from '../../shared/schemas/site';
import { getPublicServices } from './api';
import { fallbackServices } from './serviceCatalog';
import { siteProfile } from './siteProfile';

/** An outage says nothing about a studio's offers or where they belong. Only
 * the Cadrora product presentation may advertise the packaged examples. */
export function usePublicServiceCatalog(settings: Pick<UseQueryResult<SiteSettings>, 'data' | 'isPending'>) {
  const services = useQuery({ queryFn: getPublicServices, queryKey: ['public-services'], retry: false, staleTime: 60_000 });
  const showcase = siteProfile.id === 'cadrora' && siteProfile.home.layout === 'product';
  const isPending = services.isPending || (services.data === undefined && settings.isPending);
  return {
    cards: services.data ?? (showcase && !isPending ? fallbackServices(settings.data?.enabledServices) : []),
    isPending,
    usingFallback: !isPending && services.data === undefined,
  };
}
