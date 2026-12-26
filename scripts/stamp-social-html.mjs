import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"

import { ROUTE_SEO, SITE_ORIGIN, routeShellHtml, seoHeadTags, stampRouteHtml } from "../src/seo.ts"

const indexPath = "dist/client/index.html"

const index = readFileSync(indexPath, "utf8")
if (!index.includes(`<title>${ROUTE_SEO.home.title}</title>`)) {
  throw new Error("stamp: shell is missing the home title")
}

const pages = [
  ["keranjang", "dist/client/keranjang.html"],
  ["tren", "dist/client/tren.html"],
  ["provinsi", "dist/client/provinsi.html"],
  ["daya-beli", "dist/client/daya-beli.html"],
  ["laporan", "dist/client/laporan.html"],
  ["lapor", "dist/client/lapor.html"],
]

// Serve each route's own prerendered shell so the nav and badge match the page before hydration.
for (const [id, dest] of pages) {
  const dir = `dist/client/${id}`
  const ownPath = `${dir}/index.html`
  if (!existsSync(ownPath)) throw new Error(`stamp: missing ${ownPath}`)
  const html = routeShellHtml(readFileSync(ownPath, "utf8"), id)
  const expected = seoHeadTags(stampRouteHtml(index, id))
  const actual = seoHeadTags(html)
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${dest} SEO tags differ from the stamped home head`)
  }
  writeFileSync(dest, html)
  rmSync(dir, { recursive: true })
  const head = html.match(/<head>[\s\S]*?<\/head>/)?.[0] ?? ""
  if (!head.includes(ROUTE_SEO[id].title)) throw new Error(`${dest} missing route title`)
  if (head.includes(ROUTE_SEO.home.title)) throw new Error(`${dest} still has the home title`)
  if (!head.includes(`${SITE_ORIGIN}/${id}`)) throw new Error(`${dest} missing absolute route URL`)
  if (!head.includes(`${SITE_ORIGIN}/og.png`)) throw new Error(`${dest} missing og:image`)
}

const required = [
  "dist/client/og.png",
  "dist/client/favicon.svg",
  "dist/client/favicon.ico",
  "dist/client/favicon-16.png",
  "dist/client/favicon-32.png",
  "dist/client/apple-touch-icon.png",
  "dist/client/icon-192.png",
  "dist/client/icon-512.png",
  "dist/client/site.webmanifest",
  "dist/client/robots.txt",
  "dist/client/sitemap.xml",
]
for (const file of required) {
  if (!existsSync(file) || statSync(file).size === 0) throw new Error(`stamp: missing ${file}`)
}

// Check the files actually served to visitors, before any client scripts can run.
for (const file of [
  indexPath,
  ...pages.map(([, dest]) => dest),
  ...["admin", "belanja-100rb", "laporan-status"].map((id) => `dist/client/${id}/index.html`),
]) {
  const main = readFileSync(file, "utf8").match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1]
  if (!main?.includes('role="status"') || !/Memuat|Memeriksa/.test(main)) {
    throw new Error(`stamp: ${file} has no loading status before hydration`)
  }
}
