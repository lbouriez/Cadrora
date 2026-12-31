import { setTimeout as wait } from 'node:timers/promises';
import { cloudflareJson, requireCompleteList } from './cloudflare.mjs';
import { assertSiteDocument } from './siteDocument.mjs';
import { instanceResourceNames } from './instanceConfig.mjs';

const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/iu;
export function releaseMessage(release) {
  // Cloudflare truncates workers/message at 100 bytes. The full artifact
  // digest stays in the receipt and contributes to the opaque workers/tag.
  const message = [release.instance, release.commit ?? 'archive',
    (release.run ?? 'local') + '.' + (release.attempt ?? '1')].join(' ');
  if (Buffer.byteLength(message) > 100) throw new Error('Worker version message exceeds 100 bytes.');
  return message;
}

export async function activeVersion(auth, worker, release) {
  if (worker !== instanceResourceNames(release.instance).worker) throw new Error('Unexpected Worker target.');
  const { deployment, active, prefix } = await currentDeployment(auth, worker);
  const { result: version } = await cloudflareJson(auth, prefix + '/versions/' + active.version_id, 'Worker version');
  if (version?.id !== active.version_id || version.annotations?.['workers/tag'] !== release.id
    || version.annotations?.['workers/message'] !== releaseMessage(release)) {
    throw new Error('The active Worker does not match this verified artifact and commit.');
  }
  return { versionId: version.id, deploymentId: deployment.id };
}

export async function currentDeployment(auth, worker) {
  const prefix = 'accounts/' + auth.accountId + '/workers/scripts/' + worker;
  const { result, result_info: info } = await cloudflareJson(auth, prefix + '/deployments', 'Active Worker deployment');
  // The first deployment serves traffic. A later history entry cannot prove it.
  const counts = ['page', 'per_page', 'count', 'total_count', 'total_pages']
    .map(key => Number.isSafeInteger(info?.[key]) ? info[key] : '-').join('/');
  const size = Array.isArray(result?.deployments) ? result.deployments.length : 'missing';
  const [deployment] = requireCompleteList(result?.deployments, info ?? undefined,
    'Active Worker deployment (entries=' + size + ', page/size/count/total/pages=' + counts + ')');
  const active = deployment?.versions?.[0];
  if (typeof deployment?.id !== 'string' || !idPattern.test(deployment.id)
    || !Array.isArray(deployment.versions) || deployment.versions.length !== 1
    || active?.percentage !== 100 || typeof active.version_id !== 'string' || !idPattern.test(active.version_id)) {
    throw new Error('Unknown or split Worker deployment. Check active versions.');
  }
  return { deployment, active, prefix };
}

export async function verifyServing(release, { fetcher = fetch, pause = wait } = {}) {
  const url = 'https://' + release.hostname + '/cadrora-release.json?release=' + release.id;
  for (let attempt = 0; attempt <= 6; attempt++) {
    if (attempt) await pause(10_000);
    try {
      const options = { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10_000) };
      const response = await fetcher(url, options);
      if (!response.ok || !response.headers.get('content-type')?.startsWith('application/json')
        || Number(response.headers.get('content-length')) >= 1024 || (await response.json()).release !== release.id) continue;
      const home = await fetcher('https://' + release.hostname + '/?release=' + release.id, options);
      if (home.status !== 200 || !home.headers.get('content-type')?.startsWith('text/html')) continue;
      assertSiteDocument(await home.text(), release);
      return;
    } catch { /* DNS or certificate may still be propagating. Repeat only this credential-free read. */ }
  }
  throw new Error('The hostname is not serving the verified release. Check DNS, TLS and the active Worker version.');
}
