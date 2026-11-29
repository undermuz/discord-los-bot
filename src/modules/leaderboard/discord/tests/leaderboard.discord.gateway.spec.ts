import { PermissionFlagsBits } from "discord.js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
    createMockDiscordClient,
    createMockGuildMember,
    createMockReaction,
    createMockUser,
    emitAsync,
} from "../../../../../test/helpers/discord.mock.js"
import { DiscordService } from "../../../../platforms/discord/discord.service.js"
import { LeaderboardConfigService } from "../../config.service.js"
import { LeaderboardService } from "../../leaderboard.service.js"
import { MatchStatus } from "../../types.js"
import { LeaderboardDiscordGateway } from "../gateway.js"
import { LeaderboardDiscordPresenter } from "../presenter.js"
import { LeaderboardDiscordRoles } from "../roles.js"

describe("LeaderboardDiscordGateway", () => {
    let gateway: LeaderboardDiscordGateway
    let client: ReturnType<typeof createMockDiscordClient>
    let leaderboardService: LeaderboardService
    let rolesAdapter: LeaderboardDiscordRoles
    let presenter: LeaderboardDiscordPresenter

    beforeEach(() => {
        client = createMockDiscordClient()
        leaderboardService = {
            findMatchByMessage: vi.fn(),
            confirmMatch: vi.fn(),
            forceConfirmMatch: vi.fn(),
            cancelMatch: vi.fn(),
            getRequiredParticipants: vi.fn(
                (match: {
                    winnerUserId: string
                    loserUserId: string
                    winnerPartnerUserId?: string | null
                    loserPartnerUserId?: string | null
                }) =>
                    [
                        match.winnerUserId,
                        match.winnerPartnerUserId,
                        match.loserUserId,
                        match.loserPartnerUserId,
                    ].filter((userId): userId is string => Boolean(userId)),
            ),
        } as unknown as LeaderboardService

        const configService = {
            getGuildConfig: vi.fn().mockResolvedValue({
                verifyEmoji: "✅",
                rejectEmoji: "❌",
                forceVerifyEmoji: "✍️",
            }),
        } as unknown as LeaderboardConfigService

        rolesAdapter = {
            syncMembers: vi.fn(),
        } as unknown as LeaderboardDiscordRoles

        presenter = {
            refreshMatchMessage: vi.fn(),
        } as unknown as LeaderboardDiscordPresenter

        gateway = new LeaderboardDiscordGateway(
            { client } as unknown as DiscordService,
            leaderboardService,
            configService,
            rolesAdapter,
            presenter,
        )
        gateway.onModuleInit()
    })

    it("verifies match and syncs roles on valid reaction", async () => {
        const member = createMockGuildMember([])
        const guild = {
            id: "g1",
            members: { fetch: vi.fn().mockResolvedValue(member) },
        }
        const reaction = createMockReaction({ guild, emojiName: "✅" })
        const user = createMockUser({ id: "l1" })

        vi.mocked(leaderboardService.findMatchByMessage).mockResolvedValue({
            id: 1,
            guildId: "g1",
            messageId: "msg-1",
        } as never)
        vi.mocked(leaderboardService.confirmMatch).mockResolvedValue({
            id: 1,
            status: MatchStatus.Verified,
            winnerUserId: "w1",
            loserUserId: "l1",
        } as never)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.confirmMatch).toHaveBeenCalledWith(
            "g1",
            reaction.message.id,
            "l1",
        )
        expect(presenter.refreshMatchMessage).toHaveBeenCalledWith(
            reaction.message,
            1,
        )
        expect(rolesAdapter.syncMembers).toHaveBeenCalled()
    })

    it("updates message when match is partially confirmed", async () => {
        const reaction = createMockReaction({
            guild: { id: "g1" },
            emojiName: "✅",
        })
        const user = createMockUser({ id: "w1" })

        vi.mocked(leaderboardService.findMatchByMessage).mockResolvedValue({
            id: 1,
            guildId: "g1",
            messageId: "msg-1",
        } as never)
        vi.mocked(leaderboardService.confirmMatch).mockResolvedValue({
            id: 1,
            status: MatchStatus.Pending,
        } as never)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(presenter.refreshMatchMessage).toHaveBeenCalledWith(
            reaction.message,
            1,
        )
        expect(rolesAdapter.syncMembers).not.toHaveBeenCalled()
    })

    it("ignores reactions with wrong emoji", async () => {
        const reaction = createMockReaction({ emojiName: "👍" })
        const user = createMockUser({ id: "l1" })

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.confirmMatch).not.toHaveBeenCalled()
        expect(leaderboardService.cancelMatch).not.toHaveBeenCalled()
    })

    it("passes isAdmin false and skips the message when cancel is rejected", async () => {
        const guild = guildWithAdmin(false)
        const reaction = createMockReaction({ guild, emojiName: "❌" })
        const user = createMockUser({ id: "l1" })

        vi.mocked(leaderboardService.cancelMatch).mockResolvedValue(null)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.cancelMatch).toHaveBeenCalledWith(
            "g1",
            reaction.message.id,
            "l1",
            false,
        )
        expect(leaderboardService.confirmMatch).not.toHaveBeenCalled()
        expect(presenter.refreshMatchMessage).not.toHaveBeenCalled()
        expect(rolesAdapter.syncMembers).not.toHaveBeenCalled()
    })

    it("refreshes a cancelled match without syncing roles when rating is unchanged", async () => {
        const guild = guildWithAdmin(false)
        const reaction = createMockReaction({ guild, emojiName: "❌" })
        const user = createMockUser({ id: "w1" })

        vi.mocked(leaderboardService.cancelMatch).mockResolvedValue({
            match: {
                id: 4,
                winnerUserId: "w1",
                loserUserId: "l1",
                winnerPartnerUserId: null,
                loserPartnerUserId: null,
            },
            ratingReverted: false,
        } as never)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.cancelMatch).toHaveBeenCalledWith(
            "g1",
            reaction.message.id,
            "w1",
            false,
        )
        expect(presenter.refreshMatchMessage).toHaveBeenCalledWith(
            reaction.message,
            4,
        )
        expect(rolesAdapter.syncMembers).not.toHaveBeenCalled()
    })

    it("passes isAdmin true and syncs roles when the rating was reverted", async () => {
        const guild = guildWithAdmin(true)
        const reaction = createMockReaction({ guild, emojiName: "❌" })
        const user = createMockUser({ id: "admin-1" })

        vi.mocked(leaderboardService.cancelMatch).mockResolvedValue({
            match: {
                id: 4,
                winnerUserId: "w1",
                loserUserId: "l1",
                winnerPartnerUserId: null,
                loserPartnerUserId: null,
            },
            ratingReverted: true,
        } as never)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.cancelMatch).toHaveBeenCalledWith(
            "g1",
            reaction.message.id,
            "admin-1",
            true,
        )
        expect(presenter.refreshMatchMessage).toHaveBeenCalledWith(
            reaction.message,
            4,
        )
        expect(rolesAdapter.syncMembers).toHaveBeenCalledWith(
            "g1",
            ["w1", "l1"],
            expect.any(Function),
        )
    })
    it("force-verifies a pending match when an admin reacts with the force emoji", async () => {
        const guild = guildWithAdmin(true)
        const reaction = createMockReaction({ guild, emojiName: "✍️" })
        const user = createMockUser({ id: "admin-1" })

        vi.mocked(leaderboardService.findMatchByMessage).mockResolvedValue({
            id: 1,
            guildId: "g1",
            messageId: "msg-1",
        } as never)
        vi.mocked(leaderboardService.forceConfirmMatch).mockResolvedValue({
            id: 1,
            status: MatchStatus.Verified,
            winnerUserId: "w1",
            loserUserId: "l1",
        } as never)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.forceConfirmMatch).toHaveBeenCalledWith(
            "g1",
            reaction.message.id,
        )
        expect(leaderboardService.confirmMatch).not.toHaveBeenCalled()
        expect(presenter.refreshMatchMessage).toHaveBeenCalledWith(
            reaction.message,
            1,
        )
        expect(rolesAdapter.syncMembers).toHaveBeenCalledWith(
            "g1",
            ["w1", "l1"],
            expect.any(Function),
        )
    })

    it("ignores the force emoji reaction from a non-admin", async () => {
        const guild = guildWithAdmin(false)
        const reaction = createMockReaction({ guild, emojiName: "✍️" })
        const user = createMockUser({ id: "l1" })

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.findMatchByMessage).not.toHaveBeenCalled()
        expect(leaderboardService.forceConfirmMatch).not.toHaveBeenCalled()
        expect(presenter.refreshMatchMessage).not.toHaveBeenCalled()
        expect(rolesAdapter.syncMembers).not.toHaveBeenCalled()
    })

    it("skips the message when force verify finds no pending match", async () => {
        const guild = guildWithAdmin(true)
        const reaction = createMockReaction({ guild, emojiName: "✍️" })
        const user = createMockUser({ id: "admin-1" })

        vi.mocked(leaderboardService.findMatchByMessage).mockResolvedValue(null)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.forceConfirmMatch).not.toHaveBeenCalled()
        expect(presenter.refreshMatchMessage).not.toHaveBeenCalled()
        expect(rolesAdapter.syncMembers).not.toHaveBeenCalled()
    })

    it("force-verifies when the reaction uses a skin tone variant of the force emoji", async () => {
        const guild = guildWithAdmin(true)
        const reaction = createMockReaction({ guild, emojiName: "✍🏼" })
        const user = createMockUser({ id: "admin-1" })

        vi.mocked(leaderboardService.findMatchByMessage).mockResolvedValue({
            id: 1,
            guildId: "g1",
            messageId: "msg-1",
        } as never)
        vi.mocked(leaderboardService.forceConfirmMatch).mockResolvedValue({
            id: 1,
            status: MatchStatus.Verified,
            winnerUserId: "w1",
            loserUserId: "l1",
        } as never)

        await emitAsync(client, "messageReactionAdd", reaction, user)

        expect(leaderboardService.forceConfirmMatch).toHaveBeenCalledWith(
            "g1",
            reaction.message.id,
        )
        expect(presenter.refreshMatchMessage).toHaveBeenCalledWith(
            reaction.message,
            1,
        )
        expect(rolesAdapter.syncMembers).toHaveBeenCalled()
    })
})

function guildWithAdmin(isAdmin: boolean) {
    return {
        id: "g1",
        members: {
            fetch: vi.fn().mockResolvedValue({
                permissions: {
                    has: (flag: bigint) =>
                        isAdmin && flag === PermissionFlagsBits.Administrator,
                },
            }),
        },
    }
}
