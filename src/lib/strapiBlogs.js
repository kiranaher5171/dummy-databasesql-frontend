/**
 * Server-side Strapi helpers for the Blog collection type.
 *
 * STRAPI_API_TOKEN (optional): use a Strapi **API Token** from Admin → Settings → API Tokens
 * (Read-only or Custom with Blog `find`). Do not use a Users-Permissions JWT here — that causes 401.
 * If the token is wrong, we retry the same request without `Authorization` so the Public role can answer.
 */

export function getStrapiBaseUrl() {
  const raw = process.env.NEXT_PUBLIC_STRAPI_URL || 'http://127.0.0.1:1337';
  return raw.replace(/\/$/, '');
}

/** Strapi REST may return flat entries or `{ id, documentId, attributes: { ... } }`. */
export function normalizeBlogEntry(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  if (entry.attributes && typeof entry.attributes === 'object') {
    return {
      id: entry.id,
      documentId: entry.documentId,
      ...entry.attributes,
    };
  }
  return entry;
}

function firstUrlFromFormats(formats) {
  if (!formats || typeof formats !== 'object') return null;
  for (const key of ['large', 'medium', 'small', 'thumbnail']) {
    const u = formats[key]?.url;
    if (typeof u === 'string' && u) return u;
  }
  return null;
}

function pickMediaObject(thumbnail) {
  if (!thumbnail) return null;
  if (Array.isArray(thumbnail)) {
    return pickMediaObject(thumbnail[0]);
  }
  if (typeof thumbnail !== 'object') return null;
  if (typeof thumbnail.url === 'string' && thumbnail.url) return thumbnail;
  const fromFormats = firstUrlFromFormats(thumbnail.formats);
  if (fromFormats) return { url: fromFormats };
  const inner = thumbnail.data;
  if (!inner) return null;
  if (Array.isArray(inner)) {
    return pickMediaObject(inner[0]);
  }
  if (typeof inner.url === 'string' && inner.url) return inner;
  const innerFmt = firstUrlFromFormats(inner.formats);
  if (innerFmt) return { url: innerFmt };
  if (inner.attributes && typeof inner.attributes.url === 'string' && inner.attributes.url) {
    return inner.attributes;
  }
  if (inner.attributes && typeof inner.attributes === 'object') {
    return pickMediaObject(inner.attributes);
  }
  return pickMediaObject(inner);
}

/** Absolute URL for Next/Image `src`, or null if no file. */
export function resolveStrapiBlogCoverUrl(blog) {
  const base = getStrapiBaseUrl();
  const media = pickMediaObject(blog.blog_thumbnail);
  if (!media?.url) return null;
  const path = media.url;
  if (path.startsWith('http')) return path;
  return `${base}${path.startsWith('/') ? '' : '/'}${path}`;
}

async function strapiFetchJson(urlString) {
  const baseHeaders = { Accept: 'application/json' };
  const rawToken = process.env.STRAPI_API_TOKEN?.trim();
  const token = rawToken || '';

  const doFetch = (headers) =>
    fetch(urlString, {
      headers,
      next: { revalidate: 0 },
    });

  let headers = { ...baseHeaders };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res = await doFetch(headers);
  if ((res.status === 401 || res.status === 403) && token) {
    res = await doFetch(baseHeaders);
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Strapi request failed: ${res.status} ${text.slice(0, 200)}`);
  }

  return res.json();
}

/** UID from Strapi `blog_slug` (falls back to legacy `blug_slug` if present). */
export function getBlogSlug(blog) {
  if (!blog || typeof blog !== 'object') return '';
  return blog.blog_slug || blog.blug_slug || '';
}

function normalizeSectionItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.attributes && typeof item.attributes === 'object') {
    return { id: item.id, ...item.attributes };
  }
  return item;
}

/**
 * Repeatable `section_header` (reusable.header-and-list): `header` (text) + `rich_text` (blocks).
 * Falls back to legacy `header_section` (title-and-subtitle) with `title` / `sub_title`.
 */
export function normalizeBlogSections(blog) {
  const raw = blog?.section_header ?? blog?.header_section;
  if (!Array.isArray(raw)) return [];
  return raw.map(normalizeSectionItem).filter(Boolean);
}

/** @deprecated use normalizeBlogSections */
export function normalizeHeaderSections(blog) {
  return normalizeBlogSections(blog);
}

export async function fetchStrapiBlogBySlug(slug) {
  if (!slug || typeof slug !== 'string') return null;
  const base = getStrapiBaseUrl();

  async function fetchByField(field, value) {
    const url = new URL('/api/blogs', `${base}/`);
    url.searchParams.set(`filters[${field}][$eq]`, value);
    url.searchParams.set('populate', '*');
    const json = await strapiFetchJson(url.toString());
    const raw = Array.isArray(json?.data) ? json.data : [];
    if (raw.length === 0) return null;
    return normalizeBlogEntry(raw[0]);
  }

  return (await fetchByField('blog_slug', slug)) || (await fetchByField('blug_slug', slug));
}

export async function fetchStrapiBlogByDocumentId(documentId) {
  if (!documentId || typeof documentId !== 'string') return null;
  const base = getStrapiBaseUrl();
  const url = new URL('/api/blogs', `${base}/`);
  url.searchParams.set('filters[documentId][$eq]', documentId);
  url.searchParams.set('populate', '*');

  const json = await strapiFetchJson(url.toString());
  const raw = Array.isArray(json?.data) ? json.data : [];
  if (raw.length === 0) return null;
  return normalizeBlogEntry(raw[0]);
}

/** Other published blogs for “Related”. Prefer excluding `blog_slug`; else exclude `documentId`. */
export async function fetchStrapiRelatedBlogs(exclude, limit = 3) {
  const base = getStrapiBaseUrl();
  const url = new URL('/api/blogs', `${base}/`);
  if (exclude?.blog_slug) {
    url.searchParams.set('filters[blog_slug][$ne]', exclude.blog_slug);
  } else if (exclude?.documentId) {
    url.searchParams.set('filters[documentId][$ne]', exclude.documentId);
  }
  url.searchParams.set('pagination[pageSize]', String(limit));
  url.searchParams.set('populate', '*');

  const json = await strapiFetchJson(url.toString());
  const raw = Array.isArray(json?.data) ? json.data : [];
  return raw.map(normalizeBlogEntry);
}

export async function fetchStrapiBlogs() {
  const base = getStrapiBaseUrl();
  const url = new URL('/api/blogs', `${base}/`);
  // `*` pulls first-level relations (including media). Single-field populate can omit files on some Strapi setups.
  url.searchParams.set('populate', '*');

  const json = await strapiFetchJson(url.toString());
  const raw = Array.isArray(json?.data) ? json.data : [];
  return raw.map(normalizeBlogEntry);
}
