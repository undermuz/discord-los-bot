import { Logger } from "@nestjs/common"
import { NestFactory } from "@nestjs/core"
import { getDataSourceToken } from "@nestjs/typeorm"
import { AppModule } from "./app.module.js"
import { startHealthServer } from "./health/health.server.js"
import { DiscordService } from "./platforms/discord/discord.service.js"

async function bootstrap() {
    const app = await NestFactory.createApplicationContext(AppModule, {
        logger: ["error", "warn", "log"],
    })

    const logger = new Logger("Bootstrap")
    startHealthServer({
        discordService: app.get(DiscordService),
        dataSource: app.get(getDataSourceToken()),
    })
    logger.log("Discord/Telegram bot application started")

    app.enableShutdownHooks()
}

bootstrap().catch((error) => {
    console.error(error)
    process.exit(1)
})
