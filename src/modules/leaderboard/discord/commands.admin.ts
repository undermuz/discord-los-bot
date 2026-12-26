import { Injectable, Logger, OnModuleInit } from "@nestjs/common"
import {
    Channel,
    ChatInputCommandInteraction,
    PermissionFlagsBits,
    TextChannel,
} from "discord.js"
import { replyWithUserError } from "../../../platforms/discord/discord-interaction.util.js"
import { DiscordService } from "../../../platforms/discord/discord.service.js"
import { LeaderboardCatalogService } from "../catalog.service.js"
import { LeaderboardConfigService } from "../config.service.js"
import { LeaderboardAdminService } from "../leaderboard.service.admin.js"
import { LeaderboardService } from "../leaderboard.service.js"
import {
    DEFAULT_TIER_DEFINITIONS,
    MATCH_FORMATS,
    MatchFormat,
} from "../types.js"
import { formatRating } from "../rating.util.js"
import { LeaderboardDiscordRoles } from "./roles.js"
import { LeaderboardDiscordPresenter } from "./presenter.js"

@Injectable()
export class LeaderboardAdminDiscordCommands implements OnModuleInit {
    private readonly logger = new Logger(LeaderboardAdminDiscordCommands.name)

    constructor(
        private readonly discordService: DiscordService,
        private readonly leaderboardService: LeaderboardService,
        private readonly configService: LeaderboardConfigService,
        private readonly catalogService: LeaderboardCatalogService,
        private readonly rolesAdapter: LeaderboardDiscordRoles,
        private readonly presenter: LeaderboardDiscordPresenter,
        private readonly adminService: LeaderboardAdminService,
    ) {}

    onModuleInit(): void {
        this.discordService.registerCommand(
            "leaderboard-setup-formats",
            (interaction) => this.commandSetupFormats(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-setup-special-roles",
            (interaction) => this.commandSetupSpecialRoles(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-setup-roles",
            (interaction) => this.commandSetupTierRole(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-reset-rating",
            (interaction) => this.commandResetPlayerRating(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-adjust-rating",
            (interaction) => this.commandAdjustPlayerRating(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-reset-stats",
            (interaction) => this.commandResetPlayerStats(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-freeze-player",
            (interaction) => this.commandFreezePlayer(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-reset-cache",
            (interaction) => this.commandResetCatalogCache(interaction),
        )
        this.discordService.registerCommand(
            "leaderboard-refresh-match",
            (interaction) => this.commandRefreshMatchMessages(interaction),
        )
    }

    private async commandSetupFormats(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const formats = MATCH_FORMATS.filter(
            (format) =>
                interaction.options.getBoolean(format.toLowerCase()) === true,
        ) as MatchFormat[]

        if (formats.length === 0) {
            await interaction.reply({
                content: "Select at least one favorite format",
                ephemeral: true,
            })
            return
        }

        const config = await this.configService.setFavoriteFormats(
            interaction.guildId!,
            formats,
        )

        await interaction.reply({
            content: `Favorite formats updated: ${config.favoriteFormats.join(", ")}`,
            ephemeral: true,
        })
    }

    private async commandSetupSpecialRoles(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const calibrationRole = interaction.options.getRole(
            "calibration_role",
            true,
        )
        const freezeRole = interaction.options.getRole("freeze_role", true)

        await this.configService.setSpecialRoles(
            interaction.guildId!,
            calibrationRole.id,
            freezeRole.id,
        )

        await interaction.reply({
            content: "Calibration and freeze roles updated",
            ephemeral: true,
        })
    }

    private async commandSetupTierRole(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const tierName = interaction.options.getString("tier", true)
        const role = interaction.options.getRole("role", true)

        if (!DEFAULT_TIER_DEFINITIONS.some((tier) => tier.name === tierName)) {
            await interaction.reply({
                content: "Unknown tier name",
                ephemeral: true,
            })
            return
        }

        await this.configService.setTierRole(
            interaction.guildId!,
            tierName,
            role.id,
        )

        await interaction.reply({
            content: `Tier ${tierName} mapped to ${role.name}`,
            ephemeral: true,
        })
    }

    private async commandAdjustPlayerRating(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const guildId = interaction.guildId

        if (!guildId) {
            await interaction.reply({
                content: "Guild only command",
                ephemeral: true,
            })
            return
        }

        const target = interaction.options.getUser("player", true)
        const delta = interaction.options.getNumber("delta", true)
        const formatRaw = interaction.options.getString("format")
        const format = (MATCH_FORMATS as readonly string[]).includes(
            formatRaw ?? "",
        )
            ? (formatRaw as MatchFormat)
            : undefined

        if (formatRaw && !format) {
            await interaction.reply({
                content: "Unknown format",
                ephemeral: true,
            })
            return
        }

        try {
            const adjustment = await this.adminService.adjustPlayerRating(
                guildId,
                target.id,
                delta,
                format,
            )

            await this.rolesAdapter.syncMembers(
                guildId,
                [target.id],
                (userId) => interaction.guild!.members.fetch(userId),
            )

            const sign = adjustment.delta > 0 ? "+" : ""
            const formatLines = adjustment.formatRatings
                .map((item) => `${item.format}: ${formatRating(item.rating)}`)
                .join(", ")

            await interaction.reply({
                content: [
                    `Rating adjusted for ${target.toString()} by ${sign}${formatRating(adjustment.delta)}.`,
                    formatLines,
                    `Main rating is now ${formatRating(adjustment.mainRating)}.`,
                ].join(" "),
                ephemeral: true,
            })
        } catch (error) {
            await replyWithUserError(interaction, {
                error,
                logger: this.logger,
                context: "leaderboard-adjust-rating",
            })
        }
    }

    private async commandResetPlayerRating(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const guildId = interaction.guildId

        if (!guildId) {
            await interaction.reply({
                content: "Guild only command",
                ephemeral: true,
            })
            return
        }

        const target = interaction.options.getUser("player", true)
        const rating = interaction.options.getNumber("rating")

        if (rating !== null && rating < 0) {
            await interaction.reply({
                content: "Rating must be a non-negative number",
                ephemeral: true,
            })
            return
        }

        try {
            const config = await this.configService.requireGuildConfig(guildId)
            const mainRating = await this.adminService.resetPlayerRating(
                guildId,
                target.id,
                rating ?? undefined,
            )
            const appliedRating = rating ?? config.initialRating

            await this.rolesAdapter.syncMembers(
                guildId,
                [target.id],
                (userId) => interaction.guild!.members.fetch(userId),
            )

            await interaction.reply({
                content: [
                    `Rating updated for ${target.toString()}.`,
                    `All formats set to ${formatRating(appliedRating)}, main rating is now ${formatRating(mainRating)}.`,
                ].join(" "),
                ephemeral: true,
            })
        } catch (error) {
            await replyWithUserError(interaction, {
                error,
                logger: this.logger,
                context: "leaderboard-reset-rating",
            })
        }
    }

    private async commandResetPlayerStats(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const guildId = interaction.guildId

        if (!guildId) {
            await interaction.reply({
                content: "Guild only command",
                ephemeral: true,
            })
            return
        }

        const target = interaction.options.getUser("player", true)
        const resetCalibration =
            interaction.options.getBoolean("reset_calibration") === true

        try {
            await this.adminService.resetPlayerStats(
                guildId,
                target.id,
                resetCalibration,
            )

            await this.rolesAdapter.syncMembers(
                guildId,
                [target.id],
                (userId) => interaction.guild!.members.fetch(userId),
            )

            const calibrationNote = resetCalibration
                ? ", calibration history cleared"
                : ""

            await interaction.reply({
                content: `Statistics reset for ${target.toString()}: verified match counts cleared, last played dates cleared, freeze removed${calibrationNote}.`,
                ephemeral: true,
            })
        } catch (error) {
            await replyWithUserError(interaction, {
                error,
                logger: this.logger,
                context: "leaderboard-reset-stats",
            })
        }
    }

    private async commandFreezePlayer(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const guildId = interaction.guildId

        if (!guildId) {
            await interaction.reply({
                content: "Guild only command",
                ephemeral: true,
            })
            return
        }

        const target = interaction.options.getUser("player", true)

        try {
            await this.adminService.freezeInactivePlayer(guildId, target.id)

            await this.rolesAdapter.syncMembers(
                guildId,
                [target.id],
                (userId) => interaction.guild!.members.fetch(userId),
            )

            await interaction.reply({
                content: `Player ${target.toString()} frozen: rating preserved, match counts reset for re-calibration.`,
                ephemeral: true,
            })
        } catch (error) {
            await replyWithUserError(interaction, {
                error,
                logger: this.logger,
                context: "leaderboard-freeze-player",
            })
        }
    }

    private async commandResetCatalogCache(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        try {
            this.catalogService.resetCache()

            await interaction.reply({
                content: "Maps and heroes cache reloaded",
                ephemeral: true,
            })
        } catch (error) {
            await replyWithUserError(interaction, {
                error,
                logger: this.logger,
                context: "leaderboard-reset-cache",
            })
        }
    }

    private async commandRefreshMatchMessages(
        interaction: ChatInputCommandInteraction,
    ): Promise<void> {
        if (!this.isAdmin(interaction)) {
            await interaction.reply({
                content: "Administrator permission required",
                ephemeral: true,
            })
            return
        }

        const guildId = interaction.guildId

        if (!guildId) {
            await interaction.reply({
                content: "Guild only command",
                ephemeral: true,
            })
            return
        }

        const targets = this.parseRefreshTargets(
            interaction.options.getString("matches", true),
        )

        if (!targets) {
            await interaction.reply({
                content: "Ids must be positive numbers separated by commas",
                ephemeral: true,
            })
            return
        }

        await interaction.deferReply({ ephemeral: true })

        const updated: number[] = []
        const failed: string[] = []

        for (const target of targets) {
            try {
                const matchId = await this.resolveRefreshMatchId(
                    guildId,
                    target,
                )
                await this.refreshStoredMatchMessage(
                    interaction,
                    guildId,
                    matchId,
                )
                updated.push(matchId)
            } catch (error) {
                this.logger.error(
                    `Failed to refresh match ${target}`,
                    error instanceof Error ? error.stack : String(error),
                )
                failed.push(
                    `${target}: ${this.refreshMatchErrorMessage(error)}`,
                )
            }
        }

        const lines: string[] = []

        if (updated.length > 0) {
            lines.push(`Updated: ${updated.map((id) => `#${id}`).join(", ")}`)
        }

        lines.push(...failed)

        await interaction.editReply(lines.join("\n"))
    }

    private parseRefreshTargets(raw: string): string[] | null {
        const parts = raw
            .split(",")
            .map((part) => part.trim())
            .filter((part) => part.length > 0)

        if (
            parts.length === 0 ||
            parts.some((part) => !/^[1-9]\d*$/.test(part))
        ) {
            return null
        }

        return [...new Set(parts)]
    }

    private async resolveRefreshMatchId(
        guildId: string,
        target: string,
    ): Promise<number> {
        const matchByMessage =
            await this.leaderboardService.findMatchByMessageAnyStatus(
                guildId,
                target,
            )

        if (matchByMessage) {
            return matchByMessage.id
        }

        if (!this.isDatabaseMatchId(target)) {
            throw new Error("Match not found")
        }

        return Number(target)
    }

    private isDatabaseMatchId(target: string): boolean {
        const value = Number(target)

        return Number.isSafeInteger(value) && String(value) === target
    }

    private async refreshStoredMatchMessage(
        interaction: ChatInputCommandInteraction,
        guildId: string,
        matchId: number,
    ): Promise<void> {
        const display =
            await this.leaderboardService.getMatchDisplayData(matchId)
        const { match } = display

        if (match.guildId !== guildId) {
            throw new Error("Match belongs to another guild")
        }

        if (!match.messageId) {
            throw new Error("Match has no Discord message")
        }

        const channel = await interaction.client.channels.fetch(match.channelId)

        if (!this.isFetchableTextChannel(channel)) {
            throw new Error("Match channel is not available")
        }

        const message = await channel.messages.fetch(match.messageId)

        if (!message.editable) {
            throw new Error("Match message is not editable")
        }

        await this.presenter.refreshMatchMessage(message, match.id)
    }

    private isFetchableTextChannel(
        channel: Channel | null,
    ): channel is TextChannel {
        return (
            !!channel &&
            channel.isTextBased() &&
            "messages" in channel &&
            typeof channel.messages.fetch === "function"
        )
    }

    private refreshMatchErrorMessage(error: unknown): string {
        if (!(error instanceof Error)) {
            return "update failed"
        }

        const known = [
            "Match not found",
            "Match belongs to another guild",
            "Match has no Discord message",
            "Match channel is not available",
            "Match message is not editable",
        ]

        return known.includes(error.message) ? error.message : "update failed"
    }

    private isAdmin(interaction: ChatInputCommandInteraction): boolean {
        const member = interaction.member

        if (!member || typeof member.permissions === "string") {
            return false
        }

        return member.permissions.has(PermissionFlagsBits.Administrator)
    }
}
