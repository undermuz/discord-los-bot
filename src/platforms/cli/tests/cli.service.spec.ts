import { PassThrough } from "node:stream"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CliService } from "../cli.service.js"

describe("CliService", () => {
    let service: CliService
    let input: PassThrough
    let output: PassThrough

    beforeEach(() => {
        input = new PassThrough()
        output = new PassThrough()
        service = new CliService(
            input as unknown as NodeJS.ReadStream,
            output as unknown as NodeJS.WriteStream,
        )
    })

    it("dispatches nested commands and passes parsed options", async () => {
        const handler = vi.fn().mockResolvedValue(undefined)
        service.registerCommand("guild player show", {
            description: "Show player",
            options: [
                { flags: "--guild <id>", description: "Guild", required: true },
                {
                    flags: "--player <id>",
                    description: "Player",
                    required: true,
                },
            ],
            handler,
        })

        const exitCode = await service.run([
            "guild",
            "player",
            "show",
            "--guild",
            "g1",
            "--player",
            "u1",
        ])

        expect(exitCode).toBe(0)
        expect(handler).toHaveBeenCalledWith(
            expect.objectContaining({ guild: "g1", player: "u1" }),
            expect.anything(),
        )
    })

    it("returns a non-zero code for unknown commands", async () => {
        service.registerCommand("guild list", {
            description: "List",
            handler: vi.fn().mockResolvedValue(undefined),
        })

        const exitCode = await service.run(["guild", "nope"])
        expect(exitCode).not.toBe(0)
    })

    it("returns 1 when the handler throws", async () => {
        service.registerCommand("guild list", {
            description: "List",
            handler: () => {
                throw new Error("boom")
            },
        })

        const exitCode = await service.run(["guild", "list"])
        expect(exitCode).toBe(1)
    })

    it("asks for confirmation and skips the handler on refusal", async () => {
        const handler = vi.fn().mockResolvedValue(undefined)
        service.registerCommand("guild player freeze", {
            description: "Freeze",
            confirm: true,
            handler,
        })

        input.write("n\n")
        const exitCode = await service.run(["guild", "player", "freeze"])

        expect(exitCode).toBe(0)
        expect(handler).not.toHaveBeenCalled()
    })

    it("runs the handler when confirmation is accepted", async () => {
        const handler = vi.fn().mockResolvedValue(undefined)
        service.registerCommand("guild player freeze", {
            description: "Freeze",
            confirm: true,
            handler,
        })

        input.write("y\n")
        const exitCode = await service.run(["guild", "player", "freeze"])

        expect(exitCode).toBe(0)
        expect(handler).toHaveBeenCalledOnce()
    })

    it("--yes skips the confirmation prompt", async () => {
        const handler = vi.fn().mockResolvedValue(undefined)
        service.registerCommand("guild player freeze", {
            description: "Freeze",
            confirm: true,
            handler,
        })

        const exitCode = await service.run([
            "--yes",
            "guild",
            "player",
            "freeze",
        ])

        expect(exitCode).toBe(0)
        expect(handler).toHaveBeenCalledOnce()
    })
})
