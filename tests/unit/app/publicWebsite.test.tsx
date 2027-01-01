// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { i18n } from '../../../src/app/i18n';
import { ContactPage } from '../../../src/app/public/InfoPage';
import { PrivacyPage } from '../../../src/app/public/InfoPage';
import { ProductFaq, ProductInstallation } from '../../../src/app/public/ProductSections';
import { HomePage } from '../../../src/app/public/HomePage';
import { ServicesPage } from '../../../src/app/public/ShowcasePages';
import { AboutPage } from '../../../src/app/public/AboutPage';
import { PublicEventCards } from '../../../src/app/public/PublicEventCards';
import { installFindResources } from '../../../src/app/public/FindI18n';
import { installPublicResources, publicResources } from '../../../src/app/public/i18n';

const runtimeSettings = {
  siteName: 'Studio', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
  contactEmail: null, contactPhone: null, contactAddress: null, serviceArea: null,
  map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
  enabledServices: ['wedding'], analyticsMeasurementId: null, themeMode: 'both',
  homeGalleries: { enabled: true, limit: 6 },
  updatedAt: '2026-09-26T00:00:00.000Z',
};

function publicGallery(id: string, title: string, startsAt: string, createdAt: string) {
  return {
    id, slug: id, title, description: null, service: null, startsAt, timezone: 'America/Toronto',
    coverPhotoId: null, visibility: 'published' as const, access: 'public' as const, allowDownloads: false,
    faceSearchEnabled: false, nearbySearchEnabled: false, showPhotoMetadata: false,
    retouchSelectionEnabled: false, retentionDays: null, revision: 1,
    createdAt, updatedAt: createdAt, coverPhotoUrl: null,
  };
}

beforeAll(() => {
  installPublicResources(i18n);
  installFindResources(i18n);
});

beforeEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage('fr');
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function renderPage(page: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>,
  );
}

// jsdom does not download images. Complete the display layer explicitly before
// asserting controls that the real browser exposes only with the finished hero.
async function completeHomePhoto() {
  await waitFor(() => expect(document.querySelector('.site-hero__art > .progressive-photo .progressive-photo__optimized')).not.toBeNull());
  fireEvent.load(document.querySelector('.site-hero__art > .progressive-photo .progressive-photo__optimized')!);
  await waitFor(() => expect(document.querySelector('.site-startup')).toBeNull());
}

describe('public photographer website', () => {
  it.each(['fr', 'en'])('routes %s readers to the beginner and advanced installation guides', async language => {
    await i18n.changeLanguage(language);
    const { container } = renderPage(<ProductInstallation />);
    expect(container.querySelector('#installation a.button'))
      .toHaveAttribute('href', language === 'fr' ? '/fr/guides/installation/' : '/en/guides/setup/');
    expect(screen.getByRole('link', { name: /macOS/ })).toHaveAttribute('href', '/en/guides/deployment/');
  });

  it.each(['fr', 'en'])('links to the localized Lightroom Classic beta guide in the %s FAQ', async language => {
    await i18n.changeLanguage(language);
    const { container } = renderPage(<ProductFaq gallery={null} />);
    const link = container.querySelector(`.product-faq details a[href="/${language}/guides/lightroom/"]`);
    const label = language === 'fr' ? /Lightroom Classic.*bêta/iu : /Lightroom Classic.*beta/iu;
    expect(link).toHaveTextContent(label);
    expect(link?.closest('details')?.querySelector('summary')).toHaveTextContent(label);
  });

  it('keeps Home sessions while removing disabled page links', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url === '/api/v1/site'
      ? Response.json({ ...runtimeSettings, sessionsPageEnabled: false })
      : new Response(null, { status: 503 }))));
    const view = renderPage(<HomePage />);
    await waitFor(() => expect(view.container.querySelector('#services .service-card')).toBeTruthy());
    expect(view.container.querySelector('a[href$="/services"]')).toBeNull();
  });

  it('renders an unavailable page without a portrait for client navigation to disabled About', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ ...runtimeSettings, aboutEnabled: false }))));
    const { container } = renderPage(<AboutPage />);
    await screen.findByRole('heading', { name: 'Page introuvable' });
    expect(container.querySelector('.about-page, a[href$="/about"]')).toBeNull();
    expect(document.querySelector('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
  });

  it('renders an unavailable page for client navigation to disabled Sessions', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ ...runtimeSettings, sessionsPageEnabled: false }))));
    renderPage(<ServicesPage />);
    await screen.findByRole('heading', { name: 'Page introuvable' });
    expect(document.querySelector('.service-detail-card')).toBeNull();
  });

  it('speaks to visitors in the site owner’s voice in both languages', async () => {
    expect(i18n.t('gallery.protectedHelp')).toBe('Entrez le mot de passe qui vous a été transmis.');
    expect(i18n.t('gallery.privacyPage.operator.body', { siteName: 'Studio Exemple' })).toContain('Studio Exemple');
    expect(JSON.stringify(publicResources)).not.toMatch(/\b(?:photographer|photographe)\b/i);

    await i18n.changeLanguage('en');
    expect(i18n.t('gallery.protectedHelp')).toBe('Enter the password you were given.');
    expect(i18n.t('gallery.privacyPage.operator.body', { siteName: 'Example Studio' })).toContain('Example Studio');
  });

  it('keeps the showcase content useful when the gallery API is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    renderPage(<HomePage />);

    await completeHomePhoto();
    expect(await screen.findByRole('heading', { level: 1, name: 'Votre site et vos galeries clients, sur votre domaine.' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Présentez les séances que vous proposez.' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Retrouver des photos avec l’IA' })).toBeNull();
    const atelierLink = screen.getByRole('link', { name: /Atelier Giulia.*Visiter le site/u });
    expect(atelierLink.getAttribute('href')).toBe('https://ateliergiulia.com/');
    expect(atelierLink.getAttribute('rel')).toBe('noopener');
    await waitFor(() => expect(document.querySelector('#services .service-card')).toBeTruthy());
    expect(document.querySelector('a[href$="/services"], a[href$="/about"], a[href="/galleries"]')).toBeNull();
  });

  it('keeps an explicit setup action when the showcase was compiled without a demo', async () => {
    const copy = { label: 'Studio', title: 'Titre', description: 'Texte', imageAlt: 'Photo', caption: 'Une légende' };
    const homeHeroCopy = { fr: copy, en: copy, buttons: [
      { href: '#demo', labels: { fr: 'Ouvrir la galerie démo', en: 'Open demo gallery' }, variant: 'primary' },
      { href: '#installation', labels: { fr: 'Mes étapes', en: 'My steps' }, variant: 'secondary' },
    ] };
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(Response.json(url === '/api/v1/site'
      ? { ...runtimeSettings, homeHeroCopy, homeGalleries: { enabled: false, limit: 6 } } : []))));
    const { container } = renderPage(<HomePage />);
    await waitFor(() => expect(container.querySelector('.site-hero a[aria-label="Mes étapes"]')).toHaveAttribute('href', '#installation'));
    expect(container.querySelectorAll('.site-hero .button')).toHaveLength(1);
    expect(container.querySelector('.site-hero figcaption')).toHaveTextContent('Une légende');
    expect(container.querySelector('a[href="#demo"], a[href^="/e/"], #demo')).toBeNull();
  });

  it('hides About from shared navigation when the owner disables the page', async () => {
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url === '/api/v1/site' ? { ...runtimeSettings, aboutEnabled: false }
        : { events: [], protectedGalleries: [], nextCursor: null },
    ), { status: 200 }))));
    renderPage(<HomePage />);
    await waitFor(() => expect(screen.queryByRole('link', { name: 'À propos' })).toBeNull());
  });

  it('renders owner-managed About text in the Cadrora presentation', async () => {
    const aboutCopy = {
      fr: { title: 'Rencontrez Anna', body: 'Je photographie les familles.', imageAlt: 'Anna au studio' },
      en: { title: 'Meet Anna', body: 'I photograph families.', imageAlt: 'Anna in her studio' },
    };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(Response.json({ ...runtimeSettings, aboutEnabled: true,
      aboutCopy, aboutImageRevision: 2, aboutImageMediumWidth: 1280, aboutImageLargeWidth: 2560 }))));
    renderPage(<AboutPage />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Rencontrez Anna' })).toBeTruthy());
    expect(screen.getByText('Je photographie les familles.')).toBeTruthy();
    fireEvent.load(screen.getByRole('img', { name: 'Anna au studio' }));
    await waitFor(() => expect(document.querySelector('.about-page__image img[srcset]')?.getAttribute('srcset'))
      .toContain('/service-media/about-hero/2/large 2560w'));
  });

  it('renders owner-edited name, bilingual footer, and browser description', async () => {
    const meta = document.createElement('meta');
    meta.name = 'description';
    document.head.append(meta);
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url === '/api/v1/site' ? {
        ...runtimeSettings,
        constructionNoticeEnabled: true,
        siteName: 'Studio Boréal',
        siteCopy: {
          fr: { description: 'Portraits du Québec.', footerTagline: 'Des histoires à garder.' },
          en: { description: 'Portraits from Québec.', footerTagline: 'Stories to keep.' },
        },
      } : { events: [], protectedGalleries: [], nextCursor: null },
    ), { status: 200 }))));
    renderPage(<HomePage />);

    await completeHomePhoto();
    await waitFor(() => expect(screen.getByText('© Studio Boréal · Des histoires à garder.')).toBeTruthy());
    const release = document.querySelector('.public-footer__credit data');
    expect(release?.getAttribute('value')).toBe('27.01.1-12250');
    expect(release?.textContent).toBe('v27.01.1-12250');
    expect(document.querySelector('.public-construction-notice')?.textContent).toBe('Notre site est en préparation. Merci de votre patience.');
    expect(screen.getByText('© Studio Boréal · Des histoires à garder.')).toBeTruthy();
    expect(document.title).toBe('Studio Boréal');
    expect(meta.content).toBe('Portraits du Québec.');

    fireEvent.click(screen.getByRole('button', { name: 'Afficher en EN' }));
    await waitFor(() => expect(screen.getByText('© Studio Boréal · Stories to keep.')).toBeTruthy());
    expect(document.querySelector('.public-construction-notice')?.textContent).toBe('Our site is in progress. Thank you for your patience.');
    await waitFor(() => expect(meta.content).toBe('Portraits from Québec.'));
    meta.remove();
  });

  it('shows only the configured number of newest event dates on the home page', async () => {
    const galleries = [
      publicGallery('older', 'Older event', '2020-01-01T12:00:00.000Z', '2026-09-26T03:00:00.000Z'),
      publicGallery('newer', 'Newer event', '2022-01-01T12:00:00.000Z', '2026-09-26T01:00:00.000Z'),
      publicGallery('middle', 'Middle event', '2021-01-01T12:00:00.000Z', '2026-09-26T02:00:00.000Z'),
    ];
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url === '/api/v1/site'
        ? { ...runtimeSettings, homeGalleries: { enabled: true, limit: 2 } }
        : { events: galleries, protectedGalleries: [], nextCursor: null },
    ), { status: 200 }))));
    renderPage(<HomePage />);

    await completeHomePhoto();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Newer event' })).toBeTruthy());
    const titles = [...document.querySelectorAll('.event-card h3')].map((title) => title.textContent);
    expect(titles).toEqual(['Newer event', 'Middle event']);
  });

  it('shows every Home-eligible service in admin order', async () => {
    const cards = Array.from({ length: 7 }, (_, index) => ({
      id: `custom-${index}`, isBuiltin: false, sortOrder: index, enabled: true, showOnHome: true,
      copy: {
        fr: { title: `Service ${index}`, shortDescription: `Résumé ${index}`, description: `Description ${index}`, points: [] },
        en: { title: `Service ${index}`, shortDescription: `Summary ${index}`, description: `Description ${index}`, points: [] },
      },
      imageRevision: 1,
      imageSources: [{ url: `/service-media/custom-${index}/1/preview`, width: 320, height: 213 }],
    }));
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url === '/api/v1/site' ? { ...runtimeSettings, homeGalleries: { enabled: false, limit: 6 } }
        : url === '/api/v1/services' ? cards : { events: [], protectedGalleries: [], nextCursor: null },
    ), { status: 200 }))));
    renderPage(<HomePage />);

    await waitFor(() => expect([...document.querySelectorAll('.service-card h3')].map((title) => title.textContent))
      .toEqual(['Service 0', 'Service 1', 'Service 2', 'Service 3', 'Service 4', 'Service 5', 'Service 6']));
    expect(screen.getByText('Résumé 0')).toBeTruthy();
  });

  it('waits for the Home introduction response before loading its published photo through the shared renderer', async () => {
    const homeHeroCopy = {
      fr: { label: 'Moments choisis', title: 'Votre lumière', description: 'Des images pour votre histoire.', caption: '', imageAlt: 'Portrait au soleil' },
      en: { label: 'Chosen moments', title: 'Your light', description: 'Images for your story.', caption: '', imageAlt: 'Sunlit portrait' },
      buttons: [
        { labels: { fr: 'Parlons-en', en: 'Get in touch' }, href: '/contact', variant: 'primary' },
        { labels: { fr: 'Services', en: 'Services' }, href: '/services', variant: 'secondary' },
        { labels: { fr: 'Galeries', en: 'Galleries' }, href: '/galleries', variant: 'primary' },
      ],
    };
    const fetchMock = vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url === '/api/v1/site' ? { ...runtimeSettings, contactEmail: 'owner@example.test', homeHeroCopy, homeHeroImageRevision: 2,
        homeHeroImageMediumWidth: 1280, homeHeroImageLargeWidth: 2560, homeGalleries: { enabled: false, limit: 6 } } : [],
    ), { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    renderPage(<HomePage />);

    expect(document.querySelector('.site-startup')).not.toBeNull();
    expect(document.querySelector('.site-hero__art > .progressive-photo img')).toBeNull();
    await waitFor(() => expect(document.querySelector('.site-hero__art > .progressive-photo .progressive-photo__preview')).not.toBeNull());
    fireEvent.load(document.querySelector('.site-hero__art > .progressive-photo .progressive-photo__preview')!);
    expect(document.querySelector('.site-startup')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Votre lumière' })).toBeTruthy();
    await completeHomePhoto();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Votre lumière' })).toBeTruthy());
    fireEvent.load(screen.getByRole('img', { name: 'Portrait au soleil' }));
    await waitFor(() => expect(document.querySelector('.site-hero__art img[srcset]')?.getAttribute('srcset'))
      .toContain('/service-media/home-hero/2/medium 1280w, /service-media/home-hero/2/large 2560w'));
    expect(screen.getByRole('img', { name: 'Portrait au soleil' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Parlons-en' }).getAttribute('href')).toBe('/fr/contact');
    expect(document.querySelector('.site-hero .site-actions a[href="/galleries"]')?.className).toContain('button--primary');
    expect(document.querySelectorAll('.site-hero .site-actions .button')).toHaveLength(3);
    expect(document.querySelector('.site-hero__art figcaption')).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/v1/site')).toHaveLength(1);
  });

  it('interleaves public and protected cards by event date in the full directory', () => {
    renderPage(<PublicEventCards
      events={[
        publicGallery('recent-public', 'Recent public', '2022-01-01T12:00:00.000Z', '2026-09-26T01:00:00.000Z'),
        publicGallery('old-public', 'Old public', '2020-01-01T12:00:00.000Z', '2026-09-26T03:00:00.000Z'),
      ]}
      language="fr"
      protectedGalleries={[{
        id: 'middle-private', slug: 'middle-private', title: 'Middle private', description: null,
        startsAt: '2021-01-01T12:00:00.000Z', createdAt: '2026-09-26T04:00:00.000Z', service: null,
      }]}
    />);
    expect([...document.querySelectorAll('.event-card h3')].map((title) => title.textContent))
      .toEqual(['Recent public', 'Middle private', 'Old public']);
  });

  it('hides home stories and keeps the setup call to action usable', async () => {
    const fetchMock = vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url === '/api/v1/site'
        ? { ...runtimeSettings, homeGalleries: { enabled: false, limit: 2 } }
        : { events: [], protectedGalleries: [], nextCursor: null },
    ), { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    renderPage(<HomePage />);

    await completeHomePhoto();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Galeries' })).toBeNull());
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/api/v1/galleries?access=public&limit=12');
    expect((await screen.findByRole('link', { name: 'Voir l’installation' })).getAttribute('href')).toBe('#installation');
  });

  it('uses the portfolio as the public destination when the gallery directory is hidden', async () => {
    const fetchMock = vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(
      url === '/api/v1/site'
        ? { ...runtimeSettings, galleryDirectoryEnabled: false }
        : { events: [], protectedGalleries: [], nextCursor: null },
    ), { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    renderPage(<HomePage />);

    await completeHomePhoto();
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Galeries' })).toBeNull());
    expect(screen.queryByRole('heading', { name: 'Galeries' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Retrouver des photos avec l’IA' })).toBeNull();
    expect((await screen.findAllByRole('link', { name: 'Découvrir le portfolio' })).some((link) => link.getAttribute('href') === '/fr/portfolio')).toBe(true);
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/api/v1/galleries?access=public&limit=12');
  });

  it('renders contact details supplied by D1 in the Cadrora sample page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({
      siteName: 'Atelier Cadrora', defaultLanguage: 'fr', enabledLanguages: ['fr', 'en'],
      contactEmail: 'studio@runtime.example', contactPhone: '+1 438 555-0199',
      contactAddress: '456 rue du Studio, Québec', serviceArea: 'Québec et Charlevoix',
      enabledServices: ['wedding'], analyticsMeasurementId: null, themeMode: 'both',
      homeGalleries: { enabled: true, limit: 6 },
      map: { centerLatitude: null, centerLongitude: null, radiusKm: null },
      updatedAt: '2026-09-23T00:00:00.000Z',
    }), { headers: { 'content-type': 'application/json' }, status: 200 })));
    renderPage(<ContactPage />);

    expect(screen.getByRole('heading', { level: 1, name: 'Un exemple de page Contact.' })).toBeTruthy();
    const email = await screen.findByText('studio@runtime.example', { selector: 'a' });
    expect(email).toHaveRole('link');
    expect(email).toHaveAccessibleName('studio@runtime.example');
    expect(email).toHaveAttribute('href', 'mailto:studio@runtime.example');
    const phone = screen.getByRole('link', { name: '+1 438 555-0199' });
    expect(phone).toHaveAttribute('href', 'tel:+14385550199');
    expect(screen.getByText('456 rue du Studio, Québec')).toBeTruthy();
    expect(screen.getByText(/Cette démonstration utilise des coordonnées fictives/u)).toBeTruthy();
  });

  it('explains gallery privacy choices in the shared notice', () => {
    renderPage(<PrivacyPage />);

    expect(screen.getByRole('heading', { name: 'Retrouver vos photos' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Durée de conservation' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Mesure des visites et carte' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Qui gère ce site' })).toBeTruthy();
    expect(screen.getByText(/Cette politique concerne Cadrora/)).toBeTruthy();
    expect(document.querySelector('.privacy-page__contact')).toBeNull();
    expect(document.querySelector('#privacy-gallery')).toHaveTextContent('GPS');
    expect(document.querySelector('#privacy-ai')).toHaveTextContent('Cloudflare Vectorize');
  });

  it('uses natural singular and plural labels for photo results in both languages', async () => {
    expect(i18n.t('faceFind.resultCount', { count: 1 })).toBe('1 photo possible trouvée dans cette galerie.');
    expect(i18n.t('faceFind.nearbyFound', { count: 2 })).toContain('2 autres photos');
    expect(i18n.t('gallery.downloadSelection.count', { count: 1 })).toBe('1 photo sélectionnée');
    expect(i18n.t('gallery.downloadSelection.count', { count: 0 })).toBe('0 photo sélectionnée');

    await i18n.changeLanguage('en');
    expect(i18n.t('faceFind.resultCount', { count: 1 })).toBe('1 possible photo found in this gallery.');
    expect(i18n.t('faceFind.nearbyFound', { count: 2 })).toContain('2 more photos');
    expect(i18n.t('gallery.downloadSelection.count', { count: 1 })).toBe('1 photo selected');
  });
});
