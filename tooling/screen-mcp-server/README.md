# @base-screen/mcp-server

An optional stdio MCP server for working with a local Screen Document. It exposes Base Screen's public document, core, and host-kit APIs to an agent without connecting to a running application or saving changes to the host project.

## Install

```bash
npm install --save-dev @base-screen/mcp-server
```

The package also installs `base-screen`, the MCP SDK, and Zod. Node.js 22.20 or newer is required.

## Configure an MCP client

Point the server at a Screen Document JSON file in the consuming project. For MCP clients that use a project `.mcp.json`, this configuration starts the server from the consumer project root:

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

### Codex project configuration

Codex configures MCP servers in TOML. For a trusted consuming project, create or update `.codex/config.toml` with:

```toml
[mcp_servers.base-screen]
command = "npx"
args = ["--no-install", "@base-screen/mcp-server", "--screen", ".base-screen/screen.json"]
```

Install `@base-screen/mcp-server` in that project first. Codex resolves the screen path from the server process working directory, which should be the consuming project root. For other MCP clients, use the JSON example above in the configuration format they support.

After trusting the project, start a new Codex session and inspect its MCP tool list. It should include `get_screen`, `validate_screen`, and the other Screen MCP tools. If the server does not start, check that Node.js is available to Codex and that the configured document exists and parses. The project-local Skills that explain host integration and screen authoring are installed separately; installing this MCP package does not install Skills.

## Available capabilities

The server provides 18 tools and three JSON resources. Screen tools cover document reading, validation, command-based candidate generation, diffs, layout and accessibility audits, resolution fitting, intent compilation, dataset profiling, candidate enumeration, Blueprint simulation, layout solving, and canonical import/export. `audit_material_spec` runs Base Screen's shared online material spec compiler and L2 template audit for an L2/L3 candidate.

The server never queries host datasets, online material catalogs, or project APIs. Dataset samples, material catalogs, references, granted Blueprint capabilities, allowed L3 libraries, and host-proposed custom-element names must be supplied by the caller. `apply_screen_commands` is stateless: omit `document` to start from the file loaded at startup, or pass a candidate returned by an earlier call to continue editing it. The provider never changes its loaded snapshot, and the host remains responsible for persisting the final candidate. `export_screen` returns canonical JSON. `audit_material_spec` checks the shared spec contract and L2 template only, and can compile a manifest preview with a caller-supplied tagName. The host must still perform its catalog and source checks, L3 sandbox trial, draft persistence, review, and publication.

For live application access, authentication, or project persistence, connect the MCP server to the host's own authorized project and data adapters. This package provides the document-level operations.

## Local development

From the Base Screen repository, run:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @base-screen/mcp-server test
```

The smoke test starts a real stdio MCP client and checks all 18 tool names, all three resource contents, document operations, intent compilation, data profiling, resolution fitting, performance estimates, canonical import/export, Blueprint simulation, and material spec auditing. It applies commands in two consecutive calls, passing the first candidate into the second, and verifies that the original loaded snapshot remains unchanged.
