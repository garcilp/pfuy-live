// Shared by functions/player.js, functions/event.js and functions/ranking.js
// (Cloudflare Pages Functions). Chat apps and search engines read <meta> tags
// without running JavaScript, so this puts each player's, tournament's or
// ranking's own title, description, canonical URL and preview card into the
// page as it is served. The data comes from data/share/<kind>/<key>.json,
// written by scripts/share_previews.py when the site is packaged.
//
// Any problem (unknown key, missing file) serves the page unchanged.

const SAFE_KEY = /^[A-Za-z0-9._-]{1,160}$/;

class SetAttribute {
  constructor(name, value) { this.name = name; this.value = value; }
  element(element) { element.setAttribute(this.name, this.value); }
}

class SetText {
  constructor(value) { this.value = value; }
  element(element) { element.setInnerContent(this.value); }
}

class AppendTags {
  constructor(meta) { this.meta = meta; }
  element(element) {
    const tags = [
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
    ];
    const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const html = tags.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${escape(v)}"`).join(' ')}>`).join('\n');
    element.append(`\n${html}\n`, { html: true });
  }
}

export async function withSharePreview(context, kind, param) {
  const response = await context.next();
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || !contentType.includes('text/html')) return response;

  const url = new URL(context.request.url);
  const key = url.searchParams.get(param) || '';
  if (!SAFE_KEY.test(key)) return response;

  let meta;
  try {
    const metaResponse = await context.env.ASSETS.fetch(new URL(`/data/share/${kind}/${encodeURIComponent(key)}.json`, url.origin));
    if (!metaResponse.ok) return response;
    meta = await metaResponse.json();
  } catch (error) {
    return response;
  }
  if (!meta || !meta.title) return response;

  return new HTMLRewriter()
    .on('title', new SetText(meta.title))
    .on('meta[name="description"]', new SetAttribute('content', meta.description || ''))
    .on('link[rel="canonical"]', new SetAttribute('href', meta.url))
    .on('meta[property="og:title"]', new SetAttribute('content', meta.title))
    .on('meta[property="og:description"]', new SetAttribute('content', meta.description || ''))
    .on('meta[property="og:type"]', new SetAttribute('content', meta.type || 'website'))
    .on('meta[property="og:url"]', new SetAttribute('content', meta.url))
    .on('meta[property="og:image"]', new SetAttribute('content', meta.image))
    .on('head', new AppendTags(meta))
    .transform(response);
}
