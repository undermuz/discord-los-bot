import { Module } from "@nestjs/common"
import { TypeOrmModule } from "@nestjs/typeorm"
import { LeaderboardGuildConfig } from "../../../database/entities/leaderboard-guild-config.entity.js"
import {
    PlayerRating,
    PlayerState,
} from "../../../database/entities/player-rating.entity.js"
import {
    MatchConfirmation,
    RatingMatch,
    RatingMatchPlayerChange,
    RatingMatchRound,
} from "../../../database/entities/rating-match.entity.js"
import { RatingTierRole } from "../../../database/entities/rating-tier-role.entity.js"
import { LeaderboardAggregateService } from "../aggregate.service.js"
import { LeaderboardCatalogService } from "../catalog.service.js"
import { LeaderboardConfigService } from "../config.service.js"
import { LeaderboardDiscordPresenter } from "../discord/presenter.js"
import { LeaderboardDiscordRoles } from "../discord/roles.js"
import { LeaderboardRatingService } from "../rating.service.js"
import { LeaderboardRoleService } from "../role.service.js"
import { LeaderboardSeriesService } from "../series.service.js"
import { LeaderboardAdminService } from "../leaderboard.service.admin.js"
import { LeaderboardService } from "../leaderboard.service.js"
import { LeaderboardCliCommands } from "./leaderboard.cli.commands.js"
import { CliModule } from "../../../platforms/cli/cli.module.js"
import { DiscordModule } from "../../../platforms/discord/discord.module.js"

@Module({
    imports: [
        CliModule,
        DiscordModule.forRoot({ autoLogin: false }),
        TypeOrmModule.forFeature([
            LeaderboardGuildConfig,
            RatingTierRole,
            PlayerRating,
            PlayerState,
            RatingMatch,
            MatchConfirmation,
            RatingMatchRound,
            RatingMatchPlayerChange,
        ]),
    ],
    providers: [
        LeaderboardCatalogService,
        LeaderboardConfigService,
        LeaderboardRatingService,
        LeaderboardAggregateService,
        LeaderboardRoleService,
        LeaderboardSeriesService,
        LeaderboardService,
        LeaderboardAdminService,
        LeaderboardDiscordPresenter,
        LeaderboardDiscordRoles,
        LeaderboardCliCommands,
    ],
})
export class LeaderboardCliModule {}
