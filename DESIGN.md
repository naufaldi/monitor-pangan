# Monitor Pangan · Pasar Pagi

Someone standing at a market stall should be able to spot the food, read the price and see where and when it was observed. Put the commodity and Rupiah amount first. Keep the unit, survey date, area and source close enough to qualify that number. Do not call a historical observation today's price. Label examples **Data contoh**.

## Build from one kit

Import from [`@monitor-pangan/ui`](packages/ui/src/index.ts). Follow the shadcn approach: compose native elements, semantic tokens, typed variants and slots in the shared source. This workspace has no `components.json` or second component directory. Do not run a generator, import another component kit, or copy a component into a route.

Pass `className` for layout only. Add a missing visual variant to its shared owner, not to the caller. Share a repeated pattern at its second use. The app owns data, formatting, selection, actions and routing. Shared components accept props and never import the app.

## Set the stall

- **Shell:** render `MarketAwning` once above the global header. Put `MarketBrand` inside the existing home link or heading. The mark is decorative; the wordmark supplies the accessible text. Keep real navigation links and `navPillClass(active)`. Avoid a second masthead on a route.
- **Hierarchy:** `PageShell` contains the route. Use `PageHeader` once, with optional `accent` for a short closing phrase: `<PageHeader title="Harga" accent="Sembako" />`. Use `visuallyHidden` for a toolbar-first route, never for a header with interactive children. Use `SectionHeader` inside a section or `Panel` for a titled list with controls. Do not turn every label into a brush heading.
- **Surfaces:** let the cream grain show between sections. Use `Card` with `padding="none" | "md" | "lg"` for grouped information. Reserve `variant="board"` for the main price display. It has an ink keyline and a hard bottom shadow; do not stack boards inside boards. For a semantic container use `cardClass("none", undefined, "board")`.
- **Type:** `font-sans` is DM Sans for names, controls and prose. `font-display` is Knewave regular for short headings and the wordmark only. `font-price` is Barlow Condensed bold for prominent amounts. Keep dense table values tabular, aligned right with `tdClass("end")`; amounts must not compete with the main quote.

## Compose the price board

Use `Card` with `priceBoardClass` for six illustrated shortcuts: six across on desktop, three across at 390px, two below 360px. Keep the grouped `CommoditySelect` for the complete catalog, not a strip of tabs. Both controls read and update the same selection.

```tsx
<Card variant="board" className={priceBoardClass} role="group" aria-label="Harga pilihan">
  {quotes.map(({ id, name, amount, change }) => (
    <Button key={id} variant="tile" active={id === selected} onClick={() => select(id)}>
      <CommodityArt commodityId={id} />
      {name}
      <PriceAmount amount={amount} />
      {change}
    </Button>
  ))}
</Card>
```

- `CommodityArt` renders the six original food illustrations for beras, cabai-merah, bawang-merah, telur-ayam, bawang-putih and cabai-rawit. Daging ayam, daging sapi, gula pasir and minyak goreng use the existing line drawings. Always show the name in text. Unknown IDs render nothing; call `hasCommodityArt(id)` before reserving an optional `art` slot. Never substitute an unrelated food or emoji.
- `PriceAmount` takes a formatted string such as `amount="Rp 16.350"` and optional `unit="kg"`. Use `compact` in a row, `board` (default) on a tile, `hero` for a lead amount. Omit the unit only when the board states it or the quote is unavailable. Never substitute zero for missing data.
- `PriceTag` combines one quote, unit, optional illustration, date and coverage, change and secondary facts. For multiple secondary values use `StatList` and `Stat`. `Delta` is for movement over time: `up` costs more, `down` costs less, `flat` is stable. Include a sign or direction in the text, since the glyph is decorative. Use `Comparison` for a simultaneous difference against a named reference. No comparison when there is no baseline.

## Color and interaction

[`tokens.css`](packages/ui/src/tokens.css) owns the palette, type, radii and motion. [`color`](packages/ui/src/tokens.ts) mirrors resolved colors for Leaflet and other non-CSS renderers. Use these sources over older palette tables.

| Job | Token or shared owner |
| --- | --- |
| Page, board, rule, map ground | `canvas`, `paper`, `hairline`, `water` |
| Main value, supporting text | `ink`, `slate` |
| Brand emphasis, pressed food tile, selected row | `chili`, `highlight` plus check, `selected` plus ink edge |
| Rising or higher, falling or lower, stable | `ember`, `leaf-deep`, `slate` with explicit text |
| Data bands | `plot-low`, `leaf`, `gold`, `heat`, `plot-high` with labeled legend; `plot-gap` for missing and `plot-flat` for hollow chart points. Never use these as selection. |

`Button` defaults to `pill` for utilities. Use `rect` for compact actions, `primary` for the main submission, `tile` for an illustrated shortcut. Tiles derive `aria-pressed` and the check from `active`. Use `SegmentedControl` for one-of-N text choices. `Badge` is non-interactive (`neutral` for context, `ember` for attention). Use `FieldInput`, `FieldSelect` or `FileInput` for labeled fields; use `StatusMessage` for loading, empty and error states.

Keep targets at least 44px tall and preserve `focusRing` and reduced motion. Tab to each action and operate it with the keyboard. Verify long names, missing quotes, large amounts and visible focus at 390px and 1280px. Keep scroll inside long lists or tables, not on the page. Follow the [repository proof policy](AGENTS.md#proof-scaled-to-risk).

The [local market assets](packages/ui/src/market) contain the original Pasar Pagi mark, grain and illustrations, plus unmodified DM Sans, Knewave and Barlow Condensed fonts. Keep each font with its accompanying SIL Open Font License. No external font or image service is required.
