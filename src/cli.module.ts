import { Module } from "@nestjs/common"
import { ConfigModule } from "@nestjs/config"
import configuration from "./config/configuration.js"
import { DatabaseModule } from "./database/database.module.js"
import { LeaderboardCliModule } from "./modules/leaderboard/cli/leaderboard.cli.module.js"
import { CliModule } from "./platforms/cli/cli.module.js"

@Module({
    imports: [
        ConfigModule.forRoot({
            isGlobal: true,
            load: [configuration],
        }),
        DatabaseModule,
        CliModule,
        LeaderboardCliModule,
    ],
})
export class CliAppModule {}
