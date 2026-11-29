import { Column, Entity, PrimaryColumn } from "typeorm"

@Entity("leaderboard_guild_config")
export class LeaderboardGuildConfig {
    @PrimaryColumn()
    guildId: string

    @Column({ type: "simple-json", default: "[]" })
    favoriteFormats: string[]

    @Column({ default: "✅" })
    verifyEmoji: string

    @Column({ default: "❌" })
    rejectEmoji: string

    @Column({ default: "✍️" })
    forceVerifyEmoji: string

    @Column({ type: "varchar", nullable: true })
    calibrationRoleId: string | null

    @Column({ type: "varchar", nullable: true })
    freezeRoleId: string | null

    @Column({ default: 4 })
    calibrationMatchThreshold: number

    @Column({ default: 90 })
    inactivityDays: number

    @Column({ type: "real", default: 1000 })
    initialRating: number
}
