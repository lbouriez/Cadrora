import { setTimeout as delay } from 'node:timers/promises';
import { cloudflareJson } from '../instances/cloudflare.mjs';
import { inspectHostname } from '../instances/domain.mjs';
import { instanceResourceNames } from '../instances/instanceConfig.mjs';
import { inspectResources } from '../instances/resources.mjs';
import { assertArchive } from './data.mjs';

// This adapter only receives application-owned SELECT statements. A backup
// must never run a provider migration or take possession of a matching name.
export async function remoteReader(target, auth) {
  const check = async (expected) => {
    const host = await inspectHostname(auth, target.hostname, instanceResourceNames(target.instance).worker);
    assertArchive(host.domainId, 'The source host is not attached to the expected studio.');
    return inspectResources(auth, host, target, { expected });
  };
  const resources = await check();
  assertArchive(resources.workerExists, 'A verified studio is required.');
  const root = 'accounts/' + auth.accountId;
  const d1 = root + '/d1/database/' + resources.databaseId + '/query';
  const storage = 'https://api.cloudflare.com/client/v4/' + root + '/r2/buckets/' + resources.names.mediaBucket + '/objects/';
  let next = 0;
  async function pace() {
    // A 2,000-photo gallery may require thousands of individual object reads.
    // Stay below the shared API rate even over a fast connection.
    const pause = next - Date.now();
    if (pause > 0) await delay(pause);
    next = Date.now() + 300;
  }
  return {
    async query(sql, params = []) {
      assertArchive(/^SELECT /u.test(sql) && !sql.includes(';'), 'Only a single read query is supported.');
      await pace();
      const response = await cloudflareJson(auth, d1, 'D1 export', { method: 'POST', body: { sql, params } });
      const [result] = response.result;
      assertArchive(response.result.length === 1 && result.success === true &&
        Array.isArray(result.results) && !result.meta?.changes, 'Invalid D1 response.');
      return result.results;
    },
    async object(key) {
      const path = key.split('/').map(encodeURIComponent).join('/');
      await pace();
      const response = await (auth.fetcher ?? fetch)(storage + path, {
        method: 'GET', redirect: 'error', headers: { Authorization: 'Bearer ' + auth.token },
        signal: AbortSignal.timeout(300_000),
      }).catch(() => null);
      assertArchive(response?.status === 200 && response.body, 'Could not read the referenced private R2 object.');
      return response.body;
    },
    recheck: () => check(resources),
  };
}
