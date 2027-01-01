import { beforeEach, describe, expect, it, vi } from "vitest"
import { PermissionFlagsBits } from "discord.js"
import { DISCORD_USER_ERROR_MESSAGE } from "../../../../platforms/discord/discord-interaction.util.js"
import {
    createMockChatInputInteraction,
    createMockUser,
} from "../../../../../test/helpers/discord.mock.js"
import {
    DiscordCommandHandler,
    DiscordService,
} from "../../../../platforms/discord/discord.service.js"
import { LeaderboardCatalogService } from "../../catalog.service.js"
import { LeaderboardConfigService } from "../../config.service.js"
import { LeaderboardAdminService } from "../../leaderboard.service.admin.js"
import { LeaderboardService } from "../../leaderboard.service.js"
import { MatchFormat, MatchStatus, SeriesLength } from "../../types.js"
import { LeaderboardAdminDiscordCommands } from "../commands.admin.js"
import { LeaderboardDiscordCommands } from "../commands.js"
import { LeaderboardDiscordPresenter } from "../presenter.js"
import { LeaderboardDiscordRoles } from "../roles.js"

describe("LeaderboardDiscordCommands", () => {
    let handlers: Map<string, DiscordCommandHandler>
    let leaderboardService: LeaderboardService
    let leaderboardAdminService: LeaderboardAdminService
    let configService: LeaderboardConfigService
    let catalogService: LeaderboardCatalogService
    let rolesAdapter: { syncMembers: ReturnType<typeof vi.fn> }

    beforeEach(() => {
        handlers = new Map()
        leaderboardService = {
            registerMatch: vi.fn().mockResolvedValue({ id: 1 }),
            getMatchDisplayData: vi.fn().mockResolvedValue({
                match: {
                    id: 1,
                    format: MatchFormat.OneVsOne,
                    seriesLength: SeriesLength.Bo1,
                    winnerUserId: "w1",
                    loserUserId: "l1",
                    winnerScore: 1,
                    loserScore: 0,
                    status: "pending",
                },
                config: { verifyEmoji: "✅" },
                winnerRating: 1000,
                loserRating: 1000,
                confirmations: [],
                pendingUsers: ["l1"],
                rounds: [
                    {
                        roundNumber: 1,
                        mapName: "McMinnville OR",
                        winnerUserId: "w1",
                        loserUserId: "l1",
                    },
                ],
            }),
            attachMessageId: vi.fn(),
            finalizeMatch: vi.fn(),
            findMatchByMessageAnyStatus: vi.fn().mockResolvedValue(null),
            getRecentMatches: vi.fn().mockResolvedValue([]),
            getTopPlayers: vi.fn().mockResolvedValue([
                {
                    discordUserId: "w1",
                    mainRating: 1200,
                    totalVerifiedMatches: 10,
                    isFrozen: false,
                },
            ]),
        } as unknown as LeaderboardService

        leaderboardAdminService = {
            adjustPlayerRating: vi.fn().mockResolvedValue({
                delta: 25,
                formatRatings: [{ format: MatchFormat.OneVsOne, rating: 1025 }],
                mainRating: 1025,
            }),
            resetPlayerRating: vi.fn(),
            resetPlayerStats: vi.fn(),
            freezeInactivePlayer: vi.fn(),
        } as unknown as LeaderboardAdminService

        configService = {
            getOrCreateGuildConfig: vi.fn().mockResolvedValue({
                guildId: "g1",
                favoriteFormats: ["1x1", "2x2"],
                verifyEmoji: "✅",
                rejectEmoji: "❌",
                calibrationRoleId: "role-cal",
                freezeRoleId: "role-freeze",
                calibrationMatchThreshold: 10,
                inactivityDays: 60,
                initialRating: 1000,
            }),
            getTiers: vi.fn().mockResolvedValue([
                {
                    id: 1,
                    guildId: "g1",
                    name: "Ангел",
                    minRating: 700,
                    maxRating: 750,
                    roleId: "role-angel",
                },
            ]),
        } as unknown as LeaderboardConfigService

        rolesAdapter = { syncMembers: vi.fn() }

        catalogService = {
            resetCache: vi.fn(),
            getMapAutocompleteChoices: vi.fn().mockReturnValue([]),
            getHeroAutocompleteChoices: vi.fn().mockReturnValue([]),
        } as unknown as LeaderboardCatalogService

        const discordService = {
            registerCommand: vi.fn(
                (name: string, handler: DiscordCommandHandler) => {
                    handlers.set(name, handler)
                },
            ),
            registerAutocomplete: vi.fn(),
        } as unknown as DiscordService

        const presenter = new LeaderboardDiscordPresenter(leaderboardService)
        const commands = new LeaderboardDiscordCommands(
            discordService,
            leaderboardService,
            configService,
            catalogService,
            rolesAdapter as unknown as LeaderboardDiscordRoles,
            presenter,
        )
        const adminCommands = new LeaderboardAdminDiscordCommands(
            discordService,
            leaderboardService,
            configService,
            catalogService,
            rolesAdapter as unknown as LeaderboardDiscordRoles,
            presenter,
            leaderboardAdminService,
        )
        commands.onModuleInit()
        adminCommands.onModuleInit()
    })

    it("registers match and posts verification message", async () => {
        const playerOne = createMockUser({ id: "w1" })
        const playerTwo = createMockUser({ id: "l1" })
        const send = vi.fn().mockResolvedValue({
            id: "msg-1",
            url: "https://discord.com/message/1",
            react: vi.fn(),
        })
        const interaction = createMockChatInputInteraction(
            "new-rating-match",
            {
                format: MatchFormat.OneVsOne,
                series: SeriesLength.Bo1,
                player_1: playerOne,
                player_2: playerTwo,
                map_1: "McMinnville OR",
                round_1_winner: playerOne,
                p1_hero_1: "Achilles",
                p2_hero_1: "Alice",
                first_moves: "p2",
            },
            {
                user: playerOne,
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send,
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("new-rating-match")!(interaction as never)

        expect(leaderboardService.registerMatch).toHaveBeenCalledWith(
            expect.objectContaining({
                playerOneUserId: "w1",
                playerTwoUserId: "l1",
                rounds: [
                    {
                        roundNumber: 1,
                        winnerUserId: "w1",
                        mapName: "McMinnville OR",
                        playerOneHeroName: "Achilles",
                        playerTwoHeroName: "Alice",
                        playerOnePartnerHeroName: "",
                        playerTwoPartnerHeroName: "",
                        firstPlayerUserId: "w1",
                    },
                ],
            }),
        )
        expect(send).toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalled()
    })

    it("registers a 1x1 Bo1 match from um-1x1 as an alias of um-1x1-bo1", async () => {
        const playerOne = createMockUser({ id: "w1" })
        const playerTwo = createMockUser({ id: "l1" })
        const send = vi.fn().mockResolvedValue({
            id: "msg-1",
            url: "https://discord.com/message/1",
            react: vi.fn(),
        })
        const interaction = createMockChatInputInteraction(
            "um-1x1",
            {
                player_1: playerOne,
                player_2: playerTwo,
                map_1: "McMinnville OR",
                round_1_winner: playerOne,
                p1_hero_1: "Achilles",
                p2_hero_1: "Alice",
            },
            {
                user: playerOne,
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send,
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("um-1x1")!(interaction as never)

        expect(leaderboardService.registerMatch).toHaveBeenCalledWith(
            expect.objectContaining({
                format: MatchFormat.OneVsOne,
                seriesLength: SeriesLength.Bo1,
                playerOneUserId: "w1",
                playerTwoUserId: "l1",
                rounds: [
                    expect.objectContaining({
                        roundNumber: 1,
                        winnerUserId: "w1",
                        mapName: "McMinnville OR",
                        playerOneHeroName: "Achilles",
                        playerTwoHeroName: "Alice",
                        firstPlayerUserId: "w1",
                    }),
                ],
            }),
        )
        expect(send).toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalled()
    })

    it("rejects a unique format on new-rating-match", async () => {
        const interaction = createMockChatInputInteraction(
            "new-rating-match",
            {
                format: MatchFormat.LosEnduranceAutumn2026,
                series: SeriesLength.Bo1,
                player_1: createMockUser({ id: "u1" }),
                player_2: createMockUser({ id: "u2" }),
            },
            {
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send: vi.fn(),
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("new-rating-match")!(interaction as never)

        expect(leaderboardService.registerMatch).not.toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalledWith({
            content: "Invalid match format",
            ephemeral: true,
        })
    })

    it("registers a 1x1 Bo1 match from um-1x1-bo1", async () => {
        const playerOne = createMockUser({ id: "w1" })
        const playerTwo = createMockUser({ id: "l1" })
        const send = vi.fn().mockResolvedValue({
            id: "msg-1",
            url: "https://discord.com/message/1",
            react: vi.fn(),
        })
        const interaction = createMockChatInputInteraction(
            "um-1x1-bo1",
            {
                player_1: playerOne,
                player_2: playerTwo,
                map_1: "McMinnville OR",
                round_1_winner: playerOne,
                p1_hero_1: "Achilles",
                p2_hero_1: "Alice",
            },
            {
                user: playerOne,
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send,
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("um-1x1-bo1")!(interaction as never)

        expect(leaderboardService.registerMatch).toHaveBeenCalledWith(
            expect.objectContaining({
                format: MatchFormat.OneVsOne,
                seriesLength: SeriesLength.Bo1,
                playerOneUserId: "w1",
                playerTwoUserId: "l1",
                rounds: [
                    expect.objectContaining({
                        roundNumber: 1,
                        winnerUserId: "w1",
                        mapName: "McMinnville OR",
                        playerOneHeroName: "Achilles",
                        playerTwoHeroName: "Alice",
                    }),
                ],
            }),
        )
    })

    it("registers per-round first players from um-1x1-bo3", async () => {
        const playerOne = createMockUser({ id: "w1" })
        const playerTwo = createMockUser({ id: "l1" })
        const send = vi.fn().mockResolvedValue({
            id: "msg-1",
            url: "https://discord.com/message/1",
            react: vi.fn(),
        })
        const interaction = createMockChatInputInteraction(
            "um-1x1-bo3",
            {
                player_1: playerOne,
                player_2: playerTwo,
                map_1: "McMinnville OR",
                round_1_winner: playerTwo,
                p1_hero_1: "Achilles",
                p2_hero_1: "Alice",
                round_1_first: playerTwo,
                map_2: "Albany OR",
                round_2_winner: playerOne,
                p1_hero_2: "Ajax",
                p2_hero_2: "Atalanta",
                round_2_first: playerOne,
            },
            {
                user: playerOne,
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send,
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("um-1x1-bo3")!(interaction as never)

        expect(leaderboardService.registerMatch).toHaveBeenCalledWith(
            expect.objectContaining({
                format: MatchFormat.OneVsOne,
                seriesLength: SeriesLength.Bo3,
                rounds: [
                    expect.objectContaining({
                        roundNumber: 1,
                        firstPlayerUserId: "l1",
                    }),
                    expect.objectContaining({
                        roundNumber: 2,
                        firstPlayerUserId: "w1",
                    }),
                ],
            }),
        )
    })

    it("reads ordered first moves for a Bo5 series", async () => {
        const playerOne = createMockUser({ id: "w1" })
        const playerTwo = createMockUser({ id: "l1" })
        const send = vi.fn().mockResolvedValue({
            id: "msg-1",
            url: "https://discord.com/message/1",
            react: vi.fn(),
        })
        const interaction = createMockChatInputInteraction(
            "um-1x1-bo5",
            {
                player_1: playerOne,
                player_2: playerTwo,
                map_1: "McMinnville OR",
                round_1_winner: playerOne,
                p1_hero_1: "Achilles",
                p2_hero_1: "Alice",
                first_moves: "p2, p1",
                map_2: "Albany OR",
                round_2_winner: playerTwo,
                p1_hero_2: "Ajax",
                p2_hero_2: "Atalanta",
            },
            {
                user: playerOne,
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send,
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("um-1x1-bo5")!(interaction as never)

        expect(leaderboardService.registerMatch).toHaveBeenCalledWith(
            expect.objectContaining({
                format: MatchFormat.OneVsOne,
                seriesLength: SeriesLength.Bo5,
                rounds: [
                    expect.objectContaining({
                        roundNumber: 1,
                        firstPlayerUserId: "l1",
                    }),
                    expect.objectContaining({
                        roundNumber: 2,
                        firstPlayerUserId: "w1",
                    }),
                ],
            }),
        )
    })

    it("registers a 2x2 Bo1 match from um-2x2", async () => {
        const teamOnePlayer = createMockUser({ id: "t1p1" })
        const teamOnePartner = createMockUser({ id: "t1p2" })
        const teamTwoPlayer = createMockUser({ id: "t2p1" })
        const teamTwoPartner = createMockUser({ id: "t2p2" })
        const send = vi.fn().mockResolvedValue({
            id: "msg-1",
            url: "https://discord.com/message/1",
            react: vi.fn(),
        })
        const interaction = createMockChatInputInteraction(
            "um-2x2",
            {
                team1_p1: teamOnePlayer,
                team1_p2: teamOnePartner,
                team2_p1: teamTwoPlayer,
                team2_p2: teamTwoPartner,
                map_1: "McMinnville OR",
                round_1_winner: teamOnePlayer,
                t1p1_hero_1: "Achilles",
                t1p2_hero_1: "Ajax",
                t2p1_hero_1: "Alice",
                t2p2_hero_1: "Atalanta",
            },
            {
                user: teamOnePlayer,
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send,
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("um-2x2")!(interaction as never)

        expect(leaderboardService.registerMatch).toHaveBeenCalledWith(
            expect.objectContaining({
                format: MatchFormat.TwoVsTwo,
                seriesLength: SeriesLength.Bo1,
                playerOneUserId: "t1p1",
                playerOnePartnerUserId: "t1p2",
                playerTwoUserId: "t2p1",
                playerTwoPartnerUserId: "t2p2",
                rounds: [
                    expect.objectContaining({
                        roundNumber: 1,
                        winnerUserId: "t1p1",
                        mapName: "McMinnville OR",
                        playerOneHeroName: "Achilles",
                        playerOnePartnerHeroName: "Ajax",
                        playerTwoHeroName: "Alice",
                        playerTwoPartnerHeroName: "Atalanta",
                        firstPlayerUserId: "t1p1",
                    }),
                ],
            }),
        )
    })

    it("rejects invalid series via service error", async () => {
        vi.mocked(leaderboardService.registerMatch).mockRejectedValue(
            new Error("Series score must reach 2 wins for Bo3"),
        )

        const interaction = createMockChatInputInteraction(
            "new-rating-match",
            {
                format: MatchFormat.OneVsOne,
                series: SeriesLength.Bo3,
                player_1: createMockUser({ id: "u1" }),
                player_2: createMockUser({ id: "u2" }),
                map_1: "McMinnville OR",
                round_1_winner: createMockUser({ id: "u1" }),
                p1_hero_1: "Achilles",
                p2_hero_1: "Alice",
                first_moves: "p1",
            },
            {
                channel: {
                    id: "c1",
                    isTextBased: () => true,
                    send: vi.fn(),
                },
                guild: { id: "g1" },
            },
        )

        await handlers.get("new-rating-match")!(interaction as never)

        expect(leaderboardService.registerMatch).toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: DISCORD_USER_ERROR_MESSAGE,
            }),
        )
    })

    it("shows top players leaderboard", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-top",
            { size: 10 },
            { guild: { id: "g1" } },
        )

        await handlers.get("leaderboard-top")!(interaction as never)

        expect(leaderboardService.getTopPlayers).toHaveBeenCalledWith("g1", 10)
        expect(interaction.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("**Топ-10 рейтинга**"),
            }),
        )
    })

    it("shows guild config", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-config",
            {},
            { guild: { id: "g1" } },
        )

        await handlers.get("leaderboard-config")!(interaction as never)

        expect(configService.getOrCreateGuildConfig).toHaveBeenCalledWith("g1")
        expect(configService.getTiers).toHaveBeenCalledWith("g1")
        expect(interaction.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining(
                    "**Настройки рейтинга сервера**",
                ),
                ephemeral: true,
            }),
        )
    })

    it("reloads the maps and heroes cache for an administrator", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-reset-cache",
            {},
            {
                guild: { id: "g1" },
                member: {
                    permissions: {
                        has: (flag: bigint) =>
                            flag === PermissionFlagsBits.Administrator,
                    },
                },
            },
        )

        await handlers.get("leaderboard-reset-cache")!(interaction as never)

        expect(catalogService.resetCache).toHaveBeenCalledOnce()
        expect(interaction.reply).toHaveBeenCalledWith({
            content: "Maps and heroes cache reloaded",
            ephemeral: true,
        })
    })

    it("rejects cache reset without administrator permission", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-reset-cache",
            {},
            {
                guild: { id: "g1" },
                member: {
                    permissions: {
                        has: () => false,
                    },
                },
            },
        )

        await handlers.get("leaderboard-reset-cache")!(interaction as never)

        expect(catalogService.resetCache).not.toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalledWith({
            content: "Administrator permission required",
            ephemeral: true,
        })
    })

    it("adjusts a player rating for an administrator", async () => {
        const player = createMockUser({ id: "u1" })
        const interaction = createMockChatInputInteraction(
            "leaderboard-adjust-rating",
            { player, delta: 25, format: MatchFormat.OneVsOne },
            {
                guild: { id: "g1" },
                member: {
                    permissions: {
                        has: (flag: bigint) =>
                            flag === PermissionFlagsBits.Administrator,
                    },
                },
            },
        )

        await handlers.get("leaderboard-adjust-rating")!(interaction as never)

        expect(leaderboardAdminService.adjustPlayerRating).toHaveBeenCalledWith(
            "g1",
            "u1",
            25,
            MatchFormat.OneVsOne,
        )
        expect(rolesAdapter.syncMembers).toHaveBeenCalledWith(
            "g1",
            ["u1"],
            expect.any(Function),
        )
        expect(interaction.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("1x1: 1025.00"),
                ephemeral: true,
            }),
        )
    })

    it("rejects rating adjustment without administrator permission", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-adjust-rating",
            { player: createMockUser({ id: "u1" }), delta: 10 },
            {
                guild: { id: "g1" },
                member: { permissions: { has: () => false } },
            },
        )

        await handlers.get("leaderboard-adjust-rating")!(interaction as never)

        expect(
            leaderboardAdminService.adjustPlayerRating,
        ).not.toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalledWith({
            content: "Administrator permission required",
            ephemeral: true,
        })
    })

    it("shows the latest guild matches", async () => {
        vi.mocked(leaderboardService.getRecentMatches).mockResolvedValue([
            {
                match: {
                    id: 8,
                    format: MatchFormat.OneVsOne,
                    seriesLength: SeriesLength.Bo1,
                    winnerUserId: "w1",
                    loserUserId: "l1",
                    winnerPartnerUserId: null,
                    loserPartnerUserId: null,
                    winnerScore: 1,
                    loserScore: 0,
                    status: MatchStatus.Pending,
                    createdAt: new Date(2026, 2, 4, 9, 30),
                    cancelledByUserId: null,
                },
                rounds: [],
            },
        ] as never)
        const interaction = createMockChatInputInteraction(
            "leaderboard-matches",
            {},
            { guild: { id: "g1" } },
        )

        await handlers.get("leaderboard-matches")!(interaction as never)

        expect(leaderboardService.getRecentMatches).toHaveBeenCalledWith("g1", {
            discordUserId: undefined,
            from: undefined,
        })
        expect(interaction.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining("ожидает подтверждения"),
                ephemeral: true,
            }),
        )
        expect(interaction.followUp).not.toHaveBeenCalled()
    })

    it("filters recent matches by player and start date", async () => {
        const player = createMockUser({ id: "u1" })
        const interaction = createMockChatInputInteraction(
            "leaderboard-matches",
            { player, from: "07.10.2026" },
            { guild: { id: "g1" } },
        )

        await handlers.get("leaderboard-matches")!(interaction as never)

        expect(leaderboardService.getRecentMatches).toHaveBeenCalledWith("g1", {
            discordUserId: "u1",
            from: new Date(2026, 9, 7),
        })
    })

    it("rejects a recent-match date that is not a calendar day", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-matches",
            { from: "2026-02-31" },
            { guild: { id: "g1" } },
        )

        await handlers.get("leaderboard-matches")!(interaction as never)

        expect(leaderboardService.getRecentMatches).not.toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalledWith({
            content: "Дата должна быть в формате ГГГГ-ММ-ДД или ДД.ММ.ГГГГ",
            ephemeral: true,
        })
    })

    it("shows welcome guide in channel", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-welcome",
            {},
            { guild: { id: "g1" } },
        )

        await handlers.get("leaderboard-welcome")!(interaction as never)

        expect(interaction.reply).toHaveBeenCalledWith(
            expect.objectContaining({
                content: expect.stringContaining(
                    "**Настройка (администратор)**",
                ),
            }),
        )
    })

    it("rejects match refresh without administrator permission", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-refresh-match",
            { matches: "65" },
            {
                guild: { id: "g1" },
                member: { permissions: { has: () => false } },
            },
        )

        vi.mocked(leaderboardService.getMatchDisplayData).mockClear()

        await handlers.get("leaderboard-refresh-match")!(interaction as never)

        expect(leaderboardService.getMatchDisplayData).not.toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalledWith({
            content: "Administrator permission required",
            ephemeral: true,
        })
    })

    it("rejects match ids that are not positive numbers", async () => {
        const interaction = createMockChatInputInteraction(
            "leaderboard-refresh-match",
            { matches: "65, abc" },
            {
                guild: { id: "g1" },
                member: {
                    permissions: {
                        has: (flag: bigint) =>
                            flag === PermissionFlagsBits.Administrator,
                    },
                },
            },
        )

        vi.mocked(leaderboardService.getMatchDisplayData).mockClear()

        await handlers.get("leaderboard-refresh-match")!(interaction as never)

        expect(leaderboardService.getMatchDisplayData).not.toHaveBeenCalled()
        expect(interaction.reply).toHaveBeenCalledWith({
            content: "Ids must be positive numbers separated by commas",
            ephemeral: true,
        })
    })

    it("rewrites messages for comma-separated match ids", async () => {
        const refresh = vi
            .spyOn(LeaderboardDiscordPresenter.prototype, "refreshMatchMessage")
            .mockResolvedValue(undefined)
        const message = { id: "m65", editable: true, partial: false }
        const fetchMessage = vi.fn().mockResolvedValue(message)
        vi.mocked(leaderboardService.getMatchDisplayData).mockImplementation(((
            matchId: number,
        ) =>
            Promise.resolve({
                match: {
                    id: matchId,
                    guildId: "g1",
                    channelId: "c1",
                    messageId: `m${matchId}`,
                },
            })) as never)
        const interaction = createMockChatInputInteraction(
            "leaderboard-refresh-match",
            { matches: "65, 72" },
            {
                guild: { id: "g1" },
                member: {
                    permissions: {
                        has: (flag: bigint) =>
                            flag === PermissionFlagsBits.Administrator,
                    },
                },
                deferReply: vi.fn().mockResolvedValue(undefined),
                client: {
                    channels: {
                        fetch: vi.fn().mockResolvedValue({
                            isTextBased: () => true,
                            messages: { fetch: fetchMessage },
                        }),
                    },
                },
            },
        )

        await handlers.get("leaderboard-refresh-match")!(interaction as never)

        expect(refresh).toHaveBeenCalledTimes(2)
        expect(refresh).toHaveBeenCalledWith(message, 65)
        expect(refresh).toHaveBeenCalledWith(message, 72)
        expect(interaction.editReply).toHaveBeenCalledWith("Updated: #65, #72")
        refresh.mockRestore()
    })

    it("rewrites a match found by its Discord message id", async () => {
        const messageId = "131000000000000001"
        const refresh = vi
            .spyOn(LeaderboardDiscordPresenter.prototype, "refreshMatchMessage")
            .mockResolvedValue(undefined)
        const message = { id: messageId, editable: true, partial: false }
        vi.mocked(
            leaderboardService.findMatchByMessageAnyStatus,
        ).mockImplementation((_guildId: string, target: string) =>
            target === messageId ? ({ id: 65 } as never) : null,
        )
        vi.mocked(leaderboardService.getMatchDisplayData).mockResolvedValue({
            match: {
                id: 65,
                guildId: "g1",
                channelId: "c1",
                messageId,
            },
        } as never)
        const interaction = createMockChatInputInteraction(
            "leaderboard-refresh-match",
            { matches: messageId },
            {
                guild: { id: "g1" },
                member: {
                    permissions: {
                        has: (flag: bigint) =>
                            flag === PermissionFlagsBits.Administrator,
                    },
                },
                deferReply: vi.fn().mockResolvedValue(undefined),
                client: {
                    channels: {
                        fetch: vi.fn().mockResolvedValue({
                            isTextBased: () => true,
                            messages: {
                                fetch: vi.fn().mockResolvedValue(message),
                            },
                        }),
                    },
                },
            },
        )

        await handlers.get("leaderboard-refresh-match")!(interaction as never)

        expect(
            leaderboardService.findMatchByMessageAnyStatus,
        ).toHaveBeenCalledWith("g1", messageId)
        expect(leaderboardService.getMatchDisplayData).toHaveBeenCalledWith(65)
        expect(refresh).toHaveBeenCalledWith(message, 65)
        expect(interaction.editReply).toHaveBeenCalledWith("Updated: #65")
        refresh.mockRestore()
    })

    it("reports matches that cannot be refreshed", async () => {
        const refresh = vi
            .spyOn(LeaderboardDiscordPresenter.prototype, "refreshMatchMessage")
            .mockResolvedValue(undefined)
        vi.mocked(leaderboardService.getMatchDisplayData).mockImplementation(((
            matchId: number,
        ) => {
            if (matchId === 7) {
                return Promise.reject(new Error("Match not found"))
            }

            return Promise.resolve({
                match: {
                    id: matchId,
                    guildId: matchId === 99 ? "other" : "g1",
                    channelId: "c1",
                    messageId: matchId === 3 ? null : `m${matchId}`,
                },
            })
        }) as never)
        const interaction = createMockChatInputInteraction(
            "leaderboard-refresh-match",
            { matches: "7, 99, 3" },
            {
                guild: { id: "g1" },
                member: {
                    permissions: {
                        has: (flag: bigint) =>
                            flag === PermissionFlagsBits.Administrator,
                    },
                },
                deferReply: vi.fn().mockResolvedValue(undefined),
                client: {
                    channels: {
                        fetch: vi.fn(),
                    },
                },
            },
        )

        await handlers.get("leaderboard-refresh-match")!(interaction as never)

        expect(refresh).not.toHaveBeenCalled()
        expect(interaction.editReply).toHaveBeenCalledWith(
            [
                "7: Match not found",
                "99: Match belongs to another guild",
                "3: Match has no Discord message",
            ].join("\n"),
        )
        refresh.mockRestore()
    })
})
