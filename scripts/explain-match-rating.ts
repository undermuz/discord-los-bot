import "dotenv/config"
import Database from "better-sqlite3"
import { resolve } from "node:path"
import {
    computeK1,
    computeK2,
    computeRatingDelta,
    LeaderboardRatingService,
    type RatingCoeffs,
} from "../src/modules/leaderboard/rating.service.js"
import { roundRating } from "../src/modules/leaderboard/rating.util.js"
import { SeriesLength, type SeriesScore } from "../src/modules/leaderboard/types.js"

/**
 * Prints the rating formula for one match the same way finalizeMatch applies it.
 *
 *   task explain:match -- 90
 *   task explain:match -- 90 ./data/<host>_bot.sqlite
 */

const WIN_STREAK_K1_THRESHOLD = 3
const ratingService = new LeaderboardRatingService()

interface CliOptions {
    matchId: number
    dbPath: string
}

interface MatchRow {
    id: number
    guildId: string
    format: string
    status: string
    seriesLength: string
    winnerScore: number
    loserScore: number
    winnerUserId: string
    loserUserId: string
    winnerPartnerUserId: string | null
    loserPartnerUserId: string | null
    verifiedAt: string | null
    createdAt: string
}

interface ChangeRow {
    matchId: number
    discordUserId: string
    ratingDelta: number
    calibrationCompletedBefore: number
}

interface ConfigRow {
    initialRating: number
    calibrationMatchThreshold: number
}

interface PlayerStateRow {
    discordUserId: string
    statsResetAt: string | null
}

interface PlayerRatingRow {
    discordUserId: string
    rating: number
}

interface RoundRow {
    roundNumber: number
    mapName: string
    winnerUserId: string
}

interface Participant {
    discordUserId: string
    side: "winner" | "loser"
    ratingBefore: number
    forwardRating: number
    backwardRating: number
    statsResetAt: string | null
    ratingSource: string
    priorVerifiedCount: number
    calibrationCompletedBefore: boolean
    winStreak: number
    k1: number
    k2: number
    storedDelta: number | null
    history: HistoryLine[]
}

interface HistoryLine {
    matchId: number
    verifiedAt: string | null
    won: boolean
    delta: number
    ratingAfter: number
    opponents: string[]
}

function parseArgs(argv: string[]): CliOptions {
    let matchId: number | null = null
    let dbPath = process.env.DB_PATH ?? "./data/bot.sqlite"
    let hasDbPath = false

    for (let index = 0; index < argv.length; index += 1) {
        const arg = argv[index]

        if (arg === "--db") {
            const value = argv[index + 1]

            if (!value) {
                throw new Error("Укажите путь после --db")
            }

            dbPath = value
            hasDbPath = true
            index += 1
            continue
        }

        if (arg.startsWith("-")) {
            throw new Error(`Неизвестный аргумент ${arg}`)
        }

        if (matchId !== null) {
            if (hasDbPath) {
                throw new Error("Укажите один id матча и один путь к базе")
            }

            dbPath = arg
            hasDbPath = true
            continue
        }

        matchId = Number(arg)

        if (!Number.isInteger(matchId) || matchId <= 0) {
            throw new Error(`Некорректный id матча: ${arg}`)
        }
    }

    if (matchId === null) {
        throw new Error(
            "Использование: task explain:match -- <matchId> [path/to/bot.sqlite]",
        )
    }

    return { matchId, dbPath: resolve(dbPath) }
}

function userId(value: string | null): string | null {
    return value ? value : null
}

function sideUserIds(
    userIdValue: string,
    partnerUserId: string | null,
): string[] {
    return [userIdValue, userId(partnerUserId)].filter(
        (id): id is string => id !== null,
    )
}

function isBefore(left: MatchRow, right: MatchRow): boolean {
    const leftVerifiedAt = left.verifiedAt ?? ""
    const rightVerifiedAt = right.verifiedAt ?? ""

    if (leftVerifiedAt !== rightVerifiedAt) {
        return leftVerifiedAt < rightVerifiedAt
    }

    return left.id < right.id
}

function countsAfterReset(
    verifiedAt: string | null,
    statsResetAt: string | null,
): boolean {
    if (!statsResetAt) {
        return true
    }

    if (!verifiedAt) {
        return false
    }

    const verifiedTime = new Date(verifiedAt).getTime()
    const resetTime = new Date(statsResetAt).getTime()

    return Number.isFinite(verifiedTime) && verifiedTime > resetTime
}

function averageRating(ratings: number[]): number {
    if (ratings.length === 0) {
        return 0
    }

    return roundRating(
        ratings.reduce((total, rating) => total + rating, 0) / ratings.length,
    )
}

function signed(value: number, digits = 2): string {
    const text = value.toFixed(digits)

    return value > 0 ? `+${text}` : text
}

function precise(value: number): string {
    const rounded = Math.round(value * 1e8) / 1e8

    return String(rounded)
}

function k2Reason(
    isCalibrating: boolean,
    hasCompletedCalibrationBefore: boolean,
    priorVerifiedCount: number,
    threshold: number,
): string {
    if (!isCalibrating) {
        return `матчей до этого уже ${priorVerifiedCount} при пороге ${threshold}`
    }

    if (hasCompletedCalibrationBefore) {
        return "калибровка идёт повторно, раньше она уже была завершена"
    }

    return "новый игрок, калибровка ещё не завершалась"
}

/**
 * Same table as resolveMaxPoints in rating.service.ts.
 * Bo5 stays null: the service uses a fixed +1/-1 stub.
 */
function resolveMaxPoints(
    seriesLength: string,
    seriesScore: SeriesScore,
): number | null {
    const { winnerScore, loserScore } = seriesScore

    switch (seriesLength) {
        case SeriesLength.Bo1:
            return 10
        case SeriesLength.Bo2:
            if (winnerScore === 1 && loserScore === 1) {
                return 0
            }

            if (winnerScore === 2 && loserScore === 0) {
                return 20
            }

            return null
        case SeriesLength.Bo3:
            if (winnerScore === 2 && loserScore === 0) {
                return 20
            }

            if (winnerScore === 2 && loserScore === 1) {
                return 10
            }

            return null
        case SeriesLength.Bo5:
            return null
        default:
            return null
    }
}

function main(): void {
    const options = parseArgs(process.argv.slice(2))
    const db = new Database(options.dbPath, {
        readonly: true,
        fileMustExist: true,
    })

    const match = db
        .prepare(
            `SELECT id, guildId, format, status, seriesLength, winnerScore, loserScore,
                    winnerUserId, loserUserId, winnerPartnerUserId, loserPartnerUserId,
                    verifiedAt, createdAt
             FROM rating_matches
             WHERE id = ?`,
        )
        .get(options.matchId) as MatchRow | undefined

    if (!match) {
        throw new Error(`Матч ${options.matchId} не найден в ${options.dbPath}`)
    }

    const config = db
        .prepare(
            `SELECT initialRating, calibrationMatchThreshold
             FROM leaderboard_guild_config
             WHERE guildId = ?`,
        )
        .get(match.guildId) as ConfigRow | undefined

    if (!config) {
        throw new Error(`Нет конфига лидерборда для гильдии ${match.guildId}`)
    }

    const rounds = db
        .prepare(
            `SELECT roundNumber, mapName, winnerUserId
             FROM rating_match_rounds
             WHERE matchId = ?
             ORDER BY roundNumber`,
        )
        .all(match.id) as RoundRow[]

    const storedChanges = db
        .prepare(
            `SELECT matchId, discordUserId, ratingDelta, calibrationCompletedBefore
             FROM rating_match_player_changes
             WHERE matchId = ?`,
        )
        .all(match.id) as ChangeRow[]

    const formatMatches = db
        .prepare(
            `SELECT id, guildId, format, status, seriesLength, winnerScore, loserScore,
                    winnerUserId, loserUserId, winnerPartnerUserId, loserPartnerUserId,
                    verifiedAt, createdAt
             FROM rating_matches
             WHERE guildId = ? AND format = ? AND status = 'verified'
             ORDER BY verifiedAt, id`,
        )
        .all(match.guildId, match.format) as MatchRow[]

    const formatChanges = db
        .prepare(
            `SELECT c.matchId, c.discordUserId, c.ratingDelta, c.calibrationCompletedBefore
             FROM rating_match_player_changes c
             JOIN rating_matches m ON m.id = c.matchId
             WHERE m.guildId = ? AND m.format = ? AND m.status = 'verified'`,
        )
        .all(match.guildId, match.format) as ChangeRow[]

    const participantIds = [
        ...sideUserIds(match.winnerUserId, match.winnerPartnerUserId),
        ...sideUserIds(match.loserUserId, match.loserPartnerUserId),
    ]
    const states = (
        participantIds.length === 0
            ? []
            : (db
                  .prepare(
                      `SELECT discordUserId, statsResetAt
                       FROM player_states
                       WHERE guildId = ?
                         AND discordUserId IN (${participantIds.map(() => "?").join(", ")})`,
                  )
                  .all(match.guildId, ...participantIds) as PlayerStateRow[])
    )
    const currentRatings = (
        participantIds.length === 0
            ? []
            : (db
                  .prepare(
                      `SELECT discordUserId, rating
                       FROM player_ratings
                       WHERE guildId = ? AND format = ?
                         AND discordUserId IN (${participantIds.map(() => "?").join(", ")})`,
                  )
                  .all(
                      match.guildId,
                      match.format,
                      ...participantIds,
                  ) as PlayerRatingRow[])
    )

    db.close()

    const resetAtByUser = new Map(
        states.map((state) => [state.discordUserId, state.statsResetAt]),
    )
    const currentRatingByUser = new Map(
        currentRatings.map((rating) => [rating.discordUserId, rating.rating]),
    )
    const changesByMatch = new Map<number, ChangeRow[]>()

    for (const change of formatChanges) {
        const matchChanges = changesByMatch.get(change.matchId) ?? []
        matchChanges.push(change)
        changesByMatch.set(change.matchId, matchChanges)
    }

    const priorMatches = formatMatches.filter((candidate) =>
        isBefore(candidate, match),
    )
    const laterMatches = formatMatches.filter(
        (candidate) => candidate.id !== match.id && !isBefore(candidate, match),
    )
    const replayRating = new Map<string, number>()

    for (const priorMatch of priorMatches) {
        for (const change of changesByMatch.get(priorMatch.id) ?? []) {
            const before =
                replayRating.get(change.discordUserId) ?? config.initialRating
            replayRating.set(
                change.discordUserId,
                roundRating(before + change.ratingDelta),
            )
        }
    }

    const builtParticipants = participantIds.map((discordUserId) =>
        buildParticipant({
            discordUserId,
            side: sideUserIds(
                match.winnerUserId,
                match.winnerPartnerUserId,
            ).includes(discordUserId)
                ? "winner"
                : "loser",
            match,
            config,
            priorMatches,
            laterMatches,
            changesByMatch,
            replayRating,
            currentRating:
                currentRatingByUser.get(discordUserId) ?? config.initialRating,
            statsResetAt: resetAtByUser.get(discordUserId) ?? null,
            storedChange:
                storedChanges.find(
                    (change) => change.discordUserId === discordUserId,
                ) ?? null,
        }),
    )

    const seriesScore = {
        winnerScore: match.winnerScore,
        loserScore: match.loserScore,
    }
    const solo =
        sideUserIds(match.winnerUserId, match.winnerPartnerUserId).length ===
            1 &&
        sideUserIds(match.loserUserId, match.loserPartnerUserId).length === 1
    const participants = selectRatings(
        builtParticipants,
        match.seriesLength,
        seriesScore,
        solo,
    )
    const lines: string[] = []
    const mismatches: string[] = []

    lines.push(`Матч #${match.id}`)
    lines.push(`База: ${options.dbPath}`)
    lines.push(`Гильдия: ${match.guildId}`)
    lines.push(`Формат: ${match.format}`)
    lines.push(
        `Серия: ${match.seriesLength} ${match.winnerScore}:${match.loserScore}`,
    )
    lines.push(`Статус: ${match.status}`)
    lines.push(`Создан: ${match.createdAt}`)
    lines.push(`Подтверждён: ${match.verifiedAt ?? "—"}`)
    lines.push(
        `Старт рейтинга: ${config.initialRating.toFixed(2)}, порог калибровки: ${config.calibrationMatchThreshold}`,
    )

    if (rounds.length > 0) {
        lines.push(
            `Раунды: ${rounds
                .map(
                    (round) =>
                        `#${round.roundNumber} ${round.mapName || "без карты"} → ${round.winnerUserId}`,
                )
                .join("; ")}`,
        )
    }

    lines.push("")
    lines.push("Участники")

    for (const participant of participants) {
        lines.push(...describeParticipant(participant, config))
        lines.push("")
    }

    if (match.seriesLength === SeriesLength.Bo5) {
        lines.push(
            "Bo5 не считает Elo. LeaderboardRatingService возвращает фиксированные +1 / −1, коэффициенты на дельту не влияют.",
        )
        const serviceDelta = ratingService.applyResult(
            SeriesLength.Bo5,
            0,
            0,
            seriesScore,
            neutralCoeffs(),
        )
        lines.push(
            `Сервис: победитель ${signed(serviceDelta.winnerDelta)}, проигравший ${signed(serviceDelta.loserDelta)}`,
        )
        mismatches.push(
            ...compareStored(
                participants,
                new Map(
                    participants.map((participant) => [
                        participant.discordUserId,
                        participant.side === "winner"
                            ? serviceDelta.winnerDelta
                            : serviceDelta.loserDelta,
                    ]),
                ),
            ),
        )
    } else if (solo) {
        const winner = participants.find(
            (participant) => participant.side === "winner",
        )
        const loser = participants.find(
            (participant) => participant.side === "loser",
        )

        if (!winner || !loser) {
            throw new Error("В матче 1×1 не найдены обе стороны")
        }

        mismatches.push(
            ...explainSolo(lines, match.seriesLength, seriesScore, winner, loser),
        )
    } else {
        mismatches.push(
            ...explainTeam(lines, match.seriesLength, seriesScore, participants),
        )
    }

    lines.push("")
    lines.push("История рейтинга в этом формате")

    for (const participant of participants) {
        lines.push("")
        lines.push(
            `${participant.side === "winner" ? "Победитель" : "Проигравший"} ${participant.discordUserId}`,
        )

        if (participant.history.length === 0) {
            lines.push(
                `  матчей до этого нет, старт ${config.initialRating.toFixed(2)}`,
            )
            continue
        }

        let rating = config.initialRating

        for (const line of participant.history) {
            if (
                line.matchId === match.id &&
                rating !== participant.ratingBefore
            ) {
                lines.push(
                    `  рейтинг для формулы ${participant.ratingBefore.toFixed(2)}, по дельтам матчей ${rating.toFixed(2)}`,
                )
            }

            if (line.matchId === match.id) {
                lines.push(
                    `  #${line.matchId}  этот матч  ${line.won ? "победа" : "поражение"}  ${signed(line.delta)}  ${rating.toFixed(2)} → ${line.ratingAfter.toFixed(2)}`,
                )
            } else {
                lines.push(
                    `  #${line.matchId}  ${line.verifiedAt ?? "—"}  ${line.won ? "победа" : "поражение"} vs ${line.opponents.join(", ")}  ${signed(line.delta)}  ${rating.toFixed(2)} → ${line.ratingAfter.toFixed(2)}`,
                )
            }

            rating = line.ratingAfter
        }
    }

    lines.push("")

    if (mismatches.length === 0) {
        lines.push("Итог: посчитанная дельта совпадает с записью в базе.")
    } else {
        lines.push("Итог: посчитанная дельта не совпадает с базой.")

        for (const mismatch of mismatches) {
            lines.push(`- ${mismatch}`)
        }
    }

    console.log(lines.join("\n"))

    if (mismatches.length > 0) {
        process.exitCode = 1
    }
}

function buildParticipant(input: {
    discordUserId: string
    side: "winner" | "loser"
    match: MatchRow
    config: ConfigRow
    priorMatches: MatchRow[]
    laterMatches: MatchRow[]
    changesByMatch: Map<number, ChangeRow[]>
    replayRating: Map<string, number>
    currentRating: number
    statsResetAt: string | null
    storedChange: ChangeRow | null
}): Participant {
    const forward =
        input.replayRating.get(input.discordUserId) ?? input.config.initialRating
    let backward = input.currentRating
    const laterChanges = input.laterMatches.flatMap((laterMatch) =>
        (input.changesByMatch.get(laterMatch.id) ?? []).filter(
            (change) => change.discordUserId === input.discordUserId,
        ),
    )

    for (const change of [...laterChanges].reverse()) {
        backward = roundRating(backward - change.ratingDelta)
    }

    if (input.storedChange) {
        backward = roundRating(backward - input.storedChange.ratingDelta)
    }

    const countablePrior = input.priorMatches.filter(
        (priorMatch) =>
            sideUserIds(
                priorMatch.winnerUserId,
                priorMatch.winnerPartnerUserId,
            )
                .concat(
                    sideUserIds(
                        priorMatch.loserUserId,
                        priorMatch.loserPartnerUserId,
                    ),
                )
                .includes(input.discordUserId) &&
            countsAfterReset(priorMatch.verifiedAt, input.statsResetAt),
    )
    const calibrationCompletedBefore = input.storedChange
        ? Boolean(input.storedChange.calibrationCompletedBefore)
        : countablePrior.length >= input.config.calibrationMatchThreshold
    const isCalibrating =
        countablePrior.length < input.config.calibrationMatchThreshold
    const winStreak = consecutiveWins(
        input.priorMatches,
        input.discordUserId,
        input.statsResetAt,
    )
    const history = historyFor(
        input.discordUserId,
        input.config.initialRating,
        [...input.priorMatches, input.match, ...input.laterMatches],
        input.changesByMatch,
    )

    return {
        discordUserId: input.discordUserId,
        side: input.side,
        ratingBefore: forward,
        forwardRating: forward,
        backwardRating: backward,
        statsResetAt: input.statsResetAt,
        ratingSource: "",
        priorVerifiedCount: countablePrior.length,
        calibrationCompletedBefore,
        winStreak,
        k1:
            input.side === "winner" &&
            input.match.seriesLength !== SeriesLength.Bo5
                ? computeK1(winStreak)
                : 1,
        k2:
            input.match.seriesLength === SeriesLength.Bo5
                ? 1
                : computeK2(isCalibrating, calibrationCompletedBefore),
        storedDelta: input.storedChange?.ratingDelta ?? null,
        history,
    }
}

function historyFor(
    discordUserId: string,
    initialRating: number,
    matches: MatchRow[],
    changesByMatch: Map<number, ChangeRow[]>,
): HistoryLine[] {
    const lines: HistoryLine[] = []
    let rating = initialRating

    for (const match of matches) {
        const change = (changesByMatch.get(match.id) ?? []).find(
            (candidate) => candidate.discordUserId === discordUserId,
        )

        if (!change) {
            continue
        }

        const winners = sideUserIds(
            match.winnerUserId,
            match.winnerPartnerUserId,
        )
        const losers = sideUserIds(match.loserUserId, match.loserPartnerUserId)
        const won = winners.includes(discordUserId)
        rating = roundRating(rating + change.ratingDelta)
        lines.push({
            matchId: match.id,
            verifiedAt: match.verifiedAt,
            won,
            delta: change.ratingDelta,
            ratingAfter: rating,
            opponents: won ? losers : winners,
        })
    }

    return lines
}

function consecutiveWins(
    priorMatches: MatchRow[],
    discordUserId: string,
    statsResetAt: string | null,
): number {
    let streak = 0
    const newestFirst = [...priorMatches].reverse()

    for (const priorMatch of newestFirst) {
        if (!countsAfterReset(priorMatch.verifiedAt, statsResetAt)) {
            continue
        }

        const winners = sideUserIds(
            priorMatch.winnerUserId,
            priorMatch.winnerPartnerUserId,
        )
        const losers = sideUserIds(
            priorMatch.loserUserId,
            priorMatch.loserPartnerUserId,
        )

        if (winners.includes(discordUserId)) {
            streak += 1
            continue
        }

        if (!losers.includes(discordUserId)) {
            continue
        }

        break
    }

    return streak
}

function selectRatings(
    participants: Participant[],
    seriesLength: string,
    seriesScore: SeriesScore,
    solo: boolean,
): Participant[] {
    const varied = participants.filter(
        (participant) => participant.forwardRating !== participant.backwardRating,
    )

    if (varied.length === 0 || seriesLength === SeriesLength.Bo5) {
        return withChosenRatings(participants, varied, 0)
    }

    let bestMask = 0
    let bestScore = -1
    const maskCount = 1 << varied.length

    for (let mask = 0; mask < maskCount; mask += 1) {
        const candidate = withChosenRatings(participants, varied, mask)
        const expected = deltasFor(candidate, seriesLength, seriesScore, solo)

        if (!expected) {
            continue
        }

        const score = candidate.reduce((total, participant) => {
            if (participant.storedDelta === null) {
                return total
            }

            return (
                total +
                (expected.get(participant.discordUserId) ===
                participant.storedDelta
                    ? 1
                    : 0)
            )
        }, 0)

        if (score > bestScore) {
            bestScore = score
            bestMask = mask
        }
    }

    return withChosenRatings(participants, varied, bestMask)
}

function withChosenRatings(
    participants: Participant[],
    varied: Participant[],
    mask: number,
): Participant[] {
    return participants.map((participant) => {
        const variedIndex = varied.indexOf(participant)
        const useBackward =
            variedIndex >= 0 && (mask & (1 << variedIndex)) !== 0
        const ratingBefore = useBackward
            ? participant.backwardRating
            : participant.forwardRating

        return {
            ...participant,
            ratingBefore,
            ratingSource: describeRatingSource(participant, ratingBefore),
        }
    })
}

function describeRatingSource(
    participant: Participant,
    ratingBefore: number,
): string {
    const forward = participant.forwardRating
    const backward = participant.backwardRating
    let text: string

    if (forward === backward) {
        text = "сумма дельт сходится с текущим рейтингом минус поздние матчи"
    } else if (ratingBefore === backward) {
        text = `откат текущего рейтинга. Сумма дельт даёт ${forward.toFixed(2)} и не сходится с дельтой в базе`
    } else {
        text = `сумма дельт. Откат текущего рейтинга даёт ${backward.toFixed(2)} и не сходится с дельтой в базе`
    }

    if (participant.statsResetAt) {
        text = `${text}. Сброс статистики: ${participant.statsResetAt}`
    }

    return text
}

function deltasFor(
    participants: Participant[],
    seriesLength: string,
    seriesScore: SeriesScore,
    solo: boolean,
): Map<string, number> | null {
    if (seriesLength === SeriesLength.Bo5) {
        return new Map(
            participants.map((participant) => [
                participant.discordUserId,
                participant.side === "winner" ? 1 : -1,
            ]),
        )
    }

    const maxPoints = resolveMaxPoints(seriesLength, seriesScore)

    if (maxPoints === null) {
        return null
    }

    if (solo) {
        const winner = participants.find(
            (participant) => participant.side === "winner",
        )
        const loser = participants.find(
            (participant) => participant.side === "loser",
        )

        if (!winner || !loser) {
            return null
        }

        const delta = ratingService.applyResult(
            seriesLength as SeriesLength,
            winner.ratingBefore,
            loser.ratingBefore,
            seriesScore,
            {
                winner: { k1: winner.k1, k2: winner.k2 },
                loser: { k1: loser.k1, k2: loser.k2 },
            },
        )

        return new Map([
            [winner.discordUserId, delta.winnerDelta],
            [loser.discordUserId, delta.loserDelta],
        ])
    }

    const winners = participants.filter(
        (participant) => participant.side === "winner",
    )
    const losers = participants.filter(
        (participant) => participant.side === "loser",
    )
    const base = ratingService.applyResult(
        seriesLength as SeriesLength,
        averageRating(winners.map((participant) => participant.ratingBefore)),
        averageRating(losers.map((participant) => participant.ratingBefore)),
        seriesScore,
        neutralCoeffs(),
    )
    const expected = new Map<string, number>()

    for (const participant of winners) {
        expected.set(
            participant.discordUserId,
            roundRating(base.winnerDelta * participant.k1 * participant.k2),
        )
    }

    for (const participant of losers) {
        expected.set(
            participant.discordUserId,
            roundRating(base.loserDelta * participant.k2),
        )
    }

    return expected
}

function describeParticipant(
    participant: Participant,
    config: ConfigRow,
): string[] {
    const isCalibrating =
        participant.priorVerifiedCount < config.calibrationMatchThreshold
    const role = participant.side === "winner" ? "Победитель" : "Проигравший"
    const stored =
        participant.storedDelta === null
            ? "в базе нет"
            : signed(participant.storedDelta)

    return [
        `${role} ${participant.discordUserId}`,
        `  рейтинг до матча: ${participant.ratingBefore.toFixed(2)} (${participant.ratingSource})`,
        `  матчей до этого: ${participant.priorVerifiedCount} / ${config.calibrationMatchThreshold}`,
        `  калибровка раньше завершалась: ${participant.calibrationCompletedBefore ? "да" : "нет"}`,
        `  серия побед до матча: ${participant.winStreak}`,
        participant.side === "winner"
            ? `  K1 = ${participant.k1} (1.2, если серия до матча уже ${WIN_STREAK_K1_THRESHOLD} или больше)`
            : "  K1 на проигравшего не умножается",
        `  K2 = ${participant.k2} (${k2Reason(isCalibrating, participant.calibrationCompletedBefore, participant.priorVerifiedCount, config.calibrationMatchThreshold)})`,
        `  дельта в базе: ${stored}`,
    ]
}

function explainSolo(
    lines: string[],
    seriesLength: string,
    seriesScore: SeriesScore,
    winner: Participant,
    loser: Participant,
): string[] {
    const maxPoints = resolveMaxPoints(seriesLength, seriesScore)
    const coeffs: RatingCoeffs = {
        winner: { k1: winner.k1, k2: winner.k2 },
        loser: { k1: loser.k1, k2: loser.k2 },
    }

    lines.push("Формула 1×1")

    if (maxPoints === null) {
        lines.push(
            `Счёт ${seriesScore.winnerScore}:${seriesScore.loserScore} не поддержан для ${seriesLength}.`,
        )

        return ["сервис не считает такую серию"]
    }

    const steps = eloSteps(
        winner.ratingBefore,
        loser.ratingBefore,
        maxPoints,
        coeffs,
    )
    const serviceDelta = ratingService.applyResult(
        seriesLength as SeriesLength,
        winner.ratingBefore,
        loser.ratingBefore,
        seriesScore,
        coeffs,
    )

    lines.push(...steps.lines)
    lines.push(
        `Сервис applyResult: победитель ${signed(serviceDelta.winnerDelta)}, проигравший ${signed(serviceDelta.loserDelta)}`,
    )

    if (
        serviceDelta.winnerDelta !== steps.winnerDelta ||
        serviceDelta.loserDelta !== steps.loserDelta
    ) {
        lines.push(
            "Шаги скрипта разошлись с LeaderboardRatingService. Смотрите результат сервиса: таблица maxPoints или округление в скрипте устарели.",
        )
    }

    const equal = computeRatingDelta(
        winner.ratingBefore,
        winner.ratingBefore,
        maxPoints,
        coeffs,
    )
    lines.push(
        describeGap(
            steps.ratingDiff,
            equal.winnerDelta,
            steps.winnerDelta,
        ),
    )

    return compareStored(
        [winner, loser],
        new Map([
            [winner.discordUserId, serviceDelta.winnerDelta],
            [loser.discordUserId, serviceDelta.loserDelta],
        ]),
    )
}

function explainTeam(
    lines: string[],
    seriesLength: string,
    seriesScore: SeriesScore,
    participants: Participant[],
): string[] {
    const winners = participants.filter(
        (participant) => participant.side === "winner",
    )
    const losers = participants.filter(
        (participant) => participant.side === "loser",
    )
    const winnerAverage = averageRating(
        winners.map((participant) => participant.ratingBefore),
    )
    const loserAverage = averageRating(
        losers.map((participant) => participant.ratingBefore),
    )
    const maxPoints = resolveMaxPoints(seriesLength, seriesScore)

    lines.push("Формула команды")
    lines.push(
        `Средний рейтинг победителей: ${winnerAverage.toFixed(2)} (${winners.map((participant) => participant.ratingBefore.toFixed(2)).join(", ")})`,
    )
    lines.push(
        `Средний рейтинг проигравших: ${loserAverage.toFixed(2)} (${losers.map((participant) => participant.ratingBefore.toFixed(2)).join(", ")})`,
    )

    if (maxPoints === null) {
        lines.push(
            `Счёт ${seriesScore.winnerScore}:${seriesScore.loserScore} не поддержан для ${seriesLength}.`,
        )

        return ["сервис не считает такую серию"]
    }

    const baseCoeffs = neutralCoeffs()
    const steps = eloSteps(winnerAverage, loserAverage, maxPoints, baseCoeffs)
    const base = ratingService.applyResult(
        seriesLength as SeriesLength,
        winnerAverage,
        loserAverage,
        seriesScore,
        baseCoeffs,
    )
    const expectedByUser = new Map<string, number>()

    lines.push(
        "База считается по средним рейтингам с K1 = 1 и K2 = 1, затем каждый игрок домножает уже округлённую базу на свои K.",
    )
    lines.push(...steps.lines)
    lines.push(
        `Округлённая база: победители ${signed(base.winnerDelta)}, проигравшие ${signed(base.loserDelta)}`,
    )

    for (const participant of winners) {
        const personal = roundRating(base.winnerDelta * participant.k1 * participant.k2)
        expectedByUser.set(participant.discordUserId, personal)
        lines.push(
            `${participant.discordUserId}: round(${precise(base.winnerDelta)} × K1 ${participant.k1} × K2 ${participant.k2}) = ${signed(personal)}`,
        )
    }

    for (const participant of losers) {
        const personal = roundRating(base.loserDelta * participant.k2)
        expectedByUser.set(participant.discordUserId, personal)
        lines.push(
            `${participant.discordUserId}: round(${precise(base.loserDelta)} × K2 ${participant.k2}) = ${signed(personal)}`,
        )
    }

    return compareStored(participants, expectedByUser)
}

function eloSteps(
    winnerRating: number,
    loserRating: number,
    maxPoints: number,
    coeffs: RatingCoeffs,
): { lines: string[]; ratingDiff: number; winnerDelta: number; loserDelta: number } {
    if (maxPoints === 0) {
        return {
            lines: [
                "maxPoints = 0, дельта обеих сторон 0 (ничья серии не двигает рейтинг).",
            ],
            ratingDiff: loserRating - winnerRating,
            winnerDelta: 0,
            loserDelta: 0,
        }
    }

    const ratingDiff = loserRating - winnerRating
    const exponent = ratingDiff / 400
    const tenPow = Math.pow(10, exponent)
    const expected = maxPoints / (1 + tenPow)
    const base = maxPoints - expected
    const diffFactor = 1 + exponent
    const winnerRaw = base * coeffs.winner.k1 * coeffs.winner.k2 * diffFactor
    const loserRaw = -base * coeffs.loser.k2 * diffFactor
    const rounded = computeRatingDelta(
        winnerRating,
        loserRating,
        maxPoints,
        coeffs,
    )

    return {
        ratingDiff,
        winnerDelta: rounded.winnerDelta,
        loserDelta: rounded.loserDelta,
        lines: [
            `maxPoints = ${maxPoints}`,
            `ratingDiff = рейтинг проигравшего − рейтинг победителя = ${loserRating.toFixed(2)} − ${winnerRating.toFixed(2)} = ${precise(ratingDiff)}`,
            `10^(ratingDiff / 400) = 10^(${precise(exponent)}) = ${precise(tenPow)}`,
            `expected = maxPoints / (1 + 10^(ratingDiff / 400)) = ${maxPoints} / (1 + ${precise(tenPow)}) = ${precise(expected)}`,
            `base = maxPoints − expected = ${maxPoints} − ${precise(expected)} = ${precise(base)}`,
            `diffFactor = 1 + ratingDiff / 400 = ${precise(diffFactor)}`,
            `победитель: round(base × K1 × K2 × diffFactor) = round(${precise(base)} × ${coeffs.winner.k1} × ${coeffs.winner.k2} × ${precise(diffFactor)}) = round(${precise(winnerRaw)}) = ${signed(rounded.winnerDelta)}`,
            `проигравший: round(−base × K2 × diffFactor) = round(${precise(-base)} × ${coeffs.loser.k2} × ${precise(diffFactor)}) = round(${precise(loserRaw)}) = ${signed(rounded.loserDelta)}`,
        ],
    }
}

function describeGap(
    ratingDiff: number,
    equalWinnerDelta: number,
    actualWinnerDelta: number,
): string {
    if (ratingDiff === 0) {
        return "Рейтинги сторон равны, diffFactor = 1."
    }

    const favorite =
        ratingDiff > 0
            ? "проигравший был выше, поэтому победа даёт больше, чем при равных рейтингах"
            : "победитель был фаворитом, поэтому победа даёт меньше, чем при равных рейтингах"

    return `При равных рейтингах и тех же K победитель получил бы ${signed(equalWinnerDelta)}. Разрыв ${precise(ratingDiff)}: ${favorite}. Фактически ${signed(actualWinnerDelta)}.`
}

function compareStored(
    participants: Participant[],
    expectedByUser: Map<string, number>,
): string[] {
    const mismatches: string[] = []

    for (const participant of participants) {
        const expected = expectedByUser.get(participant.discordUserId)

        if (participant.storedDelta === null || expected === undefined) {
            if (participant.storedDelta === null) {
                mismatches.push(
                    `${participant.discordUserId}: в базе нет rating_match_player_changes`,
                )
            }

            continue
        }

        if (participant.storedDelta !== expected) {
            mismatches.push(
                `${participant.discordUserId}: формула ${signed(expected)}, в базе ${signed(participant.storedDelta)}`,
            )
        }
    }

    return mismatches
}

function neutralCoeffs(): RatingCoeffs {
    return {
        winner: { k1: 1, k2: 1 },
        loser: { k1: 1, k2: 1 },
    }
}

try {
    main()
} catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(message)
    process.exit(1)
}
