const { Readable } = require('node:stream');

const DEFAULT_RELEASE_BASE =
  'https://github.com/prathameshp107/Astro-Docs-Sitre/releases/download/v1.0.0-study-notes';

const SAFE_FILE_RE = /^[a-zA-Z0-9._-]+\.pdf$/;
const REDIRECT_TTL_MS = 10 * 60 * 1000;
const resolvedUrlCache = new Map();

function getReleaseBase() {
  const host = (process.env.PUBLIC_PDF_HOST || DEFAULT_RELEASE_BASE).trim().replace(/\/$/, '');
  return host.startsWith('http') ? host : DEFAULT_RELEASE_BASE;
}

async function resolveAssetUrl(file, forceRefresh = false) {
  const cached = resolvedUrlCache.get(file);
  if (!forceRefresh && cached && Date.now() < cached.expiresAt) {
    return cached.url;
  }

  const entryUrl = `${getReleaseBase()}/${encodeURIComponent(file)}`;
  const res = await fetch(entryUrl, {
    method: 'HEAD',
    redirect: 'manual',
    headers: { 'User-Agent': 'InterviewPrepBuddy-PDF-Proxy/1.0' },
  });

  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location');
    if (location) {
      resolvedUrlCache.set(file, {
        url: location,
        expiresAt: Date.now() + REDIRECT_TTL_MS,
      });
      return location;
    }
  }

  return entryUrl;
}

async function fetchUpstream(file, method, rangeHeader) {
  const headers = { 'User-Agent': 'InterviewPrepBuddy-PDF-Proxy/1.0' };
  if (rangeHeader) {
    headers.Range = rangeHeader;
  }

  let targetUrl = await resolveAssetUrl(file, false);
  let upstream = await fetch(targetUrl, { method, headers });

  if (upstream.status === 401 || upstream.status === 403) {
    resolvedUrlCache.delete(file);
    targetUrl = await resolveAssetUrl(file, true);
    upstream = await fetch(targetUrl, { method, headers });
  }

  return upstream;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Range, Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Accept-Ranges, Content-Length, Content-Range'
  );

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const urlObj = new URL(req.url, 'http://localhost');
  const file = (req.query?.file ?? urlObj.searchParams.get('file') ?? '').toString().trim();

  if (!file || !SAFE_FILE_RE.test(file) || file.includes('..')) {
    res.status(400).json({ error: 'Invalid PDF filename' });
    return;
  }

  try {
    const rangeHeader = req.headers.range;
    const upstream = await fetchUpstream(file, req.method, rangeHeader);

    if (!upstream.ok && upstream.status !== 206) {
      res.status(upstream.status === 404 ? 404 : 502).json({
        error: `Upstream returned ${upstream.status}`,
      });
      return;
    }

    res.status(upstream.status);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file}"`);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=86400');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    const contentLength = upstream.headers.get('content-length');
    if (contentLength) {
      res.setHeader('Content-Length', contentLength);
    }

    const contentRange = upstream.headers.get('content-range');
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }

    if (req.method === 'HEAD' || !upstream.body) {
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(upstream.body);
    req.on('close', () => {
      nodeStream.destroy();
    });
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    nodeStream.pipe(res);
  } catch (err) {
    console.error('PDF proxy error:', err);
    if (!res.headersSent) {
      res.status(502).json({ error: 'Failed to load PDF from storage' });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
};
