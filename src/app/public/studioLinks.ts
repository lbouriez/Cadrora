import { useQuery } from '@tanstack/react-query';

import { contactPhoneHref } from '../../shared/contactPhone';
import { ContactEmailSchema } from '../../shared/schemas/site';
import type { SiteSettings } from '../../shared/schemas/site';
import { getPublicCollections, getPublicServices } from './api';
import { useGalleryDirectory } from './useGalleryDirectory';
import { siteProfile } from './siteProfile';

export const studioLayout = siteProfile.home.layout === 'studio';

/** Empty D1 strings explicitly remove a compiled contact. Never use admin credentials. */
export function publicContact(settings?: SiteSettings, pending = false) {
  // Wait for the first read before offering a compiled value the owner may have cleared.
  const fallback = pending ? null : siteProfile.contact;
  const rawEmail = (settings?.contactEmail ?? fallback?.email)?.trim() || null;
  const phone = (settings?.contactPhone ?? fallback?.phone)?.trim() || null;
  const email = ContactEmailSchema.safeParse(rawEmail).success ? rawEmail : null;
  const phoneHref = contactPhoneHref(phone);
  return {
    email, phone, phoneHref, reachable: Boolean(email || phoneHref),
    address: settings?.contactAddress ?? fallback?.address,
    serviceArea: settings?.serviceArea ?? fallback?.serviceArea,
  };
}

export function showContact(settings?: SiteSettings, pending = false) {
  return publicContact(settings, pending).reachable;
}

/** Optional catalog reads only affect navigation. A failed directory cannot block the site. */
export function useStudioLinks(settings?: SiteSettings, pending = false) {
  const directory = settings?.galleryDirectoryEnabled === true;
  const requiresPortfolio = siteProfile.home.layout !== 'product';
  const collections = useQuery({
    queryKey: ['public-portfolio'], queryFn: getPublicCollections, enabled: requiresPortfolio,
    retry: false, retryOnMount: false, staleTime: 60_000,
  });
  const { publicGalleries, protectedGalleries } = useGalleryDirectory(studioLayout && directory);
  const catalog = useQuery({
    queryKey: ['public-services'], queryFn: getPublicServices, enabled: studioLayout && settings?.sessionsPageEnabled === true,
    retry: false, retryOnMount: false, staleTime: 60_000,
  });
  const work = collections.data?.filter(item => item.published && item.photoCount > 0) ?? [];
  return {
    work, workPending: requiresPortfolio && collections.isPending, about: settings?.aboutEnabled === true,
    contact: showContact(settings, pending),
    portfolio: !requiresPortfolio || work.length > 0,
    galleries: directory && (!studioLayout || Boolean(publicGalleries.length || protectedGalleries.length)),
    sessions: settings?.sessionsPageEnabled === true && (!studioLayout || catalog.isError || Boolean(catalog.data?.some(card => card.enabled))),
  };
}

/** Keep explicit empty button lists. Never repurpose a photographer's label for an unrelated route. */
export function studioActions(
  links: Omit<ReturnType<typeof useStudioLinks>, 'workPending'>, hasHomeSessions: boolean,
  hero: SiteSettings['homeHeroCopy'] | undefined, language: 'fr' | 'en',
  translate: (key: string) => string,
) {
  type Action = { href: string; label: string; variant: 'primary' | 'secondary' };
  const sessions = hasHomeSessions ? '#services' : links.sessions ? '/services' : null;
  if (hero) {
    const enabled: Action[] = [];
    for (const button of hero.buttons) {
      let href: string | null = null;
      switch (button.href) {
        case '/contact': if (links.contact) href = '/contact'; break;
        case '/portfolio': if (links.portfolio) href = '/portfolio'; break;
        case '#galleries':
        case '/galleries': if (links.galleries) href = '/galleries'; break;
        case '/services': href = links.sessions ? '/services' : sessions; break;
        case '#services': href = sessions; break;
      }
      if (href) enabled.push({ href, label: button.labels[language], variant: button.variant });
    }
    if (!hero.buttons.length || enabled.length) return enabled;
  }
  const actions: Action[] = [];
  const story = links.work[0];
  if (story) actions.push({ href: `/portfolio/${story.slug}`, label: translate('gallery.viewStory'), variant: 'primary' });
  if (sessions && (!story || !links.contact)) actions.push({
    href: sessions, label: translate('gallery.studioSessionsAction'), variant: actions.length ? 'secondary' : 'primary',
  });
  if (!actions.length && links.galleries) actions.push({ href: '/galleries', label: translate('gallery.events'), variant: 'primary' });
  if (links.contact) actions.push({
    href: '/contact', label: translate('gallery.contactCalloutAction'), variant: actions.length ? 'secondary' : 'primary',
  });
  if (!actions.length && links.about) actions.push({ href: '/about', label: translate('gallery.about'), variant: 'primary' });
  return actions;
}
