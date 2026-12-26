import { assert, it } from "@effect/vitest"
import { Effect } from "effect"
import { planBasket, sameBasketTotal } from "./belanja.ts"

const prices = {
  beras: 16000,
  "telur-ayam": 30000,
  "minyak-goreng": 22000,
  "bawang-merah": 40000,
  "cabai-merah": 60000,
}

it.effect("one trip buys five groceries with change, and adjusts when rice costs more", () =>
  Effect.sync(() => {
    const basket = planBasket(prices)
    assert.deepStrictEqual(
      basket.lines.map((line) => line.cost),
      [32000, 22500, 22000, 12000, 9000],
    )
    assert.strictEqual(basket.total, 97500)
    assert.strictEqual(basket.remaining, 2500)
    const expensive = planBasket({ ...prices, beras: 32000 })
    assert.deepStrictEqual(
      expensive.lines.map((line) => line.amount),
      [1500, 500, 1000, 200, 100],
    )
    assert.strictEqual(expensive.total, 99000)
    assert.strictEqual(sameBasketTotal(expensive, prices), 75000)
    assert.isNull(sameBasketTotal(expensive, { ...prices, beras: null }))
  }),
)

it.effect("fractional rupiah cannot push the rounded receipt over budget", () =>
  Effect.sync(() => {
    const basket = planBasket({ beras: 100001, "telur-ayam": 199997 })
    assert.strictEqual(basket.total, 50001)
    assert.strictEqual(basket.remaining, 49999)
    assert.strictEqual(planBasket({ beras: 100000 }).total, 100000)
  }),
)

it.effect("no observation is not a free item; an unaffordable item stays distinct", () =>
  Effect.sync(() => {
    const basket = planBasket({ beras: null, "telur-ayam": NaN, "cabai-merah": 0, "minyak-goreng": 101000 })
    assert.strictEqual(basket.lines.filter((line) => line.price == null).length, 4)
    assert.isTrue(basket.lines.every((line) => line.amount === 0))
    assert.strictEqual(basket.remaining, 100000)
  }),
)
