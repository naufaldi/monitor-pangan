import { Effect } from "effect"
import { assert, it } from "@effect/vitest"
import { createMemoryHistory, createRootRoute, createRoute, createRouter } from "@tanstack/react-router"
import {
  parseHomeSearch,
  parseProvinceSearch,
  parseTrendSearch,
  selectHomeProvince,
  type HomeSearch,
} from "./commodity-search.ts"
import { homeCommodityOptions } from "./home-commodities.ts"

const NATIONAL_ONLY = ["tepung-terigu", "kedelai-impor", "ikan-kembung", "tahu-putih", "tempe-bungkus"]
const offered = (search: HomeSearch) => homeCommodityOptions(search.provinsi != null).map((option) => option.id)

function homeRouter(path: string) {
  const root = createRootRoute()
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    validateSearch: (raw: Record<string, unknown>) => parseHomeSearch(raw, []),
  })
  return createRouter({ routeTree: root.addChildren([home]), history: createMemoryHistory({ initialEntries: [path] }) })
}
// Server-side routers ignore navigate(); build the next location as the app's search updater would, then commit it.
const go = (router: ReturnType<typeof homeRouter>, search: (previous: HomeSearch) => HomeSearch) =>
  Effect.promise(() => {
    router.history.push(router.buildLocation({ to: "/", search }).href)
    return router.load()
  })
const consumed = (router: ReturnType<typeof homeRouter>) =>
  parseHomeSearch(router.matchRoutes(router.state.location).at(-1)!.search, [])

it.effect("national Peta offers the five HNT staples inside the shared groups, labelled national", () =>
  Effect.sync(() => {
    const options = homeCommodityOptions(false)
    assert.deepStrictEqual(
      options.filter((option) => option.hint != null).map(({ id, name, group, hint }) => [id, name, group, hint]),
      [
        ["tepung-terigu", "Tepung Terigu", "Bahan pokok", "Nasional · HNT"],
        ["kedelai-impor", "Kedelai Impor", "Bahan pokok", "Nasional · HNT"],
        ["ikan-kembung", "Ikan Kembung", "Protein", "Nasional · HNT"],
        ["tahu-putih", "Tahu Putih", "Protein", "Nasional · HNT"],
        ["tempe-bungkus", "Tempe Bungkus", "Protein", "Nasional · HNT"],
      ],
    )
    assert.deepStrictEqual([...new Set(options.map((option) => option.group))], ["Bahan pokok", "Bumbu", "Protein"])
    assert.ok(options.some((option) => option.id === "beras" && option.hint == null))
  }),
)

it.effect(
  "national → province → national on the real router: HNT is cleared beside a province and offered again after reset",
  () =>
    Effect.gen(function* () {
      const router = homeRouter("/?komoditas=tepung-terigu")
      yield* Effect.promise(() => router.load())
      let search = consumed(router)
      assert.strictEqual(search.komoditas, "tepung-terigu")
      assert.includeMembers(offered(search), NATIONAL_ONLY)

      // Picking Jawa Barat on the map or in the table while an HNT staple is shown.
      yield* go(router, (previous) => selectHomeProvince(previous, "32"))
      search = consumed(router)
      assert.deepStrictEqual(search, { provinsi: "32" })
      assert.notInclude(router.state.location.href, "tepung-terigu")
      assert.ok(
        offered(search).every((id) => !NATIONAL_ONLY.includes(id)),
        "no national-only staple beside a province",
      )
      assert.include(offered(search), "beras")

      // Kembali ke nasional, then the HNT staple can be picked again.
      yield* go(router, (previous) => selectHomeProvince(previous, null))
      search = consumed(router)
      assert.deepStrictEqual(search, {})
      assert.includeMembers(offered(search), NATIONAL_ONLY)
      yield* go(router, (previous) => ({ ...previous, komoditas: "kedelai-impor" }))
      assert.deepStrictEqual(consumed(router), { komoditas: "kedelai-impor" })
      router.history.destroy()
    }),
)

it.effect("a province keeps the PIHPS commodity it was picked with", () =>
  Effect.sync(() => {
    assert.deepStrictEqual(selectHomeProvince<HomeSearch>({ komoditas: "cabai-merah" }, "31"), {
      komoditas: "cabai-merah",
      provinsi: "31",
    })
    assert.deepStrictEqual(selectHomeProvince<HomeSearch>({ komoditas: "cabai-merah", provinsi: "31" }, null), {
      komoditas: "cabai-merah",
      provinsi: undefined,
    })
  }),
)

it.effect(
  "a deep link or back step pairing an HNT staple with a province shows the province, never a national price there",
  () =>
    Effect.sync(() => {
      for (const id of NATIONAL_ONLY) {
        assert.deepStrictEqual(parseHomeSearch({ komoditas: id, provinsi: 31 }, []), { provinsi: "31" })
      }
      const router = homeRouter("/?komoditas=tahu-putih&provinsi=35")
      assert.deepStrictEqual(consumed(router), { provinsi: "35" })
      router.history.destroy()
    }),
)

it.effect("routes without a national view keep ignoring the HNT staples", () =>
  Effect.sync(() => {
    assert.deepStrictEqual(parseProvinceSearch({ komoditas: "tepung-terigu" }), {})
    assert.deepStrictEqual(parseTrendSearch({ komoditas: "tempe-bungkus", provinsi: "31" }), { provinsi: "31" })
  }),
)
