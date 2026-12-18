# Base Screen MCP server

Use the optional `@base-screen/mcp-server` when an agent needs document-level Base Screen tools in a consumer project. The server is separate from the browser runtime and uses the same public APIs as the host integration.

Install it in the consuming project:

```bash
npm install --save-dev @base-screen/mcp-server
```

For a Codex consumer project, install the package and configure the server in `.codex/config.toml`:

```toml
[mcp_servers.base-screen]
command = "npx"
args = ["--no-install", "@base-screen/mcp-server", "--screen", ".base-screen/screen.json"]
```

Codex project MCP settings are loaded for trusted projects. Start a new Codex session after configuring the server and confirm that its tools are available. Other MCP clients may use the equivalent JSON shown in the server README.

The MCP server reads the configured document snapshot and offers validation, candidate command application, diffs, layout and accessibility audits, intent compilation, dataset profiling, and Blueprint simulation. It does not query business datasets, call project APIs, or persist candidates. Supply material catalogs, dataset samples, references, and granted capabilities from the host. Pass a returned candidate as the next apply_screen_commands document when continuing an edit, then save the final candidate through the host's normal persistence flow.

Use the MCP server for agent-driven document analysis and candidate generation. Keep framework setup, runtime mounting, UI lifecycle, and host-port implementation in the host integration workflow. Do not infer that a server is available from a configuration file alone; check the tools exposed in the current Codex session.
