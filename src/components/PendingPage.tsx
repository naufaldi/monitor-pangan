import { useRouterState } from "@tanstack/react-router"
import {
  Card,
  CommodityArt,
  LoadingPanel,
  LoadingStamp,
  PageHeader,
  PageShell,
  buttonClass,
  priceBoardClass,
} from "@monitor-pangan/ui"
import { featuredCommodities } from "#/data/catalog.ts"

export function PendingPage() {
  const path = useRouterState({ select: (state) => state.location.pathname.replace(/\/$/, "") })
  switch (path) {
    case "":
      return (
        <PageShell>
          <section className="grid gap-3">
            <PageHeader title="Harga" accent="Sembako" actions={<p>Harga eceran nasional · per kg</p>} />
            <Card variant="board" className={priceBoardClass}>
              {featuredCommodities.map(({ id, name }, index) => (
                <div key={id} className={buttonClass("tile", false, "pointer-events-none")}>
                  <CommodityArt commodityId={id} />
                  <span>{name}</span>
                  <div className="grid h-14 place-items-center">
                    <LoadingStamp index={index} />
                  </div>
                </div>
              ))}
            </Card>
            <p role="status">Memuat harga nasional…</p>
          </section>
        </PageShell>
      )
    case "/tren":
      return (
        <PageShell>
          <PageHeader title="Tren" accent="harga" />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <LoadingPanel layout="chart" title="Memuat grafik harga…" />
            <LoadingPanel title="Memuat pergerakan harga…" labels={["Naik", "Turun", "Tetap"]} />
          </div>
        </PageShell>
      )
    case "/provinsi":
      return (
        <PageShell>
          <PageHeader
            title="Harga pangan"
            accent="provinsi"
            description="Rata-rata survei provinsi dari PIHPS. Harga tiap toko dapat berbeda."
          />
          <LoadingPanel title="Memuat harga per komoditas…" labels={featuredCommodities.map((item) => item.name)} />
        </PageShell>
      )
    case "/daya-beli":
      return (
        <PageShell>
          <PageHeader title="Daya Beli" accent="Pangan" />
          <LoadingPanel
            layout="summary"
            title="Memuat perbandingan daya beli…"
            labels={["Terendah", "Provinsi berdata", "Acuan upah"]}
          />
        </PageShell>
      )
    case "/keranjang":
      return (
        <PageShell>
          <PageHeader title="Keranjang" accent="belanja" />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
            <LoadingPanel
              title="Memuat daftar belanja…"
              labels={["Provinsi", "Tanggal estimasi", "Tanggal pembanding"]}
            />
            <LoadingPanel title="Memuat struk estimasi…" />
          </div>
        </PageShell>
      )
    case "/laporan":
      return (
        <PageShell>
          <PageHeader
            title="Laporan"
            accent="Warga"
            description="Harga yang dilaporkan warga dan sudah ditinjau moderator. Bukan data PIHPS."
          />
          <LoadingPanel title="Memuat laporan warga…" labels={["Jenis tempat", "Komoditas", "Peta laporan"]} />
        </PageShell>
      )
    case "/lapor":
      return (
        <PageShell>
          <PageHeader
            title="Lapor"
            accent="harga"
            description="Satu harga yang Anda lihat. Laporan menunggu tinjauan dan bukan data PIHPS."
          />
          <div className="max-w-xl">
            <LoadingPanel
              layout="fields"
              title="Memuat formulir…"
              labels={["Komoditas", "Jenis tempat", "Harga", "Kota atau kabupaten"]}
            />
          </div>
        </PageShell>
      )
    case "/laporan-status":
      return (
        <PageShell>
          <PageHeader
            title="Status"
            accent="laporan"
            description="Status laporan privat. Hanya status tinjauan, bukan data PIHPS atau verifikasi resmi."
          />
          <div className="max-w-xl">
            <LoadingPanel title="Memuat status laporan…" />
          </div>
        </PageShell>
      )
    case "/admin":
      return (
        <PageShell className="max-w-md">
          <LoadingPanel title="Memeriksa sesi admin…" />
        </PageShell>
      )
    default:
      return (
        <PageShell>
          <LoadingPanel title="Memuat halaman…" />
        </PageShell>
      )
  }
}
