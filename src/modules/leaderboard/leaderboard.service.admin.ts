import { Injectable } from "@nestjs/common"
import { InjectRepository } from "@nestjs/typeorm"
import { Repository } from "typeorm"
import {
    PlayerRating,
    PlayerState,
} from "../../database/entities/player-rating.entity.js"
import { LeaderboardAggregateService } from "./aggregate.service.js"
import { LeaderboardConfigService } from "./config.service.js"
import { LeaderboardRatingService } from "./rating.service.js"
import { roundRating } from "./rating.util.js"
import { MATCH_FORMATS, MatchFormat } from "./types.js"

export interface RatingAdjustment {
    delta: number
    formatRatings: Array<{ format: MatchFormat; rating: number }>
    mainRating: number
}

@Injectable()
export class LeaderboardAdminService {
    constructor(
        @InjectRepository(PlayerRating)
        private readonly playerRatingRepository: Repository<PlayerRating>,
        @InjectRepository(PlayerState)
        private readonly playerStateRepository: Repository<PlayerState>,
        private readonly configService: LeaderboardConfigService,
        private readonly ratingService: LeaderboardRatingService,
        private readonly aggregateService: LeaderboardAggregateService,
    ) {}

    async freezeInactivePlayer(
        guildId: string,
        discordUserId: string,
    ): Promise<void> {
        const state = await this.getOrCreatePlayerState(guildId, discordUserId)
        state.isFrozen = true
        await this.playerStateRepository.save(state)

        const ratings = await this.playerRatingRepository.find({
            where: { guildId, discordUserId },
        })

        for (const rating of ratings) {
            rating.verifiedMatchCount = 0
        }

        if (ratings.length > 0) {
            await this.playerRatingRepository.save(ratings)
        }
    }

    async resetPlayerRating(
        guildId: string,
        discordUserId: string,
        rating?: number,
    ): Promise<number> {
        const config = await this.configService.requireGuildConfig(guildId)
        const targetRating = roundRating(rating ?? config.initialRating)
        const ratings = await Promise.all(
            MATCH_FORMATS.map((format) =>
                this.getOrCreatePlayerRating(
                    guildId,
                    discordUserId,
                    format,
                    config.initialRating,
                ),
            ),
        )

        for (const playerRating of ratings) {
            playerRating.rating = targetRating
        }

        await this.playerRatingRepository.save(ratings)

        return this.aggregateService.getMainRating(
            guildId,
            discordUserId,
            config,
        )
    }

    async resetPlayerStats(
        guildId: string,
        discordUserId: string,
        resetCalibrationCompleted = false,
    ): Promise<void> {
        const config = await this.configService.requireGuildConfig(guildId)
        const ratings = await Promise.all(
            MATCH_FORMATS.map((format) =>
                this.getOrCreatePlayerRating(
                    guildId,
                    discordUserId,
                    format,
                    config.initialRating,
                ),
            ),
        )

        for (const playerRating of ratings) {
            playerRating.verifiedMatchCount = 0
            playerRating.lastPlayedAt = null

            if (resetCalibrationCompleted) {
                playerRating.calibrationCompleted = false
            }
        }

        await this.playerRatingRepository.save(ratings)

        const state = await this.getOrCreatePlayerState(guildId, discordUserId)

        state.statsResetAt = new Date()
        state.isFrozen = false
        await this.playerStateRepository.save(state)
    }

    async adjustPlayerRating(
        guildId: string,
        discordUserId: string,
        delta: number,
        format?: MatchFormat,
    ): Promise<RatingAdjustment> {
        const config = await this.configService.requireGuildConfig(guildId)
        const roundedDelta = roundRating(delta)
        const formats = format ? [format] : MATCH_FORMATS
        const ratings = await Promise.all(
            formats.map((matchFormat) =>
                this.getOrCreatePlayerRating(
                    guildId,
                    discordUserId,
                    matchFormat,
                    config.initialRating,
                ),
            ),
        )

        for (const playerRating of ratings) {
            playerRating.rating = Math.max(
                0,
                this.ratingService.applyDelta(
                    playerRating.rating,
                    roundedDelta,
                ),
            )
        }

        await this.playerRatingRepository.save(ratings)

        return {
            delta: roundedDelta,
            formatRatings: ratings.map((playerRating) => ({
                format: playerRating.format as MatchFormat,
                rating: playerRating.rating,
            })),
            mainRating: await this.aggregateService.getMainRating(
                guildId,
                discordUserId,
                config,
            ),
        }
    }

    private async getOrCreatePlayerRating(
        guildId: string,
        discordUserId: string,
        format: MatchFormat,
        initialRating: number,
    ): Promise<PlayerRating> {
        const existing = await this.playerRatingRepository.findOne({
            where: { guildId, discordUserId, format },
        })

        if (existing) {
            return existing
        }

        return this.createPlayerRating(
            guildId,
            discordUserId,
            format,
            initialRating,
        )
    }

    private createPlayerRating(
        guildId: string,
        discordUserId: string,
        format: MatchFormat,
        initialRating: number,
    ): Promise<PlayerRating> {
        return this.playerRatingRepository.save(
            this.playerRatingRepository.create({
                guildId,
                discordUserId,
                format,
                rating: roundRating(initialRating),
            }),
        )
    }

    private async getOrCreatePlayerState(
        guildId: string,
        discordUserId: string,
    ): Promise<PlayerState> {
        let state = await this.playerStateRepository.findOne({
            where: { guildId, discordUserId },
        })

        if (!state) {
            state = await this.playerStateRepository.save(
                this.playerStateRepository.create({
                    guildId,
                    discordUserId,
                    isFrozen: false,
                }),
            )
        }

        return state
    }
}
