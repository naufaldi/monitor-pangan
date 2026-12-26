export const budget = 100_000

const portions = [
  { id: "beras", step: 500, limit: 3000 },
  { id: "telur-ayam", step: 250, limit: 1000 },
  { id: "minyak-goreng", step: 1000, limit: 1000 },
  { id: "bawang-merah", step: 100, limit: 300 },
  { id: "cabai-merah", step: 50, limit: 150 },
] as const

type Item = (typeof portions)[number]["id"]
export type BasketPrices = Partial<Record<Item, number | null>>

function lineCost(price: number, amount: number) {
  return Math.ceil((price * amount) / 1000)
}

export function planBasket(prices: BasketPrices) {
  const lines = portions.map(({ id, step, limit }) => {
    const price = prices[id]
    return {
      id,
      step,
      limit,
      price: price != null && Number.isFinite(price) && price > 0 ? price : null,
      amount: 0,
      cost: 0,
    }
  })
  let remaining = budget
  for (let round = 1; lines.some((line) => round * line.step <= line.limit); round++) {
    for (const line of lines) {
      const amount = round * line.step
      if (line.price === null || amount > line.limit) continue
      const cost = lineCost(line.price, amount)
      if (cost - line.cost > remaining) continue
      remaining -= cost - line.cost
      line.amount = amount
      line.cost = cost
    }
  }
  return { lines, total: budget - remaining, remaining }
}

export const basketItems = portions.map(({ id }) => id)

export function sameBasketTotal(basket: ReturnType<typeof planBasket>, prices: BasketPrices) {
  let total = 0
  for (const { id, amount } of basket.lines) {
    const price = prices[id]
    if (!amount || price == null || !Number.isFinite(price) || price <= 0) return null
    total += lineCost(price, amount)
  }
  return total
}
