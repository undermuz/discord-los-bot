import { Logger } from "@nestjs/common"
import { NestFactory } from "@nestjs/core"
import { CliService } from "./platforms/cli/cli.service.js"
import { CliAppModule } from "./cli.module.js"

async function bootstrap() {
    const app = await NestFactory.createApplicationContext(CliAppModule, {
        logger: ["error", "warn", "log"],
    })

    try {
        process.exitCode = await app.get(CliService).run(process.argv.slice(2))
    } finally {
        await app.close()
    }
}

bootstrap().catch((error) => {
    new Logger("CliBootstrap").error(error)
    process.exit(1)
})
