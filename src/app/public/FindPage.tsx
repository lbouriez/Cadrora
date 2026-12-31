import './find.css';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router-dom';

import type { DetectedFace, FaceInference } from '../../browser/faces';
import type { FaceSearchMatch } from '../../shared/schemas';
import { galleryDeadlineLabel } from '../../shared/galleryLifecycle';
import type { PublicEvent } from '../../shared/schemas/gallery';
import { useFaceSearchAccess } from './useFaceSearchAccess';
import { BackLink, Button, ProgressivePhoto, Spinner } from '../components';
import { Carousel } from '../components/Carousel';
import { BrandPhoto } from './BrandPhoto';
import { getPublicEvent } from './api';
import { readFaceSearchResults, saveFaceSearchResults } from './faceSearchSession';
import { getRelatedPhotos, searchEventFaces } from './FindApi';
import { PublicLayout } from './PublicLayout';
import { siteProfile } from './siteProfile';

type RelatedPhoto = Awaited<ReturnType<typeof getRelatedPhotos>>['photos'][number];
const demoPortraits = [
  { src: '/demo/face-search/test-portrait-amelia.webp', label: 'faceFind.usePortraitAmelia' },
  { src: '/demo/face-search/test-portrait-daniel.webp', label: 'faceFind.usePortraitDaniel' },
  { src: '/demo/face-search/test-portrait-nora.webp', label: 'faceFind.usePortraitNora' },
] as const;

export function FindPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const { t } = useTranslation();
  const event = useQuery({ queryFn: () => getPublicEvent(slug), queryKey: ['public-event', slug],
    enabled: slug.length > 0, retry: false, refetchOnMount: 'always' });
  const available = useFaceSearchAccess(event.data);
  if (event.isPending) return <PublicLayout><Spinner label={t('gallery.loading')} /></PublicLayout>;
  if (event.isError || !event.data || !available) return <PublicLayout>
    <BackLink to={`/e/${slug}`}>{t('faceFind.back')}</BackLink>
    <p role="alert">{t('faceFind.indexUnavailable')}</p>
  </PublicLayout>;
  return <FaceSearch event={event.data} key={slug} slug={slug} />;
}

function FaceSearch({ event, slug }: { event: PublicEvent; slug: string }) {
  const { t, i18n } = useTranslation();
  const nearbySearchEnabled = event.nearbySearchEnabled;
  const restoredResults = useMemo(() => readFaceSearchResults(slug), [slug]);
  const [consent, setConsent] = useState(false);
  const [image, setImage] = useState<ImageBitmap | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [faces, setFaces] = useState<DetectedFace[]>([]);
  const [selected, setSelected] = useState(0);
  const [engine, setEngine] = useState<FaceInference | null>(null);
  const [embedding, setEmbedding] = useState<number[] | null>(null);
  const [searchCompleted, setSearchCompleted] = useState(restoredResults.matchedPhotos.length > 0);
  const [matches, setMatches] = useState<FaceSearchMatch[]>(() => (
    restoredResults.matchedPhotos.map((photo) => ({ ...photo, score: 0 }))
  ));
  const [cursor, setCursor] = useState<string | null>(null);
  const [related, setRelated] = useState<RelatedPhoto[]>(restoredResults.nearbyPhotos);
  const [relatedBusy, setRelatedBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraSupported] = useState(() => (
    typeof navigator !== 'undefined'
    && typeof navigator.mediaDevices !== 'undefined'
    && 'getUserMedia' in navigator.mediaDevices
  ));
  const [cameraError, setCameraError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const cameraStream = useRef<MediaStream | null>(null);
  const consentGiven = useRef(false);
  const workVersion = useRef(0);
  const sampleRequest = useRef<AbortController | null>(null);

  useEffect(() => () => {
    image?.close();
    if (preview) URL.revokeObjectURL(preview);
  }, [image, preview]);

  useEffect(() => () => { embedding?.fill(0); }, [embedding]);
  useEffect(() => () => { void engine?.release(); }, [engine]);

  useEffect(() => () => {
    consentGiven.current = false;
    workVersion.current++;
    sampleRequest.current?.abort();
    cameraStream.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (!cameraOpen || !video.current || !cameraStream.current) return;
    video.current.srcObject = cameraStream.current;
    void video.current.play().catch(() => undefined);
  }, [cameraOpen]);

  const stopCamera = () => {
    cameraStream.current?.getTracks().forEach((track) => track.stop());
    cameraStream.current = null;
    setCameraOpen(false);
  };

  const startCamera = async () => {
    if (!consentGiven.current) return;
    if (!cameraSupported) {
      setCameraError(t('faceFind.cameraUnavailable'));
      return;
    }
    setCameraError(null);
    try {
      cameraStream.current = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'user' } });
      if (!consentGiven.current) { stopCamera(); return; }
      setCameraOpen(true);
    } catch {
      if (consentGiven.current) setCameraError(t('faceFind.cameraFailed'));
    }
  };

  const chooseFile = async (file: File | undefined) => {
    if (!file || !consentGiven.current) return;
    const version = ++workVersion.current;
    setError(null);
    const nextPreview = URL.createObjectURL(file);
    try {
      const bitmap = await createImageBitmap(file);
      if (!consentGiven.current || version !== workVersion.current) {
        bitmap.close(); URL.revokeObjectURL(nextPreview); return;
      }
      setImage(bitmap);
      setPreview(nextPreview);
      setFaces([]);
      setMatches([]);
      setRelated([]);
      setEmbedding(null);
      setSearchCompleted(false);
      setCursor(null);
      setRelatedBusy(false);
    } catch {
      URL.revokeObjectURL(nextPreview);
      if (consentGiven.current && version === workVersion.current) setError(t('faceFind.unavailable'));
    }
  };

  const changeConsent = (value: boolean) => {
    consentGiven.current = value;
    setConsent(value);
    if (value) return;
    workVersion.current++;
    sampleRequest.current?.abort();
    sampleRequest.current = null;
    stopCamera();
    if (fileInput.current) fileInput.current.value = '';
    setEngine(null);
    setImage(null); setPreview(null); setFaces([]); setEmbedding(null);
    setMatches([]); setRelated([]); setSearchCompleted(false); setCursor(null);
    setBusy(false); setRelatedBusy(false); setError(null); setCameraError(null);
    saveFaceSearchResults(slug, []);
  };

  const chooseDemoPortrait = async (src: typeof demoPortraits[number]['src']) => {
    if (!consentGiven.current || !siteProfile.demo.enabled || slug !== 'find-your-photos') return;
    sampleRequest.current?.abort();
    const controller = new AbortController();
    sampleRequest.current = controller;
    setBusy(true); setError(null);
    try {
      // Only bundled fictional portraits enter this path; never fetch a visitor URL.
      const response = await fetch(src, { signal: controller.signal, credentials: 'omit' });
      if (!response.ok) throw new Error('Sample portrait unavailable');
      const blob = await response.blob();
      if (controller.signal.aborted || !consentGiven.current) return;
      await chooseFile(new File([blob], 'sample-portrait.webp', { type: 'image/webp' }));
    } catch {
      if (!controller.signal.aborted && consentGiven.current) setError(t('faceFind.sampleUnavailable'));
    } finally {
      if (sampleRequest.current === controller) { sampleRequest.current = null; setBusy(false); }
    }
  };

  const analyze = async () => {
    if (!image || !consentGiven.current) return;
    const version = workVersion.current;
    setBusy(true);
    setError(null);
    try {
      const inference = engine ?? await (await import('../../browser/faces')).FaceInference.load();
      if (!consentGiven.current || version !== workVersion.current) {
        if (!engine) await inference.release();
        return;
      }
      setEngine(inference);
      const detected = await inference.detect(image);
      if (!consentGiven.current || version !== workVersion.current) return;
      setFaces(detected);
      setSelected(0);
      if (detected.length === 0) setError(t('faceFind.noFaces'));
    } catch {
      if (consentGiven.current && version === workVersion.current) setError(t('faceFind.unavailable'));
    } finally {
      if (version === workVersion.current) setBusy(false);
    }
  };

  const captureCamera = async () => {
    const source = video.current;
    if (!source?.videoWidth || !source.videoHeight) {
      setCameraError(t('faceFind.cameraFailed'));
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    canvas.getContext('2d')?.drawImage(source, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) {
      setCameraError(t('faceFind.cameraFailed'));
      return;
    }
    await chooseFile(new File([blob], 'selfie.jpg', { type: 'image/jpeg' }));
    stopCamera();
  };

  const runSearch = async (nextCursor?: string) => {
    const face = faces[selected];
    if (!image || !engine || !face || !consentGiven.current) return;
    const version = workVersion.current;
    setBusy(true);
    setError(null);
    try {
      const vector = embedding ?? await engine.embed(image, face);
      if (!consentGiven.current || version !== workVersion.current) {
        vector.fill(0);
        return;
      }
      setEmbedding(vector);
      const response = await searchEventFaces(slug, vector, nextCursor);
      if (!consentGiven.current || version !== workVersion.current) return;
      const deduplicated = new Map(matches.map((match) => [match.photoId, match]));
      for (const match of response.matches) {
        const prior = deduplicated.get(match.photoId);
        if (!prior || match.score > prior.score) deduplicated.set(match.photoId, match);
      }
      const nextMatches = [...deduplicated.values()].sort((left, right) => right.score - left.score);
      setMatches(nextMatches);
      saveFaceSearchResults(slug, nextMatches, related);
      setCursor(response.nextCursor);
      setSearchCompleted(true);
      if (!nearbySearchEnabled) {
        setRelated([]);
        saveFaceSearchResults(slug, nextMatches, []);
        return;
      }
      setRelatedBusy(true);
      void Promise.allSettled(response.matches.map((match) => getRelatedPhotos(slug, match.photoId)))
        .then((responses) => {
          if (!consentGiven.current || version !== workVersion.current) return;
          const matchIds = new Set(nextMatches.map((match) => match.photoId));
          setRelated((current) => {
            const deduplicatedRelated = new Map(current.map((candidate) => [candidate.photoId, candidate]));
            for (const result of responses) {
              if (result.status !== 'fulfilled') continue;
              for (const candidate of result.value.photos) {
                if (!matchIds.has(candidate.photoId)) deduplicatedRelated.set(candidate.photoId, candidate);
              }
            }
            const nextRelated = [...deduplicatedRelated.values()];
            saveFaceSearchResults(slug, nextMatches, nextRelated);
            return nextRelated;
          });
        })
        .finally(() => { if (version === workVersion.current) setRelatedBusy(false); });
    } catch {
      if (consentGiven.current && version === workVersion.current) {
        setSearchCompleted(false); setError(t('faceFind.unavailable'));
      }
    } finally {
      if (version === workVersion.current) setBusy(false);
    }
  };

  const selectFace = (index: number) => {
    if (busy) return;
    workVersion.current++;
    setSelected(index);
    setEmbedding(null);
    setSearchCompleted(false);
    setMatches([]);
    setRelated([]);
    setRelatedBusy(false);
    setCursor(null);
  };

  return (
    <PublicLayout>
      <section className="face-find">
        <BackLink to={`/e/${slug}`}>{t('faceFind.back')}</BackLink>
        <header className="face-find__intro">
          <p className="site-eyebrow">{t('faceFind.eyebrow')}</p>
          <h1>{t('faceFind.title')}</h1>
          <p>{t('faceFind.privacy')}</p>
          <p>{t('faceFind.processing')}</p>
          {event.faceSearchExpiresAt ? <p>{t('faceFind.expiresAt', {
            date: galleryDeadlineLabel(Date.parse(event.faceSearchExpiresAt), i18n.language, event.timezone),
          })}</p> : event.id === 'demo-ai-face-search' ? <p>{t('faceFind.demoIndex')}</p> : null}
        </header>
        <div className="face-find__start-card">
          <h2>{t('faceFind.startTitle')}</h2>
          <label className="face-find__consent">
            <input checked={consent} onChange={(event) => changeConsent(event.target.checked)} type="checkbox" />
            <span>{t('faceFind.consent')}</span>
          </label>
          <div className="face-find__actions">
            <Button disabled={!consent || busy || !cameraSupported} onClick={() => void startCamera()}>{t('faceFind.selfie')}</Button>
            <Button disabled={!consent || busy} onClick={() => fileInput.current?.click()} variant="secondary">{t('faceFind.choose')}</Button>
            <input accept="image/jpeg,image/png,image/webp" disabled={!consent} hidden onChange={(event) => void chooseFile(event.target.files?.[0])} ref={fileInput} type="file" />
          </div>
          {!cameraSupported ? <p className="face-find__camera-message">{t('faceFind.cameraUnavailable')}</p> : null}
          {cameraError ? <p className="face-find__camera-message" role="alert">{cameraError}</p> : null}
        </div>
        {cameraOpen ? <section className="face-find__camera"><p>{t('faceFind.cameraAccess')}</p><video autoPlay muted playsInline ref={video} /><div className="face-find__actions"><Button onClick={() => void captureCamera()}>{t('faceFind.capture')}</Button><Button onClick={stopCamera} variant="secondary">{t('faceFind.cancelCamera')}</Button></div></section> : null}
        {siteProfile.demo.enabled && slug === 'find-your-photos' ? <aside className="face-find__test-portraits">
          <h2>{t('faceFind.testPortraits')}</h2>
          <p>{t('faceFind.testPortraitsHelp')}</p>
          <div className="face-find__test-links">
            {demoPortraits.map(portrait => <button className="face-find__test-card" disabled={!consent || busy}
              key={portrait.src} onClick={() => void chooseDemoPortrait(portrait.src)} type="button">
              <BrandPhoto alt="" className="face-find__test-photo" sizes="64px" src={portrait.src} />
              <span>{t(portrait.label)}</span>
            </button>)}
          </div>
        </aside> : null}
        {preview ? (
          <div className="face-find__preview-stage">
            <ProgressivePhoto alt={t('faceFind.imageAlt')} className="face-find__preview" fit="contain"
              {...(image ? { height: image.height, width: image.width } : {})}
              immediate sizes="(max-width: 48rem) 100vw, 60vw" src={preview} />
            {image && faces.length > 0 ? (
              <div aria-label={t('faceFind.detectedFaces')} className="face-find__face-overlay">
                {faces.map((face, index) => (
                  <button
                    aria-label={t('faceFind.faceNumber', { number: index + 1 })}
                    aria-pressed={selected === index}
                    className="face-find__face-box"
                    disabled={busy}
                    key={`${face.box.x}-${face.box.y}`}
                    onClick={() => selectFace(index)}
                    style={{
                      height: `${Math.min(100, (face.box.height / image.height) * 100)}%`,
                      left: `${Math.max(0, (face.box.x / image.width) * 100)}%`,
                      top: `${Math.max(0, (face.box.y / image.height) * 100)}%`,
                      width: `${Math.min(100, (face.box.width / image.width) * 100)}%`,
                    }}
                    type="button"
                  >
                    <span>{faces.length === 1 ? '✓' : index + 1}</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        {image ? <Button disabled={!consent || busy} onClick={() => void analyze()}>{t('faceFind.analyze')}</Button> : null}
        {busy ? <><Spinner label={t('faceFind.loadingModels')} /><p>{t('faceFind.loadingModels')}</p></> : null}
        {error ? <p role="alert">{error}</p> : null}
        {faces.length > 0 ? (
          <section aria-live="polite" className="face-find__faces">
            <div>
              <h2>{faces.length === 1 ? t('faceFind.oneFaceFound') : t('faceFind.facesFound', { count: faces.length })}</h2>
              <p>{faces.length === 1 ? t('faceFind.oneFaceHelp') : t('faceFind.chooseFace')}</p>
            </div>
            {faces.length > 1 ? <p className="face-find__selected-face">{t('faceFind.selectedFace', { number: selected + 1 })}</p> : null}
            <Button disabled={!consent || busy} onClick={() => void runSearch()}>{t('faceFind.search')}</Button>
          </section>
        ) : null}
        {matches.length > 0 ? (
          <section className="face-find__results" id="face-search-results">
            <div className="face-find__results-heading">
              <div>
                <h2>{t('faceFind.possibleMatches')}</h2>
                <p>{t('faceFind.resultCount', { count: matches.length })}</p>
              </div>
              <Link className="button button--secondary" to={`/e/${slug}?view=matches`}>{t('faceFind.seeAll')}</Link>
            </div>
            <p>{t('faceFind.possibleHelp')}</p>
            <Carousel className="face-results-carousel" label={t('faceFind.possibleMatches')} nextLabel={t('faceFind.nextResult')} previousLabel={t('faceFind.previousResult')}>
              {matches.map((match) => (
                <Link className="face-result" key={match.photoId} to={`/e/${slug}/photo/${match.photoId}?view=matches&return=find`}>
                  <ProgressivePhoto alt={t('faceFind.matchAlt')} className="face-result__photo" sizes="(max-width: 38rem) 100vw, 33vw" src={match.thumbnailUrl} />
                  <span className="face-result__label">{t('faceFind.openMatch')}</span>
                </Link>
              ))}
            </Carousel>
            {cursor ? <Button disabled={busy} onClick={() => void runSearch(cursor)}>{t('faceFind.more')}</Button> : null}
          </section>
        ) : searchCompleted && !busy ? <p>{t('faceFind.noMatches')}</p> : null}
        {nearbySearchEnabled && relatedBusy ? <p role="status">{t('faceFind.loadingNearby')}</p> : null}
        {nearbySearchEnabled && related.length > 0 ? (
          <section className="face-find__nearby">
            <h2>{t('faceFind.nearby')}</h2>
            <p>{t('faceFind.nearbyFound', { count: related.length })}</p>
            <Carousel className="face-results-carousel" label={t('faceFind.nearby')} nextLabel={t('faceFind.nextNearby')} previousLabel={t('faceFind.previousNearby')}>
              {related.map((photo) => (
                <Link className="face-result" key={photo.photoId} to={`/e/${slug}/photo/${photo.photoId}?view=matches&return=find`}>
                  <ProgressivePhoto alt={t('faceFind.nearbyAlt')} className="face-result__photo" sizes="(max-width: 38rem) 100vw, 33vw" src={photo.thumbnailUrl} />
                  <span className="face-result__label">{t('faceFind.openNearby')}</span>
                </Link>
              ))}
            </Carousel>
          </section>
        ) : null}
      </section>
    </PublicLayout>
  );
}
