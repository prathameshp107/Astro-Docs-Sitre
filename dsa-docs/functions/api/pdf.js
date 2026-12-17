const DEFAULT_RELEASE_BASE =
  'https://github.com/prathameshp107/Astro-Docs-Sitre/releases/download/v1.0.0-study-notes';

const SAFE_FILE_RE = /^[a-zA-Z0-9._-]+\.pdf$/;
const REDIRECT_TTL_MS = 10 * 60 * 1000;
const resolvedUrlCache = new Map();

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range',
  };
}

async function resolveAssetUrl(releaseBase, file, forceRefresh = false) {
  const cacheKey = `${releaseBase}/${file}`;
  const cached = resolvedUrlCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.url;
  }

  const entryUrl = `${releaseBase}/${encodeURIComponent(file)}`;
  const res = await fetch(entryUrl, {
    method: 'HEAD',
    redirect: 'manual',
    headers: { 'User-Agent': 'InterviewPrepBuddy-PDF-Proxy/1.0' },
  });

  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    if (location) {
      resolvedUrlCache.set(cacheKey, {
        url: location,
        expiresAt: Date.now() + REDIRECT_TTL_MS,
      });
      return location;
    }
  }

  return entryUrl;
}

async function fetchUpstream(releaseBase, file, method, rangeHeader) {
  const headers = { 'User-Agent': 'InterviewPrepBuddy-PDF-Proxy/1.0' };
  if (rangeHeader) {
    headers.Range = rangeHeader;
  }

  let targetUrl = await resolveAssetUrl(releaseBase, file, false);
  let upstream = await fetch(targetUrl, { method, headers });

  if (upstream.status === 401 || upstream.status === 403) {
    resolvedUrlCache.delete(`${releaseBase}/${file}`);
    targetUrl = await resolveAssetUrl(releaseBase, file, true);
    upstream = await fetch(targetUrl, { method, headers });
  }

  return upstream;
}

export async function onRequest(context) {
  const { request, env } = context;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders() });
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
    });
  }

  const url = new URL(request.url);
  const file = (url.searchParams.get('file') || '').trim();

  if (!file || !SAFE_FILE_RE.test(file) || file.includes('..')) {
    return new Response(JSON.stringify({ error: 'Invalid PDF filename' }), {
      status: 400,
      headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
    });
  }

  try {
    const rawHost = (env?.PUBLIC_PDF_HOST || DEFAULT_RELEASE_BASE).trim().replace(/\/$/, '');
    const releaseBase = rawHost.startsWith('http') ? rawHost : DEFAULT_RELEASE_BASE;
    const rangeHeader = request.headers.get('range');
    const upstream = await fetchUpstream(releaseBase, file, request.method, rangeHeader);

    if (!upstream.ok && upstream.status !== 206) {
      return new Response(JSON.stringify({ error: `Upstream returned ${upstream.status}` }), {
        status: upstream.status === 404 ? 404 : 502,
        headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
      });
    }

    const outHeaders = new Headers(corsHeaders());
    outHeaders.set('Content-Type', 'application/pdf');
    outHeaders.set('Content-Disposition', `inline; filename="${file}"`);
    outHeaders.set('Accept-Ranges', 'bytes');
    outHeaders.set('Cache-Control', 'public, max-age=86400, s-maxage=86400');
    outHeaders.set('X-Robots-Tag', 'noindex, nofollow');

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) outHeaders.set('Content-Length', contentLength);

    const contentRange = upstream.headers.get('content-range');
    if (contentRange) outHeaders.set('Content-Range', contentRange);

    return new Response(request.method === 'HEAD' ? null : upstream.body, {
      status: upstream.status,
      headers: outHeaders,
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: 'Failed to load PDF from storage' }), {
      status: 502,
      headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
    });
  }
}
