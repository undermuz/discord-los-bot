import { Injectable, Logger, OnModuleInit } from "@nestjs/common"
import {
    Guild,
    Message,
    MessageReaction,
    PartialMessage,
    PartialMessageReaction,
    PartialUser,
    PermissionFlagsBits,
    User,
} from "discord.js"
import { DiscordService } from "../../../platforms/discord/discord.service.js"
import { LeaderboardConfigService } from "../config.service.js"
import { LeaderboardService } from "../leaderboard.service.js"
import { LeaderboardGuildConfig } from "../../../database/entities/leaderboard-guild-config.entity.js"
import { MatchStatus } from "../types.js"
import { LeaderboardDiscordRoles } from "./roles.js"
import { LeaderboardDiscordPresenter } from "./presenter.js"

@Injectable()
export class LeaderboardDiscordGateway implements OnModuleInit {
    private readonly logger = new Logger(LeaderboardDiscordGateway.name)

    constructor(
        private readonly discordService: DiscordService,
        private readonly leaderboardService: LeaderboardService,
        private readonly configService: LeaderboardConfigService,
        private readonly rolesAdapter: LeaderboardDiscordRoles,
        private readonly presenter: LeaderboardDiscordPresenter,
    ) {}

    onModuleInit(): void {
        this.discordService.client.on(
            "messageReactionAdd",
            (reaction, user) => {
                void this.handleReactionAdd(reaction, user)
            },
        )
    }

    private async handleReactionAdd(
        reaction: MessageReaction | PartialMessageReaction,
        user: User | PartialUser,
    ): Promise<void> {
        try {
            if (user.bot) {
                return
            }

            const fetchedReaction = reaction.partial
                ? await reaction.fetch()
                : reaction
            const guild = fetchedReaction.message.guild

            if (!guild) {
                return
            }

            const emojiName = normalizeEmoji(fetchedReaction.emoji.name)

            if (!emojiName) {
                return
            }

            const config = await this.configService.getGuildConfig(guild.id)

            if (!config) {
                return
            }

            if (emojiName === normalizeEmoji(config.rejectEmoji)) {
                await this.handleMatchReject(guild, fetchedReaction, user.id)
                return
            }

            if (emojiName === normalizeEmoji(config.forceVerifyEmoji)) {
                await this.handleMatchForceVerify(
                    guild,
                    fetchedReaction,
                    user.id,
                    config,
                )
                return
            }

            if (emojiName === normalizeEmoji(config.verifyEmoji)) {
                await this.handleMatchVerify(guild, fetchedReaction, user.id)
            }
        } catch (error) {
            this.logger.error(error)
        }
    }

    private async handleMatchForceVerify(
        guild: Guild,
        reaction: MessageReaction | PartialMessageReaction,
        userId: string,
        config: LeaderboardGuildConfig,
    ): Promise<void> {
        if (!(await this.memberIsAdmin(guild, userId))) {
            return
        }

        const match = await this.leaderboardService.findMatchByMessage(
            guild.id,
            reaction.message.id,
        )

        if (!match) {
            return
        }

        const finalized = await this.leaderboardService.forceConfirmMatch(
            guild.id,
            reaction.message.id,
        )

        if (!finalized) {
            return
        }

        await this.refreshMatchMessageSafely(reaction.message, finalized.id)

        if (finalized.status !== MatchStatus.Verified) {
            return
        }

        await this.rolesAdapter.syncMembers(
            guild.id,
            this.leaderboardService.getRequiredParticipants(finalized),
            (memberId) => guild.members.fetch(memberId),
        )

        this.logger.log(
            `Match ${finalized.id} force-verified by admin ${userId} (${config.forceVerifyEmoji})`,
        )
    }

    private async handleMatchVerify(
        guild: Guild,
        reaction: MessageReaction | PartialMessageReaction,
        userId: string,
    ): Promise<void> {
        const match = await this.leaderboardService.findMatchByMessage(
            guild.id,
            reaction.message.id,
        )

        if (!match) {
            return
        }

        const finalized = await this.leaderboardService.confirmMatch(
            guild.id,
            reaction.message.id,
            userId,
        )

        if (!finalized) {
            return
        }

        await this.refreshMatchMessageSafely(reaction.message, finalized.id)

        if (finalized.status !== MatchStatus.Verified) {
            return
        }

        await this.rolesAdapter.syncMembers(
            guild.id,
            this.leaderboardService.getRequiredParticipants(finalized),
            (memberId) => guild.members.fetch(memberId),
        )

        this.logger.log(`Match ${finalized.id} verified and applied`)
    }

    private async handleMatchReject(
        guild: Guild,
        reaction: MessageReaction | PartialMessageReaction,
        userId: string,
    ): Promise<void> {
        const cancelled = await this.leaderboardService.cancelMatch(
            guild.id,
            reaction.message.id,
            userId,
            await this.memberIsAdmin(guild, userId),
        )

        if (!cancelled) {
            return
        }

        await this.refreshMatchMessageSafely(
            reaction.message,
            cancelled.match.id,
        )

        if (cancelled.ratingReverted) {
            await this.rolesAdapter.syncMembers(
                guild.id,
                this.leaderboardService.getRequiredParticipants(
                    cancelled.match,
                ),
                (memberId) => guild.members.fetch(memberId),
            )
        }

        this.logger.log(
            `Match ${cancelled.match.id} cancelled by ${userId}` +
                (cancelled.ratingReverted ? " with rating rollback" : ""),
        )
    }

    private async refreshMatchMessageSafely(
        message: Message | PartialMessage,
        matchId: number,
    ): Promise<void> {
        try {
            await this.presenter.refreshMatchMessage(message, matchId)
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : "unknown error"

            this.logger.error(
                `Failed to refresh match ${matchId} message ${message.id}: ${reason}`,
            )
        }
    }

    private async memberIsAdmin(
        guild: Guild,
        userId: string,
    ): Promise<boolean> {
        try {
            const member = await guild.members.fetch(userId)

            if (typeof member.permissions === "string") {
                return false
            }

            return member.permissions.has(PermissionFlagsBits.Administrator)
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : "unknown error"

            this.logger.warn(
                `Could not resolve permissions for ${userId} in guild ${guild.id}: ${reason}`,
            )
            return false
        }
    }
}

/**
 * Strips skin tone modifiers (Unicode 8+) and variation selectors so that
 * e.g. "✍🏼" matches the configured "✍️".
 */
export function normalizeEmoji(
    emoji: string | null | undefined,
): string | null {
    if (!emoji) {
        return null
    }

    let normalized = emoji.replace(
        /[\u{1F3FB}-\u{1F3FF}]/gu,
        "",
    )

    if (!normalized.includes("\u200d")) {
        normalized = normalized.replace(/\uFE0F/g, "")
    }

    return normalized.length > 0 ? normalized : null
}
