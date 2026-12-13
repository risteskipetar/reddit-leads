// Reads a product's own website as plain text for "Fill in from my website": the home page plus
// up to seven pages that usually hold the facts (pricing, features, FAQ, docs, about).

const WANT = /(pric|plan|feature|faq|question|about|how|docs?|guide|download|compare|vs|alternative|product|use-case|tour)/i;
const SKIP = /(privacy|terms|legal|cookie|login|log-in|signin|sign-in|signup|sign-up|register|cart|checkout|account|careers|jobs|press|status|\.(png|jpe?g|gif|svg|webp|pdf|zip|dmg|mp4|css|js|xml|ico)$)/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'", hellip: '…', mdash: '—', ndash: '–', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', copy: '©', reg: '®', trade: '™' };

function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

function toText(html) {
  const title = decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
  const description = decode(html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] || '').trim();
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|section|article|header|footer|li|ul|ol|h[1-6]|tr|table|dd|dt|blockquote|details|summary)>/gi, '\n')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decode(body)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
  return { title, description, text };
}

function links(html, base) {
  const out = new Set();
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)) {
    try {
      const u = new URL(decode(m[1]), base);
      if (u.host !== base.host || !/^https?:$/.test(u.protocol)) continue;
      u.hash = '';
      u.search = '';
      out.add(u.toString());
    } catch {}
  }
  return [...out];
}

async function get(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) leads-dashboard', accept: 'text/html' },
    redirect: 'follow',
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok || !(res.headers.get('content-type') || '').includes('html')) return null;
  return { url: res.url, html: (await res.text()).slice(0, 2_000_000) };
}

/** Returns [{ url, title, text }], boilerplate lines shared across pages kept only once. */
export async function readSite(input, { maxPages = 8, perPage = 14_000 } = {}) {
  const start = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
  const home = await get(start.toString()).catch(() => null);
  if (!home) throw new Error(`Couldn’t open ${start.host}. Check the address.`);
  const base = new URL(home.url);

  const candidates = links(home.html, base)
    .filter((u) => u !== base.toString() && !SKIP.test(new URL(u).pathname))
    .map((u) => ({ u, score: (WANT.test(new URL(u).pathname) ? 10 : 0) - new URL(u).pathname.split('/').length }))
    .sort((a, b) => b.score - a.score)
    .slice(0, maxPages - 1)
    .map((c) => c.u);

  const rest = await Promise.all(candidates.map((u) => get(u).catch(() => null)));
  const seen = new Set();
  const pages = [];
  for (const p of [home, ...rest].filter(Boolean)) {
    const { title, description, text } = toText(p.html);
    const fresh = text.split('\n').filter((l) => (l.length < 4 || seen.has(l) ? false : (seen.add(l), true)));
    const body = [description && `Description: ${description}`, ...fresh].filter(Boolean).join('\n').slice(0, perPage);
    if (body.length > 40) pages.push({ url: p.url, title, text: body });
  }
  return pages;
}
