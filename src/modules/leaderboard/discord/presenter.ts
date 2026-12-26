import { Injectable, Logger } from "@nestjs/common"
import { Message, PartialMessage } from "discord.js"
import { LeaderboardGuildConfig } from "../../../database/entities/leaderboard-guild-config.entity.js"
import { RatingTierRole } from "../../../database/entities/rating-tier-role.entity.js"
import {
    RatingMatch,
    RatingMatchRound,
} from "../../../database/entities/rating-match.entity.js"
import { formatRating, roundRating } from "../rating.util.js"
import {
    LeaderboardService,
    RecentMatchDetails,
} from "../leaderboard.service.js"
import { MatchFormat, MatchStatus } from "../types.js"
import type { LeaderboardTopEntry } from "../types.js"

export type MatchDisplayData = Awaited<
    ReturnType<LeaderboardService["getMatchDisplayData"]>
>

@Injectable()
export class LeaderboardDiscordPresenter {
    private readonly logger = new Logger(LeaderboardDiscordPresenter.name)

    constructor(private readonly leaderboardService: LeaderboardService) {}

    async buildMatchMessageContent(matchId: number): Promise<string> {
        const display =
            await this.leaderboardService.getMatchDisplayData(matchId)

        return this.formatMatchContent(display)
    }

    formatMatchContent(display: MatchDisplayData): string {
        const {
            match,
            config,
            pendingUsers,
            rounds,
            playerRatings,
            playerDeltas,
        } = display

        const participantIds = [
            match.winnerUserId,
            match.winnerPartnerUserId,
            match.loserUserId,
            match.loserPartnerUserId,
        ].filter((userId): userId is string => Boolean(userId))
        const confirmedUsers = participantIds.filter(
            (userId) => !pendingUsers.includes(userId),
        )

        const lines = [
            `**Рейтинговый матч №${match.id}**`,
            `**(${match.format}, ${match.seriesLength}) — ${match.winnerScore}:${match.loserScore}**`,
            `${this.formatSide(match.winnerUserId, match.winnerPartnerUserId)} vs ${this.formatSide(match.loserUserId, match.loserPartnerUserId)}`,
        ]

        const ratingLine = this.formatRatingLine(
            match,
            playerRatings,
            playerDeltas,
        )

        if (ratingLine) {
            lines.push(ratingLine)
        }

        lines.push("")

        for (const round of rounds) {
            lines.push(...this.formatRoundLines(match, round, rounds.length))
        }

        if (rounds.length > 0) {
            lines.push("")
        }

        if (match.status === MatchStatus.Cancelled) {
            const cancelledBy = match.cancelledByUserId
                ? ` (<@${match.cancelledByUserId}>)`
                : ""

            lines.push(`❌ **Матч отменён**${cancelledBy}`)

            return lines.join("\n")
        }

        if (match.status === MatchStatus.Verified) {
            lines.push("✅ **Матч верифицирован**")

            return lines.join("\n")
        }

        if (confirmedUsers.length > 0) {
            const confirmedMentions = confirmedUsers
                .map((userId) => `<@${userId}>`)
                .join(", ")

            lines.push(
                `Подтвердили ${config.verifyEmoji}: ${confirmedMentions}`,
            )
        }

        if (pendingUsers.length > 0) {
            const pendingMentions = pendingUsers
                .map((userId) => `<@${userId}>`)
                .join(", ")
            lines.push(`Ожидают подтверждения: ${pendingMentions}`)
        } else if (confirmedUsers.length === participantIds.length) {
            lines.push("Все участники подтверждены.")
        }

        return lines.join("\n")
    }

    private formatRatingWithDelta(
        rating: number,
        delta: number | null | undefined,
    ): string {
        const ratingText = formatRating(rating)

        if (delta === null || delta === undefined) {
            return ratingText
        }

        const arrow = delta < 0 ? "🔻" : "🔼"
        const amount = roundRating(Math.abs(delta))
            .toFixed(2)
            .replace(/\.00$/, "")
            .replace(/(\.\d)0$/, "$1")

        return `${ratingText} (${arrow}${amount})`
    }

    // rating and delta of every participant, grouped by side
    private formatRatingLine(
        match: RatingMatch,
        playerRatings: Map<string, number> | undefined,
        playerDeltas: Map<string, number> | undefined,
    ): string | null {
        if (!playerRatings) {
            return null
        }

        const winnerSide = this.formatSideRatings(
            [match.winnerUserId, match.winnerPartnerUserId],
            playerRatings,
            playerDeltas,
        )
        const loserSide = this.formatSideRatings(
            [match.loserUserId, match.loserPartnerUserId],
            playerRatings,
            playerDeltas,
        )

        return `Рейтинг: ${winnerSide} / ${loserSide}`
    }

    private formatSideRatings(
        playerIds: (string | null)[],
        playerRatings: Map<string, number>,
        playerDeltas: Map<string, number> | undefined,
    ): string {
        const parts: string[] = []

        for (const id of playerIds) {
            if (!id) {
                continue
            }

            const rating = playerRatings.get(id)

            if (rating === undefined) {
                continue
            }

            parts.push(
                this.formatRatingWithDelta(rating, playerDeltas?.get(id)),
            )
        }

        return parts.join(" ")
    }

    private formatSide(userId: string, partnerUserId: string | null): string {
        return partnerUserId
            ? `<@${userId}> <@${partnerUserId}>`
            : `<@${userId}>`
    }

    private formatHeroes(
        heroName: string | null,
        partnerHeroName: string | null,
    ): string {
        return [heroName, partnerHeroName]
            .map((name) => name?.trim() ?? "")
            .filter((name) => name.length > 0)
            .join(", ")
    }

    async refreshMatchMessage(
        message: Message | PartialMessage,
        matchId: number,
    ): Promise<void> {
        const fetched = message.partial ? await message.fetch() : message

        if (!fetched.editable) {
            this.logger.warn(
                `Skip refreshing match ${matchId}: message ${fetched.id} is not editable`,
            )
            return
        }

        const content = await this.buildMatchMessageContent(matchId)
        await fetched.edit(content)
    }

    formatTopLeaderboardContent(
        size: number,
        entries: LeaderboardTopEntry[],
    ): string {
        if (entries.length === 0) {
            return `**Топ-${size} рейтинга**\nНет игроков с верифицированными матчами.`
        }

        const lines = entries.map((entry, index) => {
            const frozenSuffix = entry.isFrozen ? " ❄️" : ""

            return `${index + 1}. <@${entry.discordUserId}> — ${formatRating(entry.mainRating)} (${entry.totalVerifiedMatches} матч.)${frozenSuffix}`
        })

        return [`**Топ-${size} рейтинга**`, "", ...lines].join("\n")
    }

    formatRecentMatchBlocks(
        entries: RecentMatchDetails[],
        filter: { discordUserId?: string; from?: Date },
    ): string[] {
        const header = ["**Последние матчи**"]

        if (filter.discordUserId) {
            header.push(`Игрок: <@${filter.discordUserId}>`)
        }

        if (filter.from) {
            header.push(`С: ${this.formatDate(filter.from)}`)
        }

        if (entries.length === 0) {
            header.push("Нет матчей.")
            return [header.join("\n")]
        }

        return [
            header.join("\n"),
            ...entries.map((entry) => this.formatRecentMatchBlock(entry)),
        ]
    }

    private formatRecentMatchBlock(entry: RecentMatchDetails): string {
        const { match, rounds } = entry
        const lines = [
            `**#${match.id}** ${match.format} ${match.seriesLength} ${match.winnerScore}:${match.loserScore} — ${this.formatMatchStatus(match)} — ${this.formatTimestamp(match.createdAt)}`,
            `${this.formatSide(match.winnerUserId, match.winnerPartnerUserId)} vs ${this.formatSide(match.loserUserId, match.loserPartnerUserId)}`,
        ]
        const ratingLine = this.formatRatingChanges(match, entry.ratingChanges)

        if (ratingLine) {
            lines.push(ratingLine)
        }

        for (const round of rounds) {
            lines.push(...this.formatRoundLines(match, round, rounds.length))
        }

        return lines.join("\n")
    }

    private formatRoundLines(
        match: RatingMatch,
        round: RatingMatchRound,
        roundCount: number,
    ): string[] {
        const sideOneHeroes = this.formatHeroes(
            round.playerOneHeroName,
            round.playerOnePartnerHeroName,
        )
        const sideTwoHeroes = this.formatHeroes(
            round.playerTwoHeroName,
            round.playerTwoPartnerHeroName,
        )
        const hasHeroes = sideOneHeroes.length > 0 || sideTwoHeroes.length > 0
        const roundNumber = roundCount === 1 ? "" : `${round.roundNumber}. `

        const lines = [
            `${roundNumber}${round.mapName} — 🏆${this.formatRoundWinners(
                match,
                round,
            )}`,
        ]

        if (hasHeroes) {
            lines.push(`   Герои: ${sideOneHeroes} vs ${sideTwoHeroes}`)
        }

        if (match.format !== MatchFormat.TwoVsTwo) {
            lines.push(`   Первый ход: <@${round.firstPlayerUserId}>`)
        }

        return lines
    }

    private formatRoundWinners(
        match: RatingMatch,
        round: RatingMatchRound,
    ): string {
        const winnerSide = [match.winnerUserId, match.winnerPartnerUserId]
        const loserSide = [match.loserUserId, match.loserPartnerUserId]
        const team = winnerSide.includes(round.winnerUserId)
            ? winnerSide
            : loserSide.includes(round.winnerUserId)
              ? loserSide
              : [round.winnerUserId]

        return team
            .filter((userId): userId is string => Boolean(userId))
            .map((userId) => `<@${userId}>`)
            .join(" ")
    }

    private formatRatingChanges(
        match: RatingMatch,
        ratingChanges: RecentMatchDetails["ratingChanges"] | undefined,
    ): string | null {
        if (!ratingChanges || ratingChanges.length === 0) {
            return null
        }

        const deltaByUser = new Map(
            ratingChanges.map((change) => [
                change.discordUserId,
                change.ratingDelta,
            ]),
        )
        const participants = [
            match.winnerUserId,
            match.winnerPartnerUserId,
            match.loserUserId,
            match.loserPartnerUserId,
        ].filter((userId): userId is string => Boolean(userId))
        const parts = participants
            .filter((userId) => deltaByUser.has(userId))
            .map(
                (userId) =>
                    `<@${userId}> ${this.formatSignedRating(deltaByUser.get(userId) ?? 0)}`,
            )

        if (parts.length === 0) {
            return null
        }

        return `Рейтинг: ${parts.join(", ")}`
    }

    private formatSignedRating(delta: number): string {
        const formatted = formatRating(delta)

        return delta > 0 ? `+${formatted}` : formatted
    }

    private formatMatchStatus(match: RatingMatch): string {
        if (match.status === MatchStatus.Verified) {
            return "верифицирован"
        }

        if (match.status === MatchStatus.Cancelled) {
            return match.cancelledByUserId
                ? `отменён (<@${match.cancelledByUserId}>)`
                : "отменён"
        }

        return "ожидает подтверждения"
    }

    private formatDate(value: Date): string {
        const pad = (part: number) => String(part).padStart(2, "0")

        return `${pad(value.getDate())}.${pad(value.getMonth() + 1)}.${value.getFullYear()}`
    }

    private formatTimestamp(value: Date): string {
        const pad = (part: number) => String(part).padStart(2, "0")

        return `${this.formatDate(value)} ${pad(value.getHours())}:${pad(value.getMinutes())}`
    }

    formatGuildConfigContent(
        config: LeaderboardGuildConfig,
        tiers: RatingTierRole[],
    ): string {
        const formatRole = (roleId: string | null): string =>
            roleId ? `<@&${roleId}>` : "не задана"

        const tierLines = tiers.map((tier) => {
            const range =
                tier.maxRating === null
                    ? `${tier.minRating}+`
                    : `${tier.minRating}–${tier.maxRating - 1}`

            return `• ${tier.name} (${range}): ${formatRole(tier.roleId)}`
        })

        return [
            "**Настройки рейтинга сервера**",
            "",
            `**Избранные форматы:** ${config.favoriteFormats.join(", ") || "не заданы"}`,
            `**Эмодзи верификации:** ${config.verifyEmoji}`,
            `**Эмодзи отмены:** ${config.rejectEmoji}`,
            `**Стартовый рейтинг:** ${formatRating(config.initialRating)}`,
            `**Порог калибровки:** ${config.calibrationMatchThreshold} матч.`,
            `**Неактивность:** ${config.inactivityDays} дн.`,
            "",
            "**Специальные роли**",
            `• Калибровка: ${formatRole(config.calibrationRoleId)}`,
            `• Заморозка: ${formatRole(config.freezeRoleId)}`,
            "",
            "**Тиры**",
            ...tierLines,
        ].join("\n")
    }

    formatWelcomeContent(): string {
        return [
            "**Рейтинговый бот — руководство**",
            "",
            "**Настройка (администратор)**",
            "",
            "1. В настройках сервера поднимите роль бота **выше** рейтинговых ролей",
            "2. `/leaderboard-setup-formats` - выберите форматы для расчёта основного рейтинга.",
            "3. `/leaderboard-setup-special-roles` - задайте роли для **Калибровка** и **Заморозка**.",
            "4. `/leaderboard-setup-roles` - привяжите Discord-роли к тирам. Команду нужно выполнить для каждого тира.",
            "5. `/leaderboard-adjust-rating` - прибавить или убавить рейтинг игрока. Без формата правка применяется ко всем форматам.",
            "6. `/leaderboard-refresh-match` - заново записать сообщения матчей. Id матча или сообщения, через запятую.",
            "",
            "**Для участников**",
            "",
            "• `/new-rating-match` — матч 1x1: `player_1`, `player_2`, `format`, `series` (Bo1, Bo2, Bo3, Bo5). Для каждого раунда — `map_N`, `round_N_winner`, `p1_hero_N`, `p2_hero_N`. В Bo1 первым всегда ходит игрок 1. В более длинной серии укажите `first_moves`: кто ходил первым в каждом раунде по порядку, `p1` или `p2` (например `p1, p2, p1`).",
            "• `/um-1x1-bo1` — Bo1: первым всегда ходит `player_1`.",
            "• `/um-1x1-bo2`, `/um-1x1-bo3` — для каждого раунда отдельно укажите `round_N_first`.",
            "• `/um-1x1-bo5` — `first_moves` по порядку раундов (`p1, p2, p1`). Отдельное поле на каждый раунд не помещается в лимит Discord (25 опций).",
            "• `/um-2x2` — матч 2x2 Bo1: четыре игрока, карта, победитель и герой каждого. Первым ходит `team1_p1`. Подтверждают все четверо.",
            "• `/um-1x1` — короткий Bo1 для LosEnduranceAutumn2026: `p1`, `p2`, `winner`, `map`. Имена героев не нужны. Первым ходит `p1`.",
            "• `/leaderboard [player]` - посмотреть рейтинг себя или другого игрока.",
            "• `/leaderboard-matches [player] [from]` - последние 10 матчей, кроме отменённых. Без игрока показывает матчи сервера. `from` — дата начала, ГГГГ-ММ-ДД или ДД.ММ.ГГГГ.",
            "• `/leaderboard-top [size]` - топ игроков (10, 50 или 100) по основному рейтингу.",
            "• `/leaderboard-config` - текущие настройки рейтинга сервера.",
            "",
            "**Правила**",
            "",
            "• Стартовый рейтинг - **1000** по каждому формату.",
            "• Основной рейтинг - среднее по избранным форматам сервера.",
            "• Меньше **4** верифицированных матчей - роль калибровки.",
            "• **90** дней без игры в избранных форматах - заморозка и повторная калибровка (рейтинг сохраняется).",
        ].join("\n")
    }
}
