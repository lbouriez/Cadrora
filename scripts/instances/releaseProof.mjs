import { setTimeout as wait } from 'node:timers/promises';
import { cloudflareJson } from './cloudflare.mjs';

const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu;
export function releaseMessage(release) {
  return ['Cadrora', release.instance, release.commit ?? 'archive', release.digest,
    (release.run ?? 'local') + '.' + (release.attempt ?? '1')].join(' ');
}

export async function activeVersion(auth, worker, release) {
  const prefix = 'accounts/' + auth.accountId + '/workers/scripts/' + worker;
  const { result } = await cloudflareJson(auth, prefix + '/deployments', 'Active Worker deployment');
  const deployment = result?.deployments?.[0];
  const active = deployment?.versions?.[0];
  if (!idPattern.test(deployment?.id) || !Array.isArray(deployment.versions) || deployment.versions.length !== 1
    || active?.percentage !== 100 || !idPattern.test(active.version_id)) {
    throw new Error('Unknown or split Worker deployment. Check active versions.');
  }
  const { result: version } = await cloudflareJson(auth, prefix + '/versions/' + active.version_id, 'Worker version');
  if (version?.id !== active.version_id || version.annotations?.['workers/tag'] !== release.id
    || version.annotations?.['workers/message'] !== releaseMessage(release)) {
    throw new Error('The active Worker does not match this verified artifact and commit.');
  }
  return { versionId: version.id, deploymentId: deployment.id };
}

export async function verifyServing(release, { fetcher = fetch, pause = wait } = {}) {
  const url = 'https://' + release.hostname + '/cadrora-release.json?release=' + release.id;
  for (let attempt = 0; attempt <= 6; attempt++) {
    if (attempt) await pause(10_000);
    try {
      const response = await fetcher(url, { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (response.ok && response.headers.get('content-type')?.startsWith('application/json')
        && Number(response.headers.get('content-length')) < 1024 && (await response.json()).release === release.id) return;
    } catch { /* DNS or certificate may still be propagating. Repeat only this credential-free read. */ }
  }
  throw new Error('The hostname is not serving the verified release. Check DNS, TLS and the active Worker version.');
}
