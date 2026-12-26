import { Module } from "@nestjs/common"
import { CliService } from "./cli.service.js"

@Module({
    providers: [
        {
            provide: CliService,
            useFactory: () => new CliService(),
        },
    ],
    exports: [CliService],
})
export class CliModule {}
