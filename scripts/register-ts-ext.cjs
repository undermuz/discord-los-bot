// ts-node's CommonJS loader does not resolve the project's ".js" imports
// back to TypeScript sources. This hook does that so the script can call
// the real rating formula instead of a copy.
const fs = require("node:fs")
const path = require("node:path")
const Module = require("node:module")
const tsNode = require("ts-node")

tsNode.register({
    transpileOnly: true,
    compilerOptions: {
        module: "commonjs",
        moduleResolution: "node",
        resolvePackageJsonExports: false,
    },
})

const resolveFilename = Module._resolveFilename

Module._resolveFilename = function (request, parent, isMain, options) {
    if (
        typeof request === "string" &&
        request.endsWith(".js") &&
        parent?.filename
    ) {
        const tsRequest = `${request.slice(0, -3)}.ts`
        const candidate = path.resolve(path.dirname(parent.filename), tsRequest)

        if (fs.existsSync(candidate)) {
            return resolveFilename.call(this, tsRequest, parent, isMain, options)
        }
    }

    return resolveFilename.call(this, request, parent, isMain, options)
}
