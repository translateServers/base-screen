# Base Screen MCP server

Use the optional `@base-screen/mcp-server` when an agent needs document-level Base Screen tools in a consumer project. The server is separate from the browser runtime and uses the same public APIs as the host integration.

Install it in the consuming project:

```bash
npm install --save-dev @base-screen/mcp-server
```

Configure the MCP client to start it with the target Screen Document:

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

The MCP server reads a document snapshot and offers validation, command application to a returned candidate, diffs, layout and accessibility audits, intent compilation, dataset profiling, and Blueprint simulation. It does not query business datasets, call project APIs, or persist candidates. Supply material catalogs, dataset samples, references, and granted capabilities from the host. Save a candidate through the host's normal persistence flow.

Use the MCP server for agent-driven document analysis and candidate generation. Keep framework setup, runtime mounting, UI lifecycle, and host-port implementation in the host integration workflow. For direct MCP clients that do not use `.mcp.json`, translate the same command and arguments to the client's configuration format.
