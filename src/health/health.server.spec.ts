import { once } from "node:events"
import { afterEach, describe, expect, it } from "vitest"
import { startHealthServer } from "./health.server.js"

async function start(deps: Parameters<typeof startHealthServer>[0]) {
    const server = startHealthServer({ ...deps, port: 0 })
    await once(server, "listening")
    const address = server.address()
    if (typeof address !== "object" || address === null) {
        throw new Error("Health server did not bind")
    }
    return { url: `http://127.0.0.1:${address.port}/health`, server }
}

describe("health server", () => {
    const servers: Array<ReturnType<typeof startHealthServer>> = []

    afterEach(() => {
        for (const server of servers.splice(0)) {
            server.close()
        }
    })

    it("returns 200 when Discord is logged in and the database answers", async () => {
        const { url, server } = await start({
            discordService: { isLoggedIn: true },
            dataSource: { query: () => Promise.resolve([{ "1": 1 }]) },
        })
        servers.push(server)

        const response = await fetch(url)
        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toEqual({
            status: "ok",
            discord: true,
            database: true,
        })
    })

    it("returns 503 when Discord is not logged in", async () => {
        const { url, server } = await start({
            discordService: { isLoggedIn: false },
            dataSource: { query: () => Promise.resolve([{ "1": 1 }]) },
        })
        servers.push(server)

        expect((await fetch(url)).status).toBe(503)
    })

    it("returns 503 when the database query fails", async () => {
        const { url, server } = await start({
            discordService: { isLoggedIn: true },
            dataSource: {
                query: () => Promise.reject(new Error("database is locked")),
            },
        })
        servers.push(server)

        expect((await fetch(url)).status).toBe(503)
    })

    it("returns 404 for other paths", async () => {
        const { url, server } = await start({
            discordService: { isLoggedIn: true },
            dataSource: { query: () => Promise.resolve([{ "1": 1 }]) },
        })
        servers.push(server)

        expect((await fetch(url.replace("/health", "/"))).status).toBe(404)
    })
})
