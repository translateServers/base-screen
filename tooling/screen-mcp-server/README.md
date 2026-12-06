# @base-screen/mcp-server

An optional stdio MCP server for working with a local Screen Document. It exposes Base Screen's public document, core, and host-kit APIs to an agent without connecting to a running application or saving changes to the host project.

## Install

```bash
npm install --save-dev @base-screen/mcp-server
```

The package also installs `base-screen`, the MCP SDK, and Zod. Node.js 22.20 or newer is required.

## Configure an MCP client

Point the server at a Screen Document JSON file in the consuming project. For MCP clients that read a project `.mcp.json`, use:

```json
{
  "mcpServers": {
    "base-screen": {
      "command": "npx",
      "args": [
        "--no-install",
        "@base-screen/mcp-server",
        "--screen",
        ".base-screen/screen.json"
      ]
    }
  }
}
```

The `--screen` path is resolved from the client's working directory. When omitted, the server reads `.base-screen/screen.json` from that directory. The file must contain a Screen Document, not a project envelope.

## Available capabilities

The server provides 17 tools and three JSON resources. Tools cover document reading, validation, command-based candidate generation, diffs, layout and accessibility audits, resolution fitting, intent compilation, dataset profiling, candidate enumeration, blueprint simulation, layout solving, and canonical import/export.

The server never queries host datasets or project APIs. Dataset samples, material catalogs, references, and granted Blueprint capabilities must be supplied by the caller. `apply_screen_commands` returns a candidate document, and `export_screen` returns canonical JSON. The host application decides whether and how to persist that result.

For live application access, authentication, or project persistence, connect the MCP server to the host's own authorized project and data adapters. This package provides the document-level operations.

## Local development

From the Base Screen repository, run:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @base-screen/mcp-server test
```

The smoke test starts a real stdio MCP client and checks the resource and tool surface, document operations, intent compilation, data profiling, and Blueprint simulation.
