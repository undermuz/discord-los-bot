import { DynamicModule, Module } from "@nestjs/common"
import { DISCORD_AUTO_LOGIN, DiscordService } from "./discord.service.js"

export interface DiscordModuleOptions {
    autoLogin?: boolean
}

@Module({})
export class DiscordModule {
    static forRoot(options: DiscordModuleOptions = {}): DynamicModule {
        return {
            module: DiscordModule,
            global: true,
            providers: [
                {
                    provide: DISCORD_AUTO_LOGIN,
                    useValue: options.autoLogin ?? true,
                },
                DiscordService,
            ],
            exports: [DiscordService],
        }
    }
}
