import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { DataSource } from "typeorm"
import { LeaderboardGuildConfig } from "../../../database/entities/leaderboard-guild-config.entity.js"
import { RatingTierRole } from "../../../database/entities/rating-tier-role.entity.js"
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
import { LeaderboardAggregateService } from "../aggregate.service.js"
import { LeaderboardCatalogService } from "../catalog.service.js"
import { LeaderboardConfigService } from "../config.service.js"
import { LeaderboardRatingService } from "../rating.service.js"
import { LeaderboardRoleService } from "../role.service.js"
import { LeaderboardSeriesService } from "../series.service.js"
import { LeaderboardService } from "../leaderboard.service.js"
import { MatchFormat, MatchStatus, SeriesLength } from "../types.js"

const GUILD_ID = "g1"
const WINNER_ID = "winner"
const LOSER_ID = "loser"
const FORMAT = MatchFormat.OneVsOne
const INITIAL_RATING = 1000

const ENTITIES = [
    LeaderboardGuildConfig,
    RatingTierRole,
    PlayerRating,
    PlayerState,
    RatingMatch,
    MatchConfirmation,
    RatingMatchRound,
    RatingMatchPlayerChange,
]

/**
 * Two concurrent finalizeMatch calls on one service instance model duplicate
 * gateway delivery or a blue-green deploy overlap hitting the same pending
 * match. The instance sits on a single DataSource on purpose:
 * better-sqlite3 busy-waits synchronously on write locks, so two connections
 * inside one process deadlock (the waiter blocks the event loop and starves
 * the lock holder). That situation cannot occur in production — one bot
 * process means one connection — and cross-process contention is handled by
 * SQLite locking plus the conditional claim inside the finalize transaction.
 */
describe("LeaderboardService.finalizeMatch (concurrent finalizers)", () => {
    let dbDir: string
    let dbFile: string
    let dataSource: DataSource
    let matchId: number

    function createService(): LeaderboardService {
        const playerRatingRepository = dataSource.getRepository(PlayerRating)

        return new LeaderboardService(
            dataSource.getRepository(RatingMatch),
            dataSource.getRepository(MatchConfirmation),
            dataSource.getRepository(RatingMatchRound),
            dataSource.getRepository(RatingMatchPlayerChange),
            playerRatingRepository,
            dataSource.getRepository(PlayerState),
            new LeaderboardConfigService(
                dataSource.getRepository(LeaderboardGuildConfig),
                dataSource.getRepository(RatingTierRole),
            ),
            new LeaderboardRatingService(),
            new LeaderboardAggregateService(playerRatingRepository),
            new LeaderboardRoleService(),
            new LeaderboardSeriesService(new LeaderboardCatalogService()),
        )
    }

    beforeAll(async () => {
        dbDir = mkdtempSync(join(tmpdir(), "leaderboard-finalize-"))
        dbFile = join(dbDir, "bot.sqlite")

        dataSource = await new DataSource({
            type: "better-sqlite3",
            database: dbFile,
            entities: ENTITIES,
            synchronize: true,
            enableWAL: true,
        }).initialize()

        const configService = new LeaderboardConfigService(
            dataSource.getRepository(LeaderboardGuildConfig),
            dataSource.getRepository(RatingTierRole),
        )
        await configService.getOrCreateGuildConfig(GUILD_ID)

        const playerRatingRepository = dataSource.getRepository(PlayerRating)
        await playerRatingRepository.save(
            [WINNER_ID, LOSER_ID].map((discordUserId) =>
                playerRatingRepository.create({
                    guildId: GUILD_ID,
                    discordUserId,
                    format: FORMAT,
                    rating: INITIAL_RATING,
                }),
            ),
        )

        const playerStateRepository = dataSource.getRepository(PlayerState)
        await playerStateRepository.save(
            [WINNER_ID, LOSER_ID].map((discordUserId) =>
                playerStateRepository.create({
                    guildId: GUILD_ID,
                    discordUserId,
                    isFrozen: false,
                }),
            ),
        )

        const matchRepository = dataSource.getRepository(RatingMatch)
        const match = await matchRepository.save(
            matchRepository.create({
                guildId: GUILD_ID,
                channelId: "c1",
                messageId: "m1",
                format: FORMAT,
                seriesLength: SeriesLength.Bo3,
                registeredByUserId: WINNER_ID,
                winnerUserId: WINNER_ID,
                loserUserId: LOSER_ID,
                winnerScore: 2,
                loserScore: 1,
                status: MatchStatus.Pending,
            }),
        )
        matchId = match.id
    })

    afterAll(async () => {
        await dataSource?.destroy()
        rmSync(dbDir, { recursive: true, force: true })
    })

    it("finalizes exactly once when both interactions finalize the same match", async () => {
        vi.setConfig({ testTimeout: 30_000 })

        // One service instance: the bot is a Nest singleton, so both
        // concurrent interactions share one service and one connection.
        const service = createService()

        const results = await Promise.allSettled([
            service.finalizeMatch(matchId),
            service.finalizeMatch(matchId),
        ])

        const rejected = results.filter(
            (result): result is PromiseRejectedResult =>
                result.status === "rejected",
        )
        const fulfilled = results.filter(
            (result) => result.status === "fulfilled",
        )

        expect(fulfilled).toHaveLength(1)
        expect(rejected).toHaveLength(1)
        expect((rejected[0].reason as Error).message).toBe(
            "Match is not pending",
        )

        const storedMatch = await dataSource
            .getRepository(RatingMatch)
            .findOneBy({ id: matchId })
        expect(storedMatch?.status).toBe(MatchStatus.Verified)
        expect(storedMatch?.verifiedAt).toBeTruthy()

        const changes = await dataSource
            .getRepository(RatingMatchPlayerChange)
            .find({ where: { matchId } })
        expect(changes).toHaveLength(2)
        expect(
            changes.find((change) => change.discordUserId === WINNER_ID)
                ?.ratingDelta,
        ).toBeGreaterThan(0)
        expect(
            changes.find((change) => change.discordUserId === LOSER_ID)
                ?.ratingDelta,
        ).toBeLessThan(0)

        const playerRatingRepository = dataSource.getRepository(PlayerRating)
        const winnerRating = await playerRatingRepository.findOneBy({
            guildId: GUILD_ID,
            discordUserId: WINNER_ID,
            format: FORMAT,
        })
        const loserRating = await playerRatingRepository.findOneBy({
            guildId: GUILD_ID,
            discordUserId: LOSER_ID,
            format: FORMAT,
        })

        expect(winnerRating?.rating).toBeGreaterThan(INITIAL_RATING)
        expect(loserRating?.rating).toBeLessThan(INITIAL_RATING)
        expect(winnerRating?.verifiedMatchCount).toBe(1)
        expect(loserRating?.verifiedMatchCount).toBe(1)
    })
})
