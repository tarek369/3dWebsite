import { services } from '../content/services.js';
import { work } from '../content/work.js';
export function GET() {
  const site = 'https://www.3dxenon.com', paths = ['/', '/services/', ...services.map((s) => `/services/${s.slug}/`), '/work/', ...work.map((w) => `/work/${w.slug}/`), '/contact/', '/data/'];
  const alt = (p) => `<xhtml:link rel="alternate" hreflang="en" href="${site}${p}"/><xhtml:link rel="alternate" hreflang="et" href="${site}/et${p}"/>`;
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${paths.flatMap((p) => [p, '/et' + p].map((u) => `<url><loc>${site}${u}</loc>${alt(p)}</url>`)).join('\n')}\n</urlset>\n`, { headers: { 'Content-Type': 'application/xml' } });
}
