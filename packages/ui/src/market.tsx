import mark from "./market/mark.svg"

export const priceBoardClass = "market-board grid grid-cols-2 overflow-hidden min-[360px]:grid-cols-3 lg:grid-cols-6"

export function MarketAwning() {
  return <div className="market-awning" aria-hidden="true" />
}

export function MarketBrand() {
  return (
    <span className="inline-flex items-center gap-1.5 font-display text-xl leading-tight font-normal tracking-tight sm:gap-2 sm:text-[1.6875rem]">
      <img src={mark} width={60} height={54} alt="" className="w-8 sm:w-12" />
      Monitor Pangan
    </span>
  )
}
