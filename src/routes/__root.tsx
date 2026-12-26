import { HeadContent, Link, Outlet, Scripts, createRootRoute, useRouterState } from "@tanstack/react-router"
import { Badge, MarketAwning, MarketBrand, PageHeader, PageShell, buttonClass, focusRing } from "@monitor-pangan/ui"
import { Navbar } from "../components/Navbar.tsx"
import { PriceFreshness } from "../components/PriceFreshness.tsx"
import { isOfficialPricePath } from "../data/health-client.ts"
import { useDataBadge, useToday, VintageProvider } from "../data/vintage.tsx"
import { dataBadgeTone, latestLiveDate, provider } from "../data/snapshot-provider.ts"
import { homeSelectedDate, parseHomeSearch } from "../lib/commodity-search.ts"
import { formatDateShort } from "../lib/format.ts"
import { ROUTE_SEO, seoLinks, seoMeta, seoScripts, THEME_COLOR } from "../seo.ts"
import appCss from "../styles.css?url"

export const Route = createRootRoute({
  head: ({ matches }) => {
    const hasPageSeo = Object.values(ROUTE_SEO).some((page) => page.path === matches.at(-1)?.pathname)
    return {
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { name: "theme-color", content: THEME_COLOR },
        ...seoMeta("home"),
      ],
      links: [{ rel: "stylesheet", href: appCss }, ...(hasPageSeo ? [] : seoLinks("home"))],
      scripts: hasPageSeo ? [] : seoScripts("home"),
    }
  },
  component: RootComponent,
  shellComponent: RootDocument,
  notFoundComponent: NotFoundPage,
})

function RootComponent() {
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  return (
    <VintageProvider enabled={isOfficialPricePath(pathname)}>
      <Shell />
    </VintageProvider>
  )
}

function Shell() {
  const today = useToday()
  const pathname = useRouterState({ select: (state) => state.location.pathname })
  const search = useRouterState({ select: (state) => state.location.search })
  const dates = pathname === "/" && today != null ? provider.dates() : null
  const homeDate = dates == null ? undefined : homeSelectedDate(parseHomeSearch(search, dates), dates, latestLiveDate())
  const badge = useDataBadge(homeDate)
  const pihpsBadge = isOfficialPricePath(pathname)
  const showFreshness = pihpsBadge && pathname !== "/"
  return (
    <div className="min-h-svh text-ink">
      <MarketAwning />
      <header className="mx-auto w-full max-w-6xl px-4">
        <div className="flex flex-wrap items-center justify-between gap-2 py-3">
          <h1 className={showFreshness ? "max-sm:basis-full" : undefined}>
            <Link to="/" className={focusRing}>
              <MarketBrand />
            </Link>
          </h1>
          {pihpsBadge ? (
            <Badge tone={dataBadgeTone(badge)}>
              {homeDate && dataBadgeTone(badge) === "neutral" ? (
                <>
                  <span className="sm:hidden">
                    <span className="sr-only">PIHPS eceran · </span>
                    {formatDateShort(homeDate)}
                  </span>
                  <span className="hidden sm:inline">{badge}</span>
                </>
              ) : (
                badge
              )}
            </Badge>
          ) : null}
        </div>
        <div className="border-b-2 border-ink pb-2">
          <Navbar />
        </div>
      </header>
      {showFreshness ? (
        <div className="mx-auto w-full max-w-6xl px-4 pt-4">
          <PriceFreshness reserveSpace />
        </div>
      ) : null}
      <Outlet />
    </div>
  )
}

function NotFoundPage() {
  return (
    <PageShell className="items-start py-12">
      <PageHeader title="Halaman tidak ditemukan" description="Periksa alamatnya atau kembali ke peta harga pangan." />
      <Link to="/" className={buttonClass("primary")}>
        Kembali ke peta
      </Link>
    </PageShell>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="id">
      <head>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon-16.png" sizes="16x16" type="image/png" />
        <link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="manifest" href="/site.webmanifest" />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
