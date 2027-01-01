import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';

interface Point { x: number; y: number }
interface Transform extends Point { scale: number }

const fit: Transform = { scale: 1, x: 0, y: 0 };
const maxScale = 5;
const doubleTapDelay = 280;

function distance(a: Point, b: Point) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clampOffset(offset: number, overflow: number) {
  const limit = Math.max(0, overflow / 2);
  return Math.max(-limit, Math.min(offset, limit));
}

// Pointer coordinates are relative to the centre of the fitted photo. Keep
// the same image point under the fingers as the pinch centre moves.
function anchoredTransform(start: Transform, anchor: Point, centre: Point, factor: number): Transform {
  const scale = Math.max(1, Math.min(maxScale, start.scale * factor));
  return {
    scale,
    x: centre.x - (anchor.x - start.x) * scale / start.scale,
    y: centre.y - (anchor.y - start.y) * scale / start.scale,
  };
}

/** Embla owns one-finger swipes at fit. Only transform the current photo, never the slide strip. */
export function usePhotoZoom(viewport: HTMLElement | undefined, photoKey: string, onTap: () => void) {
  const [zoomedPhoto, setZoomedPhoto] = useState<string | null>(null);
  const toggle = useRef<(() => void) | null>(null);
  const toggleZoom = useCallback(() => toggle.current?.(), []);
  const tap = useEffectEvent(onTap);

  useLayoutEffect(() => {
    const image = viewport?.querySelector<HTMLElement>('.photo-viewer__slide[aria-hidden="false"] .photo-viewer__image');
    if (!viewport || !image) return;

    const pointers = new Map<number, Point>();
    let bounds = viewport.getBoundingClientRect();
    let fitted = image.getBoundingClientRect();
    let transform = fit;
    let origin = fit;
    let anchor: Point = fit;
    let span = 0;
    let moved = false;
    let pendingTap: { point: Point; timer: number } | undefined;

    const cancelTap = () => {
      window.clearTimeout(pendingTap?.timer);
      pendingTap = undefined;
    };

    const apply = ({ scale, x, y }: Transform) => {
      const active = scale > 1;
      if (active !== (transform.scale > 1)) {
        viewport.toggleAttribute('data-zoomed', active);
        setZoomedPhoto(active ? photoKey : null);
      }
      transform = active ? {
        scale,
        x: clampOffset(x, fitted.width * scale - bounds.width),
        y: clampOffset(y, fitted.height * scale - bounds.height),
      } : fit;
      image.style.transform = active ? `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${scale})` : '';
    };

    const zoomAt = (point: Point) => {
      cancelTap();
      const factor = Math.max(2, bounds.width / fitted.width, bounds.height / fitted.height);
      apply(transform.scale > 1 ? fit : anchoredTransform(fit, point, point, factor));
    };
    toggle.current = () => zoomAt(fit);

    const pointOf = (event: PointerEvent) => ({
      x: event.clientX - bounds.left - bounds.width / 2,
      y: event.clientY - bounds.top - bounds.height / 2,
    });
    const gesture = () => {
      const [a, b] = pointers.values();
      if (!a || !b) return { centre: a ?? fit, distance: 0 };
      return { centre: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: distance(a, b) };
    };
    const start = () => {
      const current = gesture();
      origin = transform;
      anchor = current.centre;
      span = current.distance;
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || pointers.size >= 2) return;
      viewport.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, pointOf(event));
      moved = pointers.size > 1;
      if (moved) cancelTap();
      start();
    };
    const move = (event: PointerEvent) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, pointOf(event));
      const current = gesture();
      if (!moved && distance(current.centre, anchor) < 8) return;
      moved = true;
      cancelTap();
      if (span || origin.scale > 1) {
        apply(anchoredTransform(origin, anchor, current.centre, span ? current.distance / span : 1));
      }
    };
    const end = (event: PointerEvent) => {
      if (!pointers.delete(event.pointerId)) return;
      if (pointers.size) { start(); return; }
      const point = pointOf(event);
      if (moved || event.type !== 'pointerup' || distance(point, anchor) >= 8) return;
      if (pendingTap && distance(pendingTap.point, point) < 32) {
        zoomAt(point);
      } else {
        cancelTap();
        pendingTap = { point, timer: window.setTimeout(() => { pendingTap = undefined; tap(); }, doubleTapDelay) };
      }
    };
    const reset = () => {
      cancelTap();
      pointers.clear();
      apply(fit);
    };
    const observer = new ResizeObserver(() => {
      const next = viewport.getBoundingClientRect();
      if (next.width !== bounds.width || next.height !== bounds.height) {
        reset();
        fitted = image.getBoundingClientRect();
      }
      bounds = next;
    });
    observer.observe(viewport);
    viewport.addEventListener('pointerdown', down);
    viewport.addEventListener('pointermove', move);
    viewport.addEventListener('pointerup', end);
    viewport.addEventListener('pointercancel', end);
    viewport.addEventListener('lostpointercapture', end);
    return () => {
      observer.disconnect();
      viewport.removeEventListener('pointerdown', down);
      viewport.removeEventListener('pointermove', move);
      viewport.removeEventListener('pointerup', end);
      viewport.removeEventListener('pointercancel', end);
      viewport.removeEventListener('lostpointercapture', end);
      toggle.current = null;
      reset();
    };
  }, [viewport, photoKey]);

  return { zoomed: zoomedPhoto === photoKey, toggleZoom };
}
