import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import Ajv from "ajv"
import { parse } from "yaml"

// Validates a Taskfile against the official go-task JSON schema
// (https://taskfile.dev/schema.json, vendored in taskfile-schema.json).
// Usage: node scripts/validate-taskfile.mjs [path/to/Taskfile.yml]

const taskfilePath = process.argv[2] ?? "Taskfile.yml"
const schemaPath =
    process.argv[3] ??
    join(dirname(fileURLToPath(import.meta.url)), "taskfile-schema.json")

const taskfile = parse(readFileSync(taskfilePath, "utf8"))
const schema = JSON.parse(readFileSync(schemaPath, "utf8"))

const ajv = new Ajv({ allErrors: true, strict: false })
const validate = ajv.compile(schema)

if (!validate(taskfile)) {
    for (const error of validate.errors ?? []) {
        console.error(
            `${taskfilePath}: ${error.instancePath || "/"} ${error.message}`,
        )
    }
    process.exit(1)
}

console.log(`${taskfilePath}: schema OK`)
