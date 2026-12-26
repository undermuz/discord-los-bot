import { MigrationInterface, QueryRunner, TableColumn } from "typeorm"

export class AddForceVerifyEmoji1738292200000 implements MigrationInterface {
    name = "AddForceVerifyEmoji1738292200000"

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn(
            "leaderboard_guild_config",
            new TableColumn({
                name: "forceVerifyEmoji",
                type: "varchar",
                default: "'✍️'",
            }),
        )
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn(
            "leaderboard_guild_config",
            "forceVerifyEmoji",
        )
    }
}
