import { Logger } from "@nestjs/common"
import { createServer, type Server } from "node:http"
import type { DataSource } from "typeorm"
import type { DiscordService } from "../platforms/discord/discord.service.js"

export interface HealthCheckDeps {
    discordService: Pick<DiscordService, "isLoggedIn">
    dataSource: Pick<DataSource, "query">
    port?: number
}

/**
 * Minimal HTTP health endpoint for the bot (no web framework).
 * Returns 200 only when Discord is logged in and the database answers.
 * Binds to 127.0.0.1 — used by the Docker HEALTHCHECK, not published.
 */
export function startHealthServer(deps: HealthCheckDeps): Server {
    const logger = new Logger("HealthCheck")
    const port = deps.port ?? Number(process.env.HEALTH_PORT ?? 3000)

    const server = createServer((req, res) => {
        if (req.method !== "GET" || req.url !== "/health") {
            res.writeHead(404, { "Content-Type": "application/json" })
            res.end(JSON.stringify({ status: "not found" }))
            return
        }

        const respond = (database: boolean) => {
            const healthy = deps.discordService.isLoggedIn && database
            res.writeHead(healthy ? 200 : 503, {
                "Content-Type": "application/json",
            })
            res.end(
                JSON.stringify({
                    status: healthy ? "ok" : "unhealthy",
                    discord: deps.discordService.isLoggedIn,
                    database,
                }),
            )
        }

        deps.dataSource.query("SELECT 1").then(
            () => respond(true),
            () => respond(false),
        )
    })

    server.on("error", (error) => {
        logger.error(`Health server failed to start: ${error.message}`)
    })

    server.listen(port, "127.0.0.1", () => {
        const address = server.address()
        const boundPort =
            typeof address === "object" && address !== null
                ? address.port
                : port
        logger.log(`Health endpoint listening on 127.0.0.1:${boundPort}/health`)
    })

    return server
}
