import { Command, CommanderError } from "commander"
import { Injectable } from "@nestjs/common"
import { createInterface } from "node:readline"

export interface CliOptionDefinition {
    flags: string
    description: string
    required?: boolean
}

export interface CliContext {
    print: (...args: unknown[]) => void
    printError: (...args: unknown[]) => void
    confirm: (message: string) => Promise<boolean>
    yes: boolean
}

export type CliCommandHandler = (
    args: Record<string, unknown>,
    context: CliContext,
) => void | Promise<void>

export interface CliCommandDefinition {
    description: string
    options?: CliOptionDefinition[]
    handler: CliCommandHandler
    /** Require interactive confirmation unless the global --yes flag is set. */
    confirm?: boolean
}

interface RegisteredCommand {
    path: string[]
    definition: CliCommandDefinition
}

@Injectable()
export class CliService {
    private readonly commands: RegisteredCommand[] = []
    private readonly input: NodeJS.ReadStream
    private readonly output: NodeJS.WriteStream

    constructor(
        input: NodeJS.ReadStream = process.stdin,
        output: NodeJS.WriteStream = process.stdout,
    ) {
        this.input = input
        this.output = output
    }

    registerCommand(path: string, definition: CliCommandDefinition): void {
        const segments = path
            .split(" ")
            .map((segment) => segment.trim())
            .filter((segment) => segment.length > 0)

        if (segments.length === 0) {
            throw new Error("CLI command path must not be empty")
        }

        this.commands.push({ path: segments, definition })
    }

    async run(argv: string[]): Promise<number> {
        if (argv.length === 0) {
            this.buildProgram().program.outputHelp()
            return 0
        }

        const { program, state } = this.buildProgram()
        const enableExitOverride = (command: Command): void => {
            command.exitOverride()
            for (const child of command.commands) {
                enableExitOverride(child)
            }
        }
        enableExitOverride(program)

        try {
            await program.parseAsync(argv, { from: "user" })
        } catch (error) {
            if (error instanceof CommanderError) {
                return error.exitCode
            }

            throw error
        }

        return state.handlerError ? 1 : 0
    }

    private buildProgram(): {
        program: Command
        state: { handlerError: boolean }
    } {
        const state = { handlerError: false }
        const program = new Command("cli")
        program
            .description("Discord bot administration CLI")
            .option("--yes", "Skip confirmation prompts")

        for (const { path, definition } of this.commands) {
            let parent = program

            for (let index = 0; index < path.length; index += 1) {
                const name = path[index]
                const isLeaf = index === path.length - 1
                let child = parent.commands.find(
                    (candidate) => candidate.name() === name,
                )

                if (!child) {
                    child = parent.command(name)
                }

                if (isLeaf) {
                    child.description(definition.description)

                    for (const option of definition.options ?? []) {
                        if (option.required) {
                            child.requiredOption(
                                option.flags,
                                option.description,
                            )
                        } else {
                            child.option(option.flags, option.description)
                        }
                    }

                    child.action(async (options: Record<string, unknown>) => {
                        const yes = Boolean(program.opts().yes)

                        if (definition.confirm && !yes) {
                            const accepted = await this.askConfirm(
                                definition.description,
                            )

                            if (!accepted) {
                                console.log("Cancelled")
                                return
                            }
                        }

                        try {
                            await definition.handler(options, {
                                print: (...args: unknown[]) =>
                                    console.log(...args),
                                printError: (...args: unknown[]) =>
                                    console.error(...args),
                                confirm: (message: string) =>
                                    this.askConfirm(message),
                                yes,
                            })
                        } catch (error) {
                            state.handlerError = true
                            console.error(
                                error instanceof Error
                                    ? error.message
                                    : String(error),
                            )
                        }
                    })
                }

                parent = child
            }
        }

        return { program, state }
    }

    private async askConfirm(message: string): Promise<boolean> {
        const rl = createInterface({
            input: this.input,
            output: this.output,
        })

        try {
            const answer = await new Promise<string>((resolve) => {
                rl.question(`${message} (y/N) `, resolve)
            })

            return answer.trim().toLowerCase() === "y"
        } finally {
            rl.close()
        }
    }
}
