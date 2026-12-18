import { createRouter as createTanStackRouter } from "@tanstack/react-router"
import { routeTree } from "./routeTree.gen"
import { parseSearch, stringifySearch } from "#/lib/search-params.ts"
import { PendingPage } from "#/components/PendingPage.tsx"

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    defaultPendingComponent: PendingPage,
    defaultPendingMs: 180,
    defaultPendingMinMs: 0,
    scrollRestoration: true,
    parseSearch,
    stringifySearch,
  })

  return router
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
