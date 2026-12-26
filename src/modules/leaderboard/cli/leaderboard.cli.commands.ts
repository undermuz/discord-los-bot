import { Injectable, Logger, OnModuleInit } from "@nestjs/common"
import { Channel, TextChannel } from "discord.js"
import { DiscordService } from "../../../platforms/discord/discord.service.js"
import { CliService } from "../../../platforms/cli/cli.service.js"
import { LeaderboardCatalogService } from "../catalog.service.js"
import { LeaderboardConfigService } from "../config.service.js"
import { LeaderboardAdminService } from "../leaderboard.service.admin.js"
import { LeaderboardService } from "../leaderboard.service.js"
import {
    DEFAULT_TIER_DEFINITIONS,
    MATCH_FORMATS,
    MatchFormat,
    MatchStatus,
} from "../types.js"
import { formatRating } from "../rating.util.js"
import { LeaderboardDiscordRoles } from "../discord/roles.js"
import { LeaderboardDiscordPresenter } from "../discord/presenter.js"
import {
    formatGuildConfig,
    formatMatchDisplay,
    formatMatchList,
    formatPlayerSummary,
    formatTopPlayers,
} from "./presenter.js"

function asString(args: Record<string, unknown>, key: string): string {
    const value = args[key]
    if (typeof value !== "string" || value.trim().length === 0) {
        throw new Error(`Option --${key} is required`)
    }
    return value.trim()
}

function asOptionalString(
    args: Record<string, unknown>,
    key: string,
): string | undefined {
    const value = args[key]
    if (typeof value !== "string" || value.trim().length === 0) {
        return undefined
    }
    return value.trim()
}

function asNumber(args: Record<string, unknown>, key: string): number {
    const raw = asString(args, key)
    const value = Number(raw)
    if (!Number.isFinite(value)) {
        throw new Error(`Option --${key} must be a number`)
    }
    return value
}

function asOptionalNumber(
    args: Record<string, unknown>,
    key: string,
): number | undefined {
    const raw = asOptionalString(args, key)
    if (raw === undefined) {
        return undefined
    }
    const value = Number(raw)
    if (!Number.isFinite(value)) {
        throw new Error(`Option --${key} must be a number`)
    }
    return value
}

function asPositiveInt(
    args: Record<string, unknown>,
    key: string,
    defaultValue?: number,
): number {
    const raw = asOptionalString(args, key)
    if (raw === undefined) {
        if (defaultValue === undefined) {
            throw new Error(`Option --${key} is required`)
        }
        return defaultValue
    }
    const value = Number(raw)
    if (!Number.isInteger(value) || value <= 0) {
        throw new Error(`Option --${key} must be a positive integer`)
    }
    return value
}

function parseFormats(raw: string): MatchFormat[] {
    const formats = raw
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part.length > 0)

    if (formats.length === 0) {
        throw new Error("Select at least one favorite format")
    }

    for (const format of formats) {
        if (!(MATCH_FORMATS as readonly string[]).includes(format)) {
            throw new Error(`Unknown format: ${format}`)
        }
    }

    return formats as MatchFormat[]
}

function parseFormat(raw: string | undefined): MatchFormat | undefined {
    if (raw === undefined) {
        return undefined
    }
    if (!(MATCH_FORMATS as readonly string[]).includes(raw)) {
        throw new Error(`Unknown format: ${raw}`)
    }
    return raw as MatchFormat
}

@Injectable()
export class LeaderboardCliCommands implements OnModuleInit {
    private readonly logger = new Logger(LeaderboardCliCommands.name)

    constructor(
        private readonly cliService: CliService,
        private readonly discordService: DiscordService,
        private readonly leaderboardService: LeaderboardService,
        private readonly adminService: LeaderboardAdminService,
        private readonly configService: LeaderboardConfigService,
        private readonly catalogService: LeaderboardCatalogService,
        private readonly presenter: LeaderboardDiscordPresenter,
        private readonly rolesAdapter: LeaderboardDiscordRoles,
    ) {}

    onModuleInit(): void {
        this.cliService.registerCommand("guild list", {
            description: "List leaderboard guilds and their configuration",
            options: [{ flags: "--guild <id>", description: "Guild id" }],
            handler: async (args, ctx) => {
                const guildId = asOptionalString(args, "guild")

                if (guildId) {
                    const config =
                        await this.configService.getGuildConfig(guildId)

                    if (!config) {
                        throw new Error(
                            `No leaderboard config for guild ${guildId}`,
                        )
                    }

                    const tiers = await this.configService.getTiers(guildId)
                    for (const line of formatGuildConfig(config, tiers)) {
                        ctx.print(line)
                    }
                    return
                }

                const configs = await this.configService.listGuildConfigs()

                if (configs.length === 0) {
                    ctx.print("No leaderboard guilds configured.")
                    return
                }

                for (const [index, config] of configs.entries()) {
                    if (index > 0) {
                        ctx.print("")
                    }
                    const tiers = await this.configService.getTiers(
                        config.guildId,
                    )
                    for (const line of formatGuildConfig(config, tiers)) {
                        ctx.print(line)
                    }
                }
            },
        })

        this.cliService.registerCommand("guild top", {
            description: "Show the leaderboard top for a guild",
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                { flags: "--size <n>", description: "Number of entries" },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const size = asPositiveInt(args, "size", 10)
                const entries = await this.leaderboardService.getTopPlayers(
                    guildId,
                    size,
                )
                for (const line of formatTopPlayers(size, entries)) {
                    ctx.print(line)
                }
            },
        })

        this.cliService.registerCommand("guild player show", {
            description: "Show a player's leaderboard summary",
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--player <id>",
                    description: "Discord user id",
                    required: true,
                },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const playerId = asString(args, "player")
                const summary =
                    await this.leaderboardService.getPlayerLeaderboardSummary(
                        guildId,
                        playerId,
                    )
                for (const line of formatPlayerSummary(
                    guildId,
                    playerId,
                    summary,
                )) {
                    ctx.print(line)
                }
            },
        })

        this.cliService.registerCommand("guild player rating adjust", {
            description: "Adjust a player's rating",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--player <id>",
                    description: "Discord user id",
                    required: true,
                },
                {
                    flags: "--delta <n>",
                    description: "Rating delta",
                    required: true,
                },
                {
                    flags: "--format <format>",
                    description: "Format (default: all formats)",
                },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const playerId = asString(args, "player")
                const delta = asNumber(args, "delta")
                const format = parseFormat(asOptionalString(args, "format"))

                const adjustment = await this.adminService.adjustPlayerRating(
                    guildId,
                    playerId,
                    delta,
                    format,
                )

                await this.syncRolesSafely(guildId, [playerId], ctx)

                const sign = adjustment.delta > 0 ? "+" : ""
                const formatLines = adjustment.formatRatings
                    .map(
                        (item) =>
                            `${item.format}: ${formatRating(item.rating)}`,
                    )
                    .join(", ")
                ctx.print(
                    `Rating adjusted for ${playerId} by ${sign}${formatRating(adjustment.delta)}.`,
                )
                ctx.print(formatLines)
                ctx.print(
                    `Main rating is now ${formatRating(adjustment.mainRating)}.`,
                )
            },
        })

        this.cliService.registerCommand("guild player rating reset", {
            description: "Reset a player's rating",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--player <id>",
                    description: "Discord user id",
                    required: true,
                },
                {
                    flags: "--rating <n>",
                    description: "Target rating (default: initial rating)",
                },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const playerId = asString(args, "player")
                const rating = asOptionalNumber(args, "rating")

                if (rating !== undefined && rating < 0) {
                    throw new Error("Rating must be a non-negative number")
                }

                const config =
                    await this.configService.requireGuildConfig(guildId)
                const mainRating = await this.adminService.resetPlayerRating(
                    guildId,
                    playerId,
                    rating,
                )

                await this.syncRolesSafely(guildId, [playerId], ctx)

                ctx.print(
                    `Rating updated for ${playerId}. All formats set to ${formatRating(rating ?? config.initialRating)}, main rating is now ${formatRating(mainRating)}.`,
                )
            },
        })

        this.cliService.registerCommand("guild player stats reset", {
            description: "Reset a player's statistics",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--player <id>",
                    description: "Discord user id",
                    required: true,
                },
                {
                    flags: "--reset-calibration",
                    description: "Also reset calibration history",
                },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const playerId = asString(args, "player")
                const resetCalibration = args["resetCalibration"] === true

                await this.adminService.resetPlayerStats(
                    guildId,
                    playerId,
                    resetCalibration,
                )

                await this.syncRolesSafely(guildId, [playerId], ctx)

                ctx.print(
                    `Statistics reset for ${playerId}: verified match counts cleared, last played dates cleared, freeze removed${resetCalibration ? ", calibration history cleared" : ""}.`,
                )
            },
        })

        this.cliService.registerCommand("guild player freeze", {
            description: "Freeze a player (re-calibration)",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--player <id>",
                    description: "Discord user id",
                    required: true,
                },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const playerId = asString(args, "player")

                await this.adminService.freezeInactivePlayer(guildId, playerId)

                await this.syncRolesSafely(guildId, [playerId], ctx)

                ctx.print(
                    `Player ${playerId} frozen: rating preserved, match counts reset for re-calibration.`,
                )
            },
        })

        this.cliService.registerCommand("guild match list", {
            description: "List matches for a guild",
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--player <id>",
                    description: "Filter by discord user id",
                },
                {
                    flags: "--status <status>",
                    description: "pending, verified or cancelled",
                },
                { flags: "--limit <n>", description: "Number of matches" },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const discordUserId = asOptionalString(args, "player")
                const statusRaw = asOptionalString(args, "status")
                const status = statusRaw
                    ? this.parseMatchStatus(statusRaw)
                    : undefined
                const limit = asPositiveInt(args, "limit", 10)

                const details = await this.leaderboardService.listMatches(
                    guildId,
                    { limit, discordUserId, status },
                )
                for (const line of formatMatchList(details)) {
                    ctx.print(line)
                }
            },
        })

        this.cliService.registerCommand("guild match show", {
            description: "Show details of a match by id",
            options: [
                { flags: "--id <n>", description: "Match id", required: true },
            ],
            handler: async (args, ctx) => {
                const matchId = asPositiveInt(args, "id")
                const display =
                    await this.leaderboardService.getMatchDisplayData(matchId)
                for (const line of formatMatchDisplay(display)) {
                    ctx.print(line)
                }
            },
        })

        this.cliService.registerCommand("guild match refresh", {
            description: "Refresh stored Discord messages for matches",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--matches <ids>",
                    description: "Match ids or message ids, comma separated",
                    required: true,
                },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const targets = this.parseRefreshTargets(
                    asString(args, "matches"),
                )

                await this.discordService.ensureLoggedIn()

                const updated: number[] = []
                const failed: string[] = []

                for (const target of targets) {
                    try {
                        const matchId = await this.resolveRefreshMatchId(
                            guildId,
                            target,
                        )
                        await this.refreshStoredMatchMessage(guildId, matchId)
                        updated.push(matchId)
                    } catch (error) {
                        this.logger.error(
                            `Failed to refresh match ${target}`,
                            error instanceof Error
                                ? error.stack
                                : String(error),
                        )
                        failed.push(
                            `${target}: ${this.refreshMatchErrorMessage(error)}`,
                        )
                    }
                }

                if (updated.length > 0) {
                    ctx.print(
                        `Updated: ${updated.map((id) => `#${id}`).join(", ")}`,
                    )
                }
                for (const line of failed) {
                    ctx.print(line)
                }
            },
        })

        this.cliService.registerCommand("guild setup formats", {
            description: "Set favorite formats for a guild",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--formats <list>",
                    description: "Comma separated formats, e.g. 1x1,2x2",
                    required: true,
                },
            ],
            handler: async (args, ctx) => {
                const guildId = asString(args, "guild")
                const config = await this.configService.setFavoriteFormats(
                    guildId,
                    parseFormats(asString(args, "formats")),
                )
                ctx.print(
                    `Favorite formats updated: ${config.favoriteFormats.join(", ")}`,
                )
            },
        })

        this.cliService.registerCommand("guild setup special-roles", {
            description: "Set calibration and freeze roles for a guild",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--calibration-role <id>",
                    description: "Calibration role id",
                    required: true,
                },
                {
                    flags: "--freeze-role <id>",
                    description: "Freeze role id",
                    required: true,
                },
            ],
            handler: async (args, ctx) => {
                await this.configService.setSpecialRoles(
                    asString(args, "guild"),
                    asString(args, "calibrationRole"),
                    asString(args, "freezeRole"),
                )
                ctx.print("Calibration and freeze roles updated")
            },
        })

        this.cliService.registerCommand("guild setup tier-role", {
            description: "Map a rating tier to a Discord role",
            confirm: true,
            options: [
                {
                    flags: "--guild <id>",
                    description: "Guild id",
                    required: true,
                },
                {
                    flags: "--tier <name>",
                    description: "Tier name",
                    required: true,
                },
                {
                    flags: "--role <id>",
                    description: "Discord role id",
                    required: true,
                },
            ],
            handler: async (args, ctx) => {
                const tierName = asString(args, "tier")

                if (
                    !DEFAULT_TIER_DEFINITIONS.some(
                        (tier) => tier.name === tierName,
                    )
                ) {
                    throw new Error(`Unknown tier name: ${tierName}`)
                }

                const tier = await this.configService.setTierRole(
                    asString(args, "guild"),
                    tierName,
                    asString(args, "role"),
                )
                ctx.print(`Tier ${tier.name} mapped to ${tier.roleId}`)
            },
        })

        this.cliService.registerCommand("guild cache reset", {
            description: "Reload maps and heroes cache",
            handler: (_args, ctx) => {
                this.catalogService.resetCache()
                ctx.print(
                    "Maps and heroes cache reloaded (per-process cache; the CLI process exits right after).",
                )
            },
        })
    }

    private parseMatchStatus(raw: string): MatchStatus {
        if ((Object.values(MatchStatus) as string[]).includes(raw)) {
            return raw as MatchStatus
        }
        throw new Error(`Unknown match status: ${raw}`)
    }

    private async syncRolesSafely(
        guildId: string,
        userIds: string[],
        ctx: { printError: (...args: unknown[]) => void },
    ): Promise<void> {
        try {
            await this.discordService.ensureLoggedIn()
        } catch (error) {
            ctx.printError(
                `Role sync skipped: Discord login failed (${error instanceof Error ? error.message : String(error)})`,
            )
            return
        }

        try {
            await this.rolesAdapter.syncMembers(
                guildId,
                userIds,
                async (userId: string) => {
                    try {
                        const guild =
                            await this.discordService.client.guilds.fetch(
                                guildId,
                            )
                        return await guild.members.fetch(userId)
                    } catch {
                        return null
                    }
                },
            )
        } catch (error) {
            ctx.printError(
                `Role sync failed: ${error instanceof Error ? error.message : String(error)}`,
            )
        }
    }

    private parseRefreshTargets(raw: string): string[] {
        const parts = raw
            .split(",")
            .map((part) => part.trim())
            .filter((part) => part.length > 0)

        if (
            parts.length === 0 ||
            parts.some((part) => !/^[1-9]\d*$/.test(part))
        ) {
            throw new Error("Ids must be positive numbers separated by commas")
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

        const channel = await this.discordService.client.channels.fetch(
            match.channelId,
        )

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
}
