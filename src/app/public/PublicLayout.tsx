import siteImages from '../../shared/siteImages.json';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';

import { IconButton } from '../components';
import { MoonIcon, SunIcon } from '../components/Icons';
import { openPrivacyPreferences } from './consent';
import { GoogleAnalytics } from './GoogleAnalytics';
import { PrivacyConsent } from './PrivacyConsent';
import { PublicConstructionNotice } from './PublicConstructionNotice';
import { useStudioLinks } from './studioLinks';
import { BrandPhoto } from './BrandPhoto';
import { siteProfile } from './siteProfile';
import { getPublicSiteSettings } from './api';
import { useTheme } from '../useTheme';
import { rememberVisitorLanguage } from '../i18n/visitorLanguage';
import type { NavigationItem } from '../site/types';

const fallbackLanguages: ('fr' | 'en')[] = ['fr', 'en'];

export function PublicLayout({ children, compactHeader = false, fullBleed = false, immersiveFooterVisible, noIndex = false, pageDescription, pageTitle, pageShareImage, wide = false }: {
  children: ReactNode; compactHeader?: boolean; fullBleed?: boolean; immersiveFooterVisible?: boolean; noIndex?: boolean; pageDescription?: string; pageTitle?: string;
  /** null keeps this document's server image while page data resolves; undefined uses the profile fallback. */
  pageShareImage?: string | null | undefined; wide?: boolean;
}) {
  const { i18n, t } = useTranslation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const focusFrame = useRef(0);
  const revealFocus = useCallback(() => {
    window.cancelAnimationFrame(focusFrame.current);
    focusFrame.current = window.requestAnimationFrame(() => {
      const element = shell.current;
      const focused = document.activeElement;
      const privacy = element?.querySelector<HTMLElement>('.privacy-consent');
      if (privacy && getComputedStyle(privacy).position !== 'fixed') return;
      // Dialogs and immersive slides own their scrolling; never move their background.
      if (!element || element.classList.contains('public-shell--immersive') || !privacy
        || !(focused instanceof HTMLElement) || !element.contains(focused) || privacy.contains(focused)) return;
      const target = focused.getBoundingClientRect();
      const panel = privacy.getBoundingClientRect();
      if (target.right > panel.left && target.left < panel.right && target.bottom > panel.top && target.top < panel.bottom) {
        const gap = Number.parseFloat(getComputedStyle(privacy).bottom) || 0;
        window.scrollBy({ top: target.bottom - panel.top + gap, behavior: 'instant' });
      }
    });
  }, []);
  useEffect(() => () => window.cancelAnimationFrame(focusFrame.current), []);
  const measurePrivacy = useCallback((height: number) => {
    shell.current?.style.setProperty('--story-privacy-height', `${height}px`);
    revealFocus();
  }, [revealFocus]);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuLinks = useRef<HTMLElement>(null);
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const routeLanguage = /^\/(fr|en)(?:\/|$)/u.exec(pathname)?.[1] as 'fr' | 'en' | undefined;
  const marketingPath = (routeLanguage ? pathname.slice(3) || '/' : pathname).replace(/\/$/u, '') || '/';
  const isPortfolioDetail = /^\/portfolio\/[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(marketingPath);
  const immersiveHome = immersiveFooterVisible !== undefined && siteProfile.home.presentation === 'session-slides' && marketingPath === '/';
  const overlayMenu = siteProfile.home.presentation === 'session-slides';
  const editorial = siteProfile.home.presentation === 'editorial';
  useEffect(() => {
    if (immersiveHome || siteProfile.home.presentation !== 'session-slides') return;
    const update = () => setScrolled((previous) => window.scrollY > (previous ? 16 : 64));
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, [immersiveHome, pathname]);
  useLayoutEffect(() => {
    if (!shell.current) return;
    const element = shell.current;
    const masthead = element.querySelector<HTMLElement>('.public-masthead');
    const footer = element.querySelector<HTMLElement>('.public-footer');
    const measure = () => {
      element.style.setProperty('--public-header-bottom', `${Math.max(0, masthead?.getBoundingClientRect().bottom ?? 0)}px`);
      if (!immersiveHome) return;
      element.style.setProperty('--story-header-height', `${masthead?.offsetHeight ?? 0}px`);
      element.style.setProperty('--story-footer-height', `${footer?.offsetHeight ?? 0}px`);
    };
    measure();
    window.addEventListener('resize', measure);
    if (menuOpen) window.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (masthead) observer?.observe(masthead);
    if (footer && immersiveHome) observer?.observe(footer);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure);
    };
  }, [immersiveHome, menuOpen]);
  const nextLanguage = i18n.resolvedLanguage?.startsWith('fr') ? 'en' : 'fr';
  const settings = useQuery({
    queryFn: getPublicSiteSettings,
    queryKey: ['public-site-settings'],
    retry: false,
    retryOnMount: false,
    staleTime: 60_000,
  });
  // Until D1 resolves, keep the static light shell and hide controls whose policy is unknown.
  const themePolicy = settings.isPending ? 'light' : settings.data?.themeMode ?? 'both';
  const { canChooseTheme, theme, toggleTheme } = useTheme(themePolicy);
  const enabledLanguages = settings.data?.enabledLanguages ?? fallbackLanguages;
  const canChooseLanguage = !settings.isPending && enabledLanguages.length > 1;
  const language = i18n.resolvedLanguage?.startsWith('en') ? 'en' : 'fr';
  const pageKey = marketingPath === '/' ? 'home' : isPortfolioDetail ? 'portfolio'
    : (['services', 'portfolio', 'about', 'contact', 'privacy'] as const)
      .find((key) => marketingPath === `/${key}`);
  const seoCopy = pageKey ? siteProfile.seoPages?.[pageKey]?.[language] : null;
  // Showcase contact details describe a fictional studio, not the software's service area.
  const serviceArea = siteProfile.demo.enabled ? null
    : settings.data?.serviceArea?.trim() || settings.data?.contactAddress?.trim() || null;
  const localizedTarget = (path: string, selectedLanguage = language) =>
    pageKey && path !== '/galleries' ? `/${selectedLanguage}${path === '/' ? '' : path}` : path;
  const siteName = settings.data?.siteName ?? siteProfile.siteName;
  const description = siteProfile.demo.enabled ? siteProfile.siteDescription[language]
    : settings.data?.siteCopy?.[language].description ?? siteProfile.siteDescription[language];
  const footerTagline = siteProfile.demo.enabled ? t('gallery.footerTagline')
    : settings.data?.siteCopy?.[language].footerTagline ?? t('gallery.footerTagline');
  const footerVersion = siteProfile.publicVersion ? <>
    {'\u00a0'}<data className="public-footer__version" value={siteProfile.publicVersion}>
      {t('gallery.footerVersion', { version: siteProfile.publicVersion })}
    </data>
  </> : null;
  const galleryDirectoryEnabled = settings.data?.galleryDirectoryEnabled === true;
  const links = useStudioLinks(settings.data, settings.isPending);
  const reserveMasthead = editorial && marketingPath !== '/';
  const productHome = siteProfile.home.layout === 'product' && marketingPath === '/';
  const productMenu = (['demo', 'examples', 'hosting', 'installation'] as const)
    .filter(item => {
      const { sections, featuredSites } = siteProfile.home;
      if (item === 'demo') return sections.includes('demo') && siteProfile.demo.enabled && galleryDirectoryEnabled;
      if (item === 'examples') return sections.includes('featuredSites') && Boolean(featuredSites?.length);
      return sections.includes(item === 'installation' ? 'stack' : item);
    });
  const navigation: readonly NavigationItem[] = siteProfile.navigation ?? ['home', 'services', 'portfolio', 'galleries', 'about', 'contact'];
  const navigationTarget: Record<NavigationItem, { href: string; label: string }> = {
    home: { href: `/${language}`, label: t('gallery.home') },
    portfolio: { href: `/${language}/portfolio`, label: t('gallery.portfolio') },
    services: { href: `/${language}/services`, label: t('gallery.services') },
    galleries: { href: '/galleries', label: t('gallery.events') },
    about: { href: `/${language}/about`, label: t('gallery.about') },
    contact: { href: `/${language}/contact`, label: t('gallery.contact') },
  };

  useEffect(() => {
    if (!settings.data?.defaultLanguage) return;
    if (routeLanguage) {
      const selectedLanguage = settings.data.enabledLanguages.includes(routeLanguage)
        ? routeLanguage : settings.data.defaultLanguage;
      rememberVisitorLanguage(selectedLanguage);
      void i18n.changeLanguage(selectedLanguage);
      if (selectedLanguage !== routeLanguage) {
        void navigate(`/${selectedLanguage}${marketingPath === '/' ? '' : marketingPath}${search}${hash}`, { replace: true });
      }
      return;
    }
    if (settings.data.enabledLanguages.length === 1) {
      void i18n.changeLanguage(settings.data.enabledLanguages[0]);
      return;
    }
    try {
      const saved = localStorage.getItem('cadrora-language');
      if (saved && settings.data.enabledLanguages.includes(saved as 'en' | 'fr')) return;
    } catch {
      // The runtime default still applies when preference storage is blocked.
    }
    void i18n.changeLanguage(settings.data.defaultLanguage);
  }, [hash, i18n, marketingPath, navigate, routeLanguage, search, settings.data]);

  useEffect(() => {
    const profileSuffix = ` | ${siteProfile.siteName}`;
    const title = pageTitle ? `${pageTitle} | ${siteName}`
      : siteProfile.generatedSeo && seoCopy?.title.endsWith(profileSuffix) ? seoCopy.title.slice(0, -profileSuffix.length) + ` | ${siteName}`
      : siteName === siteProfile.siteName ? seoCopy?.title ?? siteName : siteName;
    const ownerDescription = siteProfile.demo.enabled ? undefined : settings.data?.siteCopy?.[language].description;
    const summary = (pageDescription || (ownerDescription && ownerDescription !== siteProfile.siteDescription[language]
      ? ownerDescription : seoCopy?.description) || description)
      + (serviceArea && pageKey && pageKey !== 'privacy'
        ? ` ${t('gallery.seoAreaServed', { location: serviceArea })}` : '');
    document.title = title;
    document.querySelector<HTMLMetaElement>('meta[name="description"]')?.setAttribute('content', summary);
    const meta = (selector: string, attribute: 'name' | 'property', key: string, content: string) => {
      const element = document.querySelector<HTMLMetaElement>(selector) ?? document.createElement('meta');
      element.setAttribute(attribute, key);
      element.content = content;
      if (!element.parentNode) document.head.append(element);
    };
    meta('meta[property="og:title"]', 'property', 'og:title', title);
    meta('meta[property="og:description"]', 'property', 'og:description', summary);
    meta('meta[property="og:site_name"]', 'property', 'og:site_name', siteName);
    meta('meta[property="og:type"]', 'property', 'og:type', 'website');
    if (siteProfile.seoLocales) {
      meta('meta[property="og:locale"]', 'property', 'og:locale', siteProfile.seoLocales[language]);
      if (enabledLanguages.length > 1) {
        meta('meta[property="og:locale:alternate"]', 'property', 'og:locale:alternate',
          siteProfile.seoLocales[language === 'fr' ? 'en' : 'fr']);
      } else document.querySelector('meta[property="og:locale:alternate"]')?.remove();
    }
    if (siteProfile.seoOrigin) {
      const image = new URL(siteProfile.shareImageUrl, siteProfile.seoOrigin).href;
      const currentCanonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
      const preserveServerImage = pageShareImage === null && currentCanonical
        && new URL(currentCanonical.href).pathname.replace(/\/$/u, '') === pathname.replace(/\/$/u, '');
      const shareImage = new URL(pageShareImage || siteProfile.shareImageUrl, siteProfile.seoOrigin).href;
      const organization = document.querySelector<HTMLScriptElement>('#site-organization') ?? document.createElement('script');
      organization.id = 'site-organization';
      organization.type = 'application/ld+json';
      organization.textContent = JSON.stringify({
        '@context': 'https://schema.org', '@type': 'Organization', name: siteName,
        url: siteProfile.seoOrigin, image,
        ...(serviceArea ? { areaServed: serviceArea } : {}),
      }).replaceAll('<', '\\u003c');
      if (!organization.parentNode) document.head.append(organization);
      if (!preserveServerImage) meta('meta[property="og:image"]', 'property', 'og:image', shareImage);
      meta('meta[name="twitter:card"]', 'name', 'twitter:card', 'summary_large_image');
      meta('meta[name="twitter:title"]', 'name', 'twitter:title', title);
      meta('meta[name="twitter:description"]', 'name', 'twitter:description', summary);
      if (!preserveServerImage) meta('meta[name="twitter:image"]', 'name', 'twitter:image', shareImage);
      if (pageKey) {
        const path = marketingPath === '/' ? '' : `${marketingPath.slice(1)}/`;
        const url = `${siteProfile.seoOrigin}/${language}/${path}`;
        const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]') ?? document.createElement('link');
        canonical.rel = 'canonical';
        canonical.href = url;
        if (!canonical.parentNode) document.head.append(canonical);
        for (const alternate of ['fr', 'en', 'x-default'] as const) {
          if (alternate !== 'x-default' && !enabledLanguages.includes(alternate)) {
            document.querySelector(`link[rel="alternate"][hreflang="${alternate}"]`)?.remove();
            continue;
          }
          const link = document.querySelector<HTMLLinkElement>(`link[rel="alternate"][hreflang="${alternate}"]`) ?? document.createElement('link');
          link.rel = 'alternate'; link.hreflang = alternate;
          link.href = `${siteProfile.seoOrigin}/${alternate === 'x-default'
            ? settings.data?.defaultLanguage ?? __CADRORA_SITE_DEFAULT_LANG__ : alternate}/${path}`;
          if (!link.parentNode) document.head.append(link);
        }
        meta('meta[property="og:url"]', 'property', 'og:url', url);
      } else {
        document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.remove();
        document.querySelectorAll('link[rel="alternate"][hreflang]').forEach((link) => link.remove());
        document.querySelector<HTMLMetaElement>('meta[property="og:url"]')?.remove();
      }
    }
  }, [description, enabledLanguages, language, marketingPath, pageDescription, pageKey, pageTitle, pageShareImage, pathname, serviceArea, settings.data?.defaultLanguage, settings.data?.siteCopy, siteName, seoCopy, t]);

  useEffect(() => {
    const robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]') ?? document.createElement('meta');
    if (!robots.parentNode) {
      robots.name = 'robots';
      document.head.append(robots);
    }
    robots.content = noIndex || marketingPath === '/galleries' || marketingPath.startsWith('/e/')
      || (marketingPath === '/services' && settings.data?.sessionsPageEnabled === false)
      || (marketingPath === '/about' && settings.data?.aboutEnabled === false) ? 'noindex,nofollow' : 'index,follow';
  }, [marketingPath, noIndex, settings.data?.aboutEnabled, settings.data?.sessionsPageEnabled]);

  useEffect(() => {
    if (!menuOpen) return;
    const mobile = window.matchMedia('(max-width: 54rem)');
    const closeOnDesktop = () => {
      if (!mobile.matches) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    mobile.addEventListener('change', closeOnDesktop);
    // The links precede their trigger in DOM order, so Tab alone would skip them.
    if (mobile.matches) menuLinks.current?.querySelector('a')?.focus();
    const content = overlayMenu && mobile.matches
      ? [...(shell.current?.querySelectorAll<HTMLElement>('.public-main, .public-footer') ?? [])] : [];
    const previousOverflow = document.body.style.overflow;
    const previousInert = content.map(element => element.inert);
    if (content.length) {
      document.body.style.overflow = 'hidden';
      content.forEach(element => { element.inert = true; });
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      mobile.removeEventListener('change', closeOnDesktop);
      if (content.length) document.body.style.overflow = previousOverflow;
      content.forEach((element, index) => { element.inert = previousInert[index] === true; });
    };
  }, [menuOpen, overlayMenu]);

  return (
    <div ref={shell} onFocusCapture={revealFocus} className={`public-shell${editorial ? ' public-shell--editorial' : ''}${overlayMenu ? ' public-shell--overlay-menu' : ''}${immersiveHome ? ' public-shell--immersive' : ''}${(immersiveHome ? compactHeader : scrolled) ? ' public-shell--compact-header' : ''}${immersiveHome && immersiveFooterVisible ? ' public-shell--footer-visible' : ''}${marketingPath === '/contact' ? ' public-shell--contact' : ''}${marketingPath === '/about' ? ' public-shell--about' : ''}${menuOpen ? ' public-shell--menu-open' : ''}`}>
      <a className="public-skip-link" href="#public-content" onClick={() => setMenuOpen(false)}>{t('gallery.skipContent')}</a>
      <div className={reserveMasthead ? 'public-masthead public-masthead--reserved' : 'public-masthead'}>
        {settings.data?.constructionNoticeEnabled || reserveMasthead
          ? <PublicConstructionNotice reserve={!settings.data?.constructionNoticeEnabled} message={settings.data?.contactCopy?.[language].notice} />
          : null}
        <header className="public-header">
        <Link aria-label={`${siteName} — ${t('gallery.home')}`} className="public-brand" onClick={() => setMenuOpen(false)} to={`/${language}`}>
          {siteProfile.logoUrl ? <BrandPhoto alt="" className="public-brand__logo" fit="contain" height={256} immediate sizes="40px" src={siteProfile.logoUrl} width={256} /> : null}
          <span className="public-brand__name">{siteName}</span>
        </Link>
        <div className="public-header__actions" onBlur={event => {
          if (menuOpen && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false);
        }}>
          <nav aria-label={t('gallery.primaryNavigation')} className={`public-nav${menuOpen ? ' public-nav--open' : ''}`}
            id="public-navigation" ref={menuLinks} onKeyDown={event => {
              if (menuOpen && !overlayMenu && event.key === 'Tab' && !event.shiftKey
                && event.target === event.currentTarget.lastElementChild) {
                event.preventDefault();
                setMenuOpen(false);
                menuButton.current?.focus();
              }
            }}>
            {productHome && productMenu.length ? productMenu.map(item => <a href={`#${item}`} key={item} onClick={() => setMenuOpen(false)}>
              {t(`gallery.productNav.${item}`)}
            </a>) : navigation.filter((item) => (item !== 'galleries' || links.galleries)
              && (item !== 'portfolio' || links.portfolio)
              && (item !== 'contact' || links.contact)
              && (item !== 'services' || links.sessions)
              && (item !== 'about' || settings.data?.aboutEnabled === true)).map((item) => (
              <NavLink end={item === 'home'} key={item} onClick={() => setMenuOpen(false)}
                to={navigationTarget[item].href}>{navigationTarget[item].label}</NavLink>
            ))}
          </nav>
          <div className="public-header__controls">
          <button
            aria-controls="public-navigation"
            aria-expanded={menuOpen}
            aria-label={t(menuOpen ? 'gallery.closeMenu' : 'gallery.openMenu')}
            className="public-header__menu"
            onClick={() => setMenuOpen((open) => !open)}
            ref={menuButton}
            type="button"
          ><span aria-hidden="true">{menuOpen ? '×' : '☰'}</span></button>
          {canChooseTheme ? <button
            aria-label={theme === 'dark' ? t('gallery.themeLight') : t('gallery.themeDark')}
            className="public-header__theme"
            onClick={toggleTheme}
            title={theme === 'dark' ? t('gallery.themeLight') : t('gallery.themeDark')}
            type="button"
          >
            {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
          </button> : null}
          {canChooseLanguage ? <IconButton
            aria-label={t('gallery.changeLanguage', { language: nextLanguage.toUpperCase() })}
            className="public-header__language"
            onClick={() => {
              rememberVisitorLanguage(nextLanguage);
              void i18n.changeLanguage(nextLanguage);
              if (pageKey) void navigate(`${localizedTarget(marketingPath, nextLanguage)}${search}${hash}`);
            }}
            title={t('gallery.changeLanguage', { language: nextLanguage.toUpperCase() })}
          >
            {nextLanguage.toUpperCase()}
          </IconButton> : null}
          </div>
        </div>
        </header>
      </div>
      <main id="public-content" tabIndex={-1} className={`public-main${wide ? ' public-main--gallery' : ''}${fullBleed || immersiveHome ? ' public-main--immersive' : ''}`}>{children}</main>
      <footer className="public-footer" inert={immersiveHome && !immersiveFooterVisible}>
        <div className="public-footer__identity">
          <div className="public-footer__signature">
            <p>© {siteName}{siteProfile.demo.enabled ? footerVersion : null}{footerTagline ? ` · ${footerTagline}` : ''}</p>
            {!siteProfile.demo.enabled ? (
              <a className="public-footer__credit" href="https://cadrora.com/">
                <span>{t('gallery.footerCredit')} </span>
                <BrandPhoto alt="" className="public-footer__logo" fit="contain" sizes="20px" src={siteImages.credit} />
                <span>Cadrora{footerVersion}</span>
              </a>
            ) : null}
          </div>
          {siteProfile.demo.enabled ? <p className="public-footer__note">{t('gallery.footerDemo')}</p> : null}
        </div>
        <nav aria-label={t('gallery.footerNavigation')}>
          <Link to={`/${language}/privacy`}>{t('gallery.privacy')}</Link>
          <button className="public-footer__button" onClick={openPrivacyPreferences} type="button">
            {t('gallery.consent.manage')}
          </button>
          {siteProfile.demo.enabled ? <Link to="/admin/login?demo=1">{t('gallery.adminDemo')}</Link> : null}
          {links.contact ? <Link to={`/${language}/contact`}>{t(productHome ? 'gallery.sampleContact' : 'gallery.contact')}</Link> : null}
        </nav>
      </footer>
      <GoogleAnalytics measurementId={settings.data?.analyticsMeasurementId ?? null} />
      <PrivacyConsent analyticsAvailable={Boolean(settings.data?.analyticsMeasurementId)} onHeightChange={measurePrivacy} />
    </div>
  );
}
