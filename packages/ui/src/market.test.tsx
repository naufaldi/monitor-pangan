import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { renderToStaticMarkup } from "react-dom/server"
import { Button, CommodityArt, PriceAmount } from "./index.ts"

it.effect("a shopper can identify the pressed commodity and read the quoted price without its illustration", () =>
  Effect.sync(() => {
    const html = renderToStaticMarkup(
      <>
        <Button variant="tile" active>
          <CommodityArt commodityId="beras" />
          Beras
          <PriceAmount amount="Rp 16.350" unit="kg" />
        </Button>
        <Button variant="tile">
          <CommodityArt commodityId="unknown" />
          Lainnya
          <PriceAmount amount="Belum tersedia" />
        </Button>
      </>,
    )
    assert.include(html, 'aria-pressed="true"')
    assert.include(html, 'aria-pressed="false"')
    assert.lengthOf(html.match(/<img /g) ?? [], 1)
    assert.include(html, 'alt=""')
    const text = html.replace(/<[^>]*>/g, "")
    assert.include(text, "BerasRp 16.350/kg")
    assert.include(text, "LainnyaBelum tersedia")
  }),
)
