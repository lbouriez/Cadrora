import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Mousewheel, Parallax } from 'swiper/modules';
import { Swiper, SwiperSlide } from 'swiper/react';
import type SwiperInstance from 'swiper';
import 'swiper/css';

export interface VerticalStorySlide {
  id: string;
  content: ReactNode;
  label?: string;
}

export interface VerticalStorySliderProps {
  label: string;
  slides: readonly VerticalStorySlide[];
  className?: string;
  slideClassName?: string;
  direction?: 'vertical' | 'horizontal';
  motionPreference?: 'system' | 'always';
  allowDocumentScrollAtEdges?: boolean;
  onActiveIndexChange?: (index: number) => void;
  showPagination?: boolean;
  interactionDisabled?: boolean;
  selectedIndex?: number;
  onReady?: () => void;
}

function releaseWheelAtSettledEdge(swiper: SwiperInstance, settled: boolean, allowDocumentScrollAtEdges: boolean) {
  const mousewheel = swiper.params.mousewheel;
  if (typeof mousewheel === 'object' && mousewheel) {
    mousewheel.releaseOnEdges = allowDocumentScrollAtEdges && settled && (swiper.isBeginning || swiper.isEnd);
  }
}

const EDGE_SCROLL_MS = 700;

function canScrollContent(element: HTMLElement, direction: number) {
  return direction > 0 ? element.scrollTop + element.clientHeight < element.scrollHeight - 1 : element.scrollTop > 1;
}

/** Full-viewport stories; retain the vertical default for existing consumers. */
export function VerticalStorySlider({ label, slides, className, slideClassName,
  direction = 'vertical',
  motionPreference = 'system', allowDocumentScrollAtEdges = true, onActiveIndexChange, showPagination = false,
  interactionDisabled = false, selectedIndex = -1, onReady }: VerticalStorySliderProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const swiperRef = useRef<SwiperInstance | null>(null);
  const paginationRef = useRef<HTMLElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(Math.max(0, selectedIndex));
  const [reducedMotion, setReducedMotion] = useState(() => typeof window !== 'undefined'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const animate = motionPreference === 'always' || !reducedMotion;

  useLayoutEffect(() => {
    const swiper = swiperRef.current;
    if (!swiper || swiper.destroyed || selectedIndex < 0 || selectedIndex === swiper.activeIndex) return;
    // Browser Forward can target a different slide while the dialog locks input.
    swiper.slideTo(selectedIndex, 0, true, true);
  }, [selectedIndex]);

  useEffect(() => {
    const pagination = paginationRef.current;
    if (!pagination) return;
    const revealCurrent = () => {
      const current = pagination.querySelector<HTMLElement>('[aria-current="step"]');
      if (!current) return;
      const bounds = pagination.getBoundingClientRect();
      const button = current.getBoundingClientRect();
      // Scroll only the indicator strip, never the page or its fixed shell.
      const left = button.left < bounds.left ? button.left - bounds.left
        : button.right > bounds.right ? button.right - bounds.right : 0;
      const top = button.top < bounds.top ? button.top - bounds.top
        : button.bottom > bounds.bottom ? button.bottom - bounds.bottom : 0;
      if (left || top) pagination.scrollBy({ left, top, behavior: 'instant' });
    };
    revealCurrent();
    const observer = new ResizeObserver(revealCurrent);
    observer.observe(pagination);
    return () => observer.disconnect();
  }, [activeIndex, showPagination, slides]);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const areas = [...section.querySelectorAll<HTMLElement>('[data-story-scroll]')];
    const measure = () => areas.forEach((area) => {
      const overflowing = area.scrollHeight > area.clientHeight + 1;
      // Native touch scrolling owns an overflowing text area. Pagination remains
      // available outside it, so a swipe never skips unread content.
      area.classList.toggle('swiper-no-swiping', overflowing);
      area.tabIndex = overflowing ? 0 : -1;
    });
    measure();
    const observer = new ResizeObserver(measure);
    areas.forEach((area) => {
      observer.observe(area);
      if (area.firstElementChild) observer.observe(area.firstElementChild);
    });
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !(event.target instanceof Element)) return;
      const area = event.target.closest<HTMLElement>('[data-story-scroll]');
      if (area && event.deltaY !== 0 && Math.abs(event.deltaY) >= Math.abs(event.deltaX)
        && canScrollContent(area, event.deltaY)) event.stopPropagation();
    };
    section.addEventListener('wheel', onWheel, { capture: true, passive: true });
    return () => { observer.disconnect(); section.removeEventListener('wheel', onWheel, true); };
  }, [slides]);

  useEffect(() => {
    const swiper = swiperRef.current;
    if (!swiper || swiper.destroyed) return;
    if (interactionDisabled) swiper.disable();
    else swiper.enable();
  }, [interactionDisabled]);

  useLayoutEffect(() => {
    const swiper = swiperRef.current;
    if (!swiper || swiper.destroyed) return;
    // Swiper updates speed on prop changes but initializes parallax only once.
    // Settle a running transition before turning its transforms off. Otherwise
    // the wrapper can stay locked waiting for a cancelled transition's end.
    if (!animate) {
      swiper.setTransition(0);
      if (swiper.animating) swiper.wrapperEl.dispatchEvent(new Event('transitionend'));
      swiper.el.querySelectorAll<HTMLElement>('[data-swiper-parallax], [data-swiper-parallax-scale]').forEach(element => {
        element.style.removeProperty('transform');
        element.style.removeProperty('opacity');
      });
    }
    swiper.params.parallax = { enabled: animate };
    if (animate) {
      swiper.updateSlidesProgress();
      swiper.setTranslate(swiper.translate);
    }
  }, [animate]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReducedMotion(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const section = sectionRef.current;
    if (!section || !animate || !allowDocumentScrollAtEdges || interactionDisabled) return;
    let frame = 0;
    let exiting = false;
    const onWheel = (event: WheelEvent) => {
      const swiper = swiperRef.current;
      if (!swiper || swiper.destroyed || swiper.el.closest('[inert]')) return;
      if (exiting) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (event.ctrlKey || event.deltaY <= 0 || Math.abs(event.deltaY) <= Math.abs(event.deltaX)
        || !swiper.isEnd || swiper.animating) return;
      const maximum = document.documentElement.scrollHeight - window.innerHeight;
      const sectionEnd = section.getBoundingClientRect().bottom + window.scrollY;
      const destination = Math.min(sectionEnd, maximum);
      const start = window.scrollY;
      if (destination - start < 1) return;
      event.preventDefault();
      event.stopPropagation();
      exiting = true;
      let startedAt: number | null = null;
      const step = (now: number) => {
        startedAt ??= now;
        const progress = Math.min((now - startedAt) / EDGE_SCROLL_MS, 1);
        const eased = progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2;
        window.scrollTo(0, start + (destination - start) * eased);
        if (progress < 1) frame = window.requestAnimationFrame(step);
        else exiting = false;
      };
      frame = window.requestAnimationFrame(step);
    };
    section.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => {
      window.cancelAnimationFrame(frame);
      section.removeEventListener('wheel', onWheel, true);
    };
  }, [allowDocumentScrollAtEdges, animate, interactionDisabled]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (interactionDisabled) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable
        || target.closest('a, button, input, textarea, select, [role="dialog"]'))) return;
      const swiper = swiperRef.current;
      if (!swiper || swiper.destroyed || swiper.animating || swiper.el.closest('[inert]')) return;
      // Keep arrow keys native in scrollable panels outside the story, such as
      // a privacy notice at high text zoom. Body and story ancestors still navigate.
      if (target instanceof HTMLElement && !swiper.el.contains(target) && !target.contains(swiper.el)) return;
      const bounds = swiper.el.getBoundingClientRect();
      if (bounds.top > window.innerHeight / 2 || bounds.bottom < window.innerHeight / 2) return;
      const direction = event.key === 'ArrowDown' || event.key === 'ArrowRight'
        || event.key === 'PageDown' || (event.key === ' ' && !event.shiftKey)
        ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          || event.key === 'PageUp' || (event.key === ' ' && event.shiftKey) ? -1 : 0;
      if (!direction) return;
      const area = target instanceof Element ? target.closest<HTMLElement>('[data-story-scroll]') : null;
      if (area && canScrollContent(area, direction)) return;
      if ((direction > 0 && swiper.isEnd) || (direction < 0 && swiper.isBeginning)) {
        if (!allowDocumentScrollAtEdges) event.preventDefault();
        return;
      }
      event.preventDefault();
      if (!event.repeat) {
        window.scrollTo({ top: Math.max(0, swiper.el.getBoundingClientRect().top + window.scrollY), behavior: 'instant' });
        if (direction > 0) swiper.slideNext();
        else swiper.slidePrev();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [allowDocumentScrollAtEdges, interactionDisabled]);

  const currentIndex = Math.min(activeIndex, Math.max(0, slides.length - 1));
  return <section aria-label={label} className={className} inert={interactionDisabled} ref={sectionRef}>
    <Swiper
      aria-label={label}
      className="vertical-story-slider"
      direction={direction}
      enabled={!interactionDisabled}
      followFinger={false}
      initialSlide={Math.max(0, selectedIndex)}
      // Swiper treats a drag over 300 ms as a long swipe. Keep deliberate
      // slow gestures usable while ignoring a small drift during a press.
      longSwipesRatio={0.1}
      modules={[Mousewheel, Parallax]}
      mousewheel={{ forceToAxis: direction === 'vertical', releaseOnEdges: false }}
      observeParents
      observer
      onSlideChange={(swiper) => {
        setActiveIndex(swiper.activeIndex);
        onActiveIndexChange?.(swiper.activeIndex);
        releaseWheelAtSettledEdge(swiper, false, allowDocumentScrollAtEdges);
        const top = swiper.el.getBoundingClientRect().top + window.scrollY;
        if (Math.abs(window.scrollY - top) > 1) window.scrollTo({ top, behavior: animate ? 'smooth' : 'instant' });
      }}
      onSlideChangeTransitionEnd={(swiper) => releaseWheelAtSettledEdge(swiper, true, allowDocumentScrollAtEdges)}
      onSwiper={(swiper) => {
        swiperRef.current = swiper;
        if (interactionDisabled) swiper.disable();
        releaseWheelAtSettledEdge(swiper, true, allowDocumentScrollAtEdges);
        onReady?.();
      }}
      parallax={animate}
      watchSlidesProgress
      preventInteractionOnTransition
      speed={animate ? 1200 : 0}
      tabIndex={0}
      touchReleaseOnEdges={allowDocumentScrollAtEdges}
    >
      {slides.map((slide, index) => <SwiperSlide className={slideClassName} inert={index !== currentIndex}
        key={slide.id} tag="article">{slide.content}</SwiperSlide>)}
    </Swiper>
    {showPagination && slides.length > 1 ? <nav aria-label={label} className="vertical-story-slider__pagination" ref={paginationRef}>
      {slides.map((slide, index) => <button aria-current={index === currentIndex ? 'step' : undefined}
        aria-label={slide.label ?? `${label} ${index + 1}`} className="vertical-story-slider__page"
        key={slide.id} onClick={() => swiperRef.current?.slideTo(index)} type="button">
        <span aria-hidden="true" />
      </button>)}
    </nav> : null}
  </section>;
}
