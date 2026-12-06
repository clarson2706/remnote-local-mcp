# Local MCP Bridge (RemNote plugin)

Lets an MCP server running on the same computer search, read, create and update RemNote notes.

- Connects only to `ws://127.0.0.1` / `ws://localhost`.
- Authenticates with a shared token (plugin setting `Token` = server env `REMNOTE_MCP_TOKEN`).
- Fixed actions: search, read, create, update, append to journal. No delete. Manifest scope is ReadCreateModify.

Build: `npm ci && npx cross-env NODE_ENV=production webpack && cd dist && npx bestzip ../PluginZip.zip ./*`
