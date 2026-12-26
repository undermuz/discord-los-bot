import { Logger } from "@nestjs/common"
import {
    ChatInputCommandInteraction,
    InteractionReplyOptions,
    MessageFlags,
} from "discord.js"

export const DISCORD_USER_ERROR_MESSAGE = "Произошла ошибка"

function formatError(error: unknown): string {
    if (error instanceof Error) {
        return error.message
    }
    if (typeof error === "string") {
        return error
    }
    try {
        return JSON.stringify(error) ?? "Unknown error"
    } catch {
        return "Unknown error"
    }
}

export async function replyWithUserError(
    interaction: ChatInputCommandInteraction,
    options?: {
        error?: unknown
        logger?: Logger
        context?: string
    },
): Promise<void> {
    const { error, logger, context } = options ?? {}

    if (logger && error !== undefined) {
        const prefix = context ? `[${context}] ` : ""
        logger.error(`${prefix}${formatError(error)}`)

        if (error instanceof Error && error.stack) {
            logger.error(error.stack)
        }
    }

    const payload: InteractionReplyOptions = {
        content: DISCORD_USER_ERROR_MESSAGE,
        flags: MessageFlags.Ephemeral,
    }

    try {
        if (interaction.replied || interaction.deferred) {
            await interaction.followUp(payload)
        } else {
            await interaction.reply(payload)
        }
    } catch (replyError) {
        logger?.error(formatError(replyError))
    }
}
