import { LeaderboardGuildConfig } from "../../../database/entities/leaderboard-guild-config.entity.js"
import { RatingTierRole } from "../../../database/entities/rating-tier-role.entity.js"
import {
    RatingMatchPlayerChange,
    RatingMatchRound,
} from "../../../database/entities/rating-match.entity.js"
import { formatRating, roundRating } from "../rating.util.js"
import {
    LeaderboardService,
    RecentMatchDetails,
} from "../leaderboard.service.js"
import {
    LeaderboardTopEntry,
    MatchStatus,
    PlayerLeaderboardSummary,
} from "../types.js"

export type MatchDisplayData = Awaited<
    ReturnType<LeaderboardService["getMatchDisplayData"]>
>

function signed(value: number): string {
    const text = formatRating(value)
    return value > 0 ? `+${text}` : text
}

function sideLabel(userId: string, partnerUserId: string | null): string {
    return partnerUserId ? `${userId} (+${partnerUserId})` : userId
}

function formatDate(value: Date | null | undefined): string {
    return value ? value.toISOString() : "—"
}

export function formatGuildConfig(
    config: LeaderboardGuildConfig,
    tiers: RatingTierRole[],
): string[] {
    const lines = [
        `Guild ${config.guildId}`,
        `  favorite formats: ${config.favoriteFormats.length > 0 ? config.favoriteFormats.join(", ") : "none"}`,
        `  initial rating: ${formatRating(config.initialRating)}`,
        `  calibration threshold: ${config.calibrationMatchThreshold} matches`,
        `  inactivity: ${config.inactivityDays} days`,
        `  verify emoji: ${config.verifyEmoji}, reject emoji: ${config.rejectEmoji}, force-verify emoji: ${config.forceVerifyEmoji}`,
        `  calibration role: ${config.calibrationRoleId ?? "not set"}`,
        `  freeze role: ${config.freezeRoleId ?? "not set"}`,
    ]

    if (tiers.length > 0) {
        lines.push("  tiers:")
        for (const tier of tiers) {
            const range =
                tier.maxRating === null
                    ? `${formatRating(tier.minRating)}+`
                    : `${formatRating(tier.minRating)}–${formatRating(tier.maxRating)}`
            lines.push(
                `    ${tier.name}: ${range} (role: ${tier.roleId ?? "not set"})`,
            )
        }
    }

    return lines
}

export function formatTopPlayers(
    size: number,
    entries: LeaderboardTopEntry[],
): string[] {
    if (entries.length === 0) {
        return [`Top-${size} rating`, "No players with verified matches."]
    }

    const lines = [`Top-${size} rating`]
    entries.forEach((entry, index) => {
        lines.push(
            `  ${index + 1}. ${entry.discordUserId} — ${formatRating(entry.mainRating)} (${entry.totalVerifiedMatches} verified matches${entry.isFrozen ? ", frozen" : ""})`,
        )
    })

    return lines
}

export function formatPlayerSummary(
    guildId: string,
    discordUserId: string,
    summary: PlayerLeaderboardSummary,
): string[] {
    const lines = [
        `Player ${discordUserId} (guild ${guildId})`,
        `  main rating: ${formatRating(summary.state.mainRating)}`,
        `  verified matches: ${summary.state.totalVerifiedMatches}`,
        `  frozen: ${summary.state.isFrozen ? "yes" : "no"}`,
    ]

    for (const formatRatingEntry of summary.formatRatings) {
        lines.push(
            `  ${formatRatingEntry.format}: ${formatRating(formatRatingEntry.rating)} (K1 ${formatRatingEntry.k1}, K2 ${formatRatingEntry.k2})`,
        )
    }

    return lines
}

function deltaByUser(changes: RatingMatchPlayerChange[]): Map<string, number> {
    const byUser = new Map<string, number>()
    for (const change of changes) {
        byUser.set(
            change.discordUserId,
            (byUser.get(change.discordUserId) ?? 0) + change.ratingDelta,
        )
    }
    return byUser
}

export function formatMatchDetails(details: RecentMatchDetails): string[] {
    const { match, rounds, ratingChanges } = details
    const lines = [
        `Match #${match.id} (${match.format}, ${match.seriesLength}) — ${match.winnerScore}:${match.loserScore}, status: ${match.status}`,
        `  winner: ${sideLabel(match.winnerUserId, match.winnerPartnerUserId)}`,
        `  loser: ${sideLabel(match.loserUserId, match.loserPartnerUserId)}`,
        `  created: ${formatDate(match.createdAt)}`,
        `  verified: ${formatDate(match.verifiedAt)}`,
    ]

    if (rounds.length > 0) {
        lines.push(
            "  rounds: " +
                rounds
                    .map(
                        (round: RatingMatchRound) =>
                            `#${round.roundNumber} ${round.mapName || "no map"} → ${round.winnerUserId}`,
                    )
                    .join("; "),
        )
    }

    if (ratingChanges.length > 0) {
        const byUser = deltaByUser(ratingChanges)
        lines.push(
            "  rating changes: " +
                [...byUser.entries()]
                    .map(([userId, delta]) => `${userId} ${signed(delta)}`)
                    .join(", "),
        )
    }

    return lines
}

export function formatMatchList(details: RecentMatchDetails[]): string[] {
    if (details.length === 0) {
        return ["No matches found."]
    }

    const lines: string[] = []
    details.forEach((detail, index) => {
        if (index > 0) {
            lines.push("")
        }
        lines.push(...formatMatchDetails(detail))
    })
    return lines
}

export function formatMatchDisplay(display: MatchDisplayData): string[] {
    const {
        match,
        winnerRating,
        loserRating,
        winnerDelta,
        loserDelta,
        rounds,
        confirmations,
        pendingUsers,
    } = display

    const lines = [
        `Match #${match.id} (${match.format}, ${match.seriesLength}) — ${match.winnerScore}:${match.loserScore}, status: ${match.status}`,
        `  winner: ${sideLabel(match.winnerUserId, match.winnerPartnerUserId)}`,
        `  loser: ${sideLabel(match.loserUserId, match.loserPartnerUserId)}`,
        `  winner rating: ${formatRating(winnerRating)}${winnerDelta !== null && winnerDelta !== undefined ? ` (${signed(roundRating(winnerDelta))})` : ""}`,
        `  loser rating: ${formatRating(loserRating)}${loserDelta !== null && loserDelta !== undefined ? ` (${signed(roundRating(loserDelta))})` : ""}`,
        `  created: ${formatDate(match.createdAt)}`,
        `  verified: ${formatDate(match.verifiedAt)}`,
    ]

    if (match.status === MatchStatus.Cancelled) {
        lines.push(
            `  cancelled${match.cancelledByUserId ? ` by ${match.cancelledByUserId}` : ""}${match.cancelledAt ? ` at ${formatDate(match.cancelledAt)}` : ""}`,
        )
    }

    if (rounds.length > 0) {
        lines.push("  rounds:")
        for (const round of rounds) {
            lines.push(
                `    #${round.roundNumber} ${round.mapName || "no map"} → ${round.winnerUserId}`,
            )
        }
    }

    if (confirmations.length > 0) {
        lines.push(
            `  confirmed: ${confirmations.map((confirmation) => confirmation.discordUserId).join(", ")}`,
        )
    }

    if (pendingUsers.length > 0) {
        lines.push(`  awaiting confirmation: ${pendingUsers.join(", ")}`)
    }

    return lines
}
