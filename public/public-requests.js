// Start optional metadata independently of the application bundle. Never request images here.
(() => {
  if (window.cadroraPublicRequestsConsumed) return;
  const pathname = window.location.pathname.replace(/^\/(?:fr|en)(?=\/|$)/u, '').replace(/\/$/u, '') || '/';
  if (!/^\/(?:about|services|portfolio(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?|galleries|contact|privacy)?$/u.test(pathname)) return;
  // A cached HTML document may still boot the previous strict client.
  const headers = window.document?.currentScript?.dataset.cadroraFormat === '2' ? { 'X-Cadrora-Format': '2' } : {};
  const requests = new Map();
  window.cadroraInitialPublicRequests = requests;
  const urls = ['/api/v1/site'];
  if (pathname === '/' || pathname === '/services') urls.push('/api/v1/services');
  for (const url of urls) {
    const snapshot = url === '/api/v1/site' ? window.document?.getElementById('cadrora-initial-site') : null;
    if (snapshot) {
      requests.set(url, Promise.resolve(new Response(snapshot.textContent, { headers: { 'Content-Type': 'application/json' } })));
      snapshot.remove();
      continue;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const requestHeaders = url === '/api/v1/services' && window.document?.currentScript?.dataset.tariffIds === '1'
      ? { ...headers, 'X-Cadrora-Tariff-Ids': '1' } : headers;
    requests.set(url, fetch(url, { headers: requestHeaders, signal: controller.signal }).then(async (response) => {
      // Finish the small metadata body inside the deadline. The application may
      // start later; keep a buffered Response whose body cannot then be aborted.
      const body = await response.arrayBuffer();
      return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
    }).catch(() => Response.error()).finally(() => clearTimeout(timer)));
  }
})();
