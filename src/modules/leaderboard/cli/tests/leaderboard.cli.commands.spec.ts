import { beforeEach, describe, expect, it, vi } from "vitest"
import { CliService } from "../../../../platforms/cli/cli.service.js"
import { LeaderboardCliCommands } from "../leaderboard.cli.commands.js"
import { MatchStatus } from "../../types.js"

type Registration = {
    description: string
    options?: { flags: string; description: string; required?: boolean }[]
    handler: (args: Record<string, unknown>, context: unknown) => Promise<void>
    confirm?: boolean
}

describe("LeaderboardCliCommands", () => {
    let registrations: Map<string, Registration>
    let cliService: CliService
    let discordService: {
        ensureLoggedIn: ReturnType<typeof vi.fn>
        client: {
            guilds: { fetch: ReturnType<typeof vi.fn> }
            channels: { fetch: ReturnType<typeof vi.fn> }
        }
    }
    let leaderboardService: Record<string, ReturnType<typeof vi.fn>>
    let adminService: Record<string, ReturnType<typeof vi.fn>>
    let configService: Record<string, ReturnType<typeof vi.fn>>
    let catalogService: Record<string, ReturnType<typeof vi.fn>>
    let presenter: Record<string, ReturnType<typeof vi.fn>>
    let rolesAdapter: Record<string, ReturnType<typeof vi.fn>>
    let ctx: {
        print: ReturnType<typeof vi.fn>
        printError: ReturnType<typeof vi.fn>
        confirm: ReturnType<typeof vi.fn>
        yes: boolean
    }

    beforeEach(() => {
        registrations = new Map()
        cliService = {
            registerCommand: vi.fn((path: string, definition: Registration) => {
                registrations.set(path, definition)
            }),
        } as unknown as CliService

        discordService = {
            ensureLoggedIn: vi.fn().mockResolvedValue(undefined),
            client: {
                guilds: { fetch: vi.fn() },
                channels: { fetch: vi.fn() },
            },
        }
        leaderboardService = {
            getTopPlayers: vi.fn().mockResolvedValue([
                {
                    discordUserId: "u1",
                    mainRating: 1200,
                    totalVerifiedMatches: 10,
                    isFrozen: false,
                },
            ]),
            getPlayerLeaderboardSummary: vi.fn().mockResolvedValue({
                state: {
                    isFrozen: false,
                    totalVerifiedMatches: 10,
                    mainRating: 1200,
                },
                formatRatings: [{ format: "1x1", rating: 1200, k1: 1, k2: 1 }],
            }),
            listMatches: vi.fn().mockResolvedValue([
                {
                    match: {
                        id: 7,
                        guildId: "g1",
                        format: "1x1",
                        seriesLength: "Bo1",
                        winnerUserId: "w1",
                        winnerPartnerUserId: null,
                        loserUserId: "l1",
                        loserPartnerUserId: null,
                        winnerScore: 1,
                        loserScore: 0,
                        status: MatchStatus.Verified,
                        createdAt: new Date("2026-01-01T00:00:00Z"),
                        verifiedAt: new Date("2026-01-01T01:00:00Z"),
                        cancelledAt: null,
                        cancelledByUserId: null,
                    },
                    rounds: [],
                    ratingChanges: [
                        { matchId: 7, discordUserId: "w1", ratingDelta: 5 },
                        { matchId: 7, discordUserId: "l1", ratingDelta: -5 },
                    ],
                },
            ]),
            getMatchDisplayData: vi.fn().mockResolvedValue({
                match: {
                    id: 7,
                    guildId: "g1",
                    format: "1x1",
                    seriesLength: "Bo1",
                    winnerUserId: "w1",
                    winnerPartnerUserId: null,
                    loserUserId: "l1",
                    loserPartnerUserId: null,
                    winnerScore: 1,
                    loserScore: 0,
                    status: MatchStatus.Verified,
                    createdAt: new Date("2026-01-01T00:00:00Z"),
                    verifiedAt: new Date("2026-01-01T01:00:00Z"),
                    cancelledAt: null,
                    cancelledByUserId: null,
                    channelId: "c1",
                    messageId: "m1",
                },
                winnerRating: 1200,
                loserRating: 1000,
                winnerDelta: 5,
                loserDelta: -5,
                confirmations: [],
                pendingUsers: [],
                rounds: [],
            }),
            findMatchByMessageAnyStatus: vi.fn().mockResolvedValue(null),
        }
        adminService = {
            adjustPlayerRating: vi.fn().mockResolvedValue({
                delta: 25,
                formatRatings: [{ format: "1x1", rating: 1025 }],
                mainRating: 1025,
            }),
            resetPlayerRating: vi.fn().mockResolvedValue(1000),
            resetPlayerStats: vi.fn().mockResolvedValue(undefined),
            freezeInactivePlayer: vi.fn().mockResolvedValue(undefined),
        }
        configService = {
            getGuildConfig: vi.fn().mockResolvedValue({
                guildId: "g1",
                favoriteFormats: ["1x1"],
                verifyEmoji: "✅",
                rejectEmoji: "❌",
                forceVerifyEmoji: "✍️",
                calibrationRoleId: "role-cal",
                freezeRoleId: "role-freeze",
                calibrationMatchThreshold: 10,
                inactivityDays: 60,
                initialRating: 1000,
            }),
            getTiers: vi.fn().mockResolvedValue([
                {
                    guildId: "g1",
                    name: "1000-1099",
                    minRating: 1000,
                    maxRating: 1100,
                    roleId: "role-tier",
                },
            ]),
            listGuildConfigs: vi.fn().mockResolvedValue([
                {
                    guildId: "g1",
                    favoriteFormats: ["1x1"],
                    verifyEmoji: "✅",
                    rejectEmoji: "❌",
                    forceVerifyEmoji: "✍️",
                    calibrationRoleId: "role-cal",
                    freezeRoleId: "role-freeze",
                    calibrationMatchThreshold: 10,
                    inactivityDays: 60,
                    initialRating: 1000,
                },
            ]),
            requireGuildConfig: vi.fn().mockResolvedValue({
                initialRating: 1000,
            }),
            setFavoriteFormats: vi.fn().mockResolvedValue({
                favoriteFormats: ["1x1", "2x2"],
            }),
            setSpecialRoles: vi.fn().mockResolvedValue(undefined),
            setTierRole: vi.fn().mockResolvedValue({
                name: "1000-1099",
                roleId: "role-tier",
            }),
        }
        catalogService = {
            resetCache: vi.fn(),
        }
        presenter = {
            refreshMatchMessage: vi.fn().mockResolvedValue(undefined),
        }
        rolesAdapter = {
            syncMembers: vi.fn().mockResolvedValue(undefined),
        }
        ctx = {
            print: vi.fn(),
            printError: vi.fn(),
            confirm: vi.fn(),
            yes: true,
        }

        const commands = new LeaderboardCliCommands(
            cliService,
            discordService as never,
            leaderboardService as never,
            adminService as never,
            configService as never,
            catalogService as never,
            presenter as never,
            rolesAdapter as never,
        )
        commands.onModuleInit()
    })

    it("registers grouped commands", () => {
        expect(registrations.has("guild list")).toBe(true)
        expect(registrations.has("guild top")).toBe(true)
        expect(registrations.has("guild player rating adjust")).toBe(true)
        expect(registrations.has("guild player freeze")).toBe(true)
        expect(registrations.has("guild match list")).toBe(true)
        expect(registrations.has("guild setup formats")).toBe(true)
    })

    it("guild list without --guild prints all configs", async () => {
        await registrations.get("guild list")!.handler({}, ctx)

        expect(configService.listGuildConfigs).toHaveBeenCalledOnce()
        expect(configService.getTiers).toHaveBeenCalledWith("g1")
        expect(ctx.print).toHaveBeenCalledWith("Guild g1")
        expect(ctx.print).toHaveBeenCalledWith(
            expect.stringContaining("favorite formats: 1x1"),
        )
    })

    it("guild match list calls listMatches and prints human-readable output", async () => {
        await registrations
            .get("guild match list")!
            .handler(
                { guild: "g1", player: "w1", status: "verified", limit: "5" },
                ctx,
            )

        expect(leaderboardService.listMatches).toHaveBeenCalledWith("g1", {
            limit: 5,
            discordUserId: "w1",
            status: MatchStatus.Verified,
        })
        expect(ctx.print).toHaveBeenCalledWith(
            expect.stringContaining("Match #7 (1x1, Bo1)"),
        )
        expect(ctx.print).toHaveBeenCalledWith(
            expect.stringContaining("winner: w1"),
        )
    })

    it("guild player rating adjust adjusts and syncs roles", async () => {
        await registrations
            .get("guild player rating adjust")!
            .handler({ guild: "g1", player: "u1", delta: "25" }, ctx)

        expect(adminService.adjustPlayerRating).toHaveBeenCalledWith(
            "g1",
            "u1",
            25,
            undefined,
        )
        expect(rolesAdapter.syncMembers).toHaveBeenCalledWith(
            "g1",
            ["u1"],
            expect.any(Function),
        )
        expect(ctx.print).toHaveBeenCalledWith(
            expect.stringContaining("Rating adjusted for u1 by +25.00"),
        )
    })

    it("guild setup tier-role rejects unknown tiers", async () => {
        await expect(
            registrations
                .get("guild setup tier-role")!
                .handler({ guild: "g1", tier: "nope", role: "r1" }, ctx),
        ).rejects.toThrow("Unknown tier name")
        expect(configService.setTierRole).not.toHaveBeenCalled()
    })

    it("guild match refresh logs in and refreshes messages", async () => {
        discordService.client.channels.fetch.mockResolvedValue({
            isTextBased: () => true,
            messages: {
                fetch: vi.fn().mockResolvedValue({ editable: true }),
            },
        })

        await registrations
            .get("guild match refresh")!
            .handler({ guild: "g1", matches: "7" }, ctx)

        expect(discordService.ensureLoggedIn).toHaveBeenCalledOnce()
        expect(presenter.refreshMatchMessage).toHaveBeenCalledWith(
            expect.anything(),
            7,
        )
        expect(ctx.print).toHaveBeenCalledWith("Updated: #7")
    })

    it("guild cache reset reloads the cache", async () => {
        await registrations.get("guild cache reset")!.handler({}, ctx)
        expect(catalogService.resetCache).toHaveBeenCalledOnce()
    })
})
