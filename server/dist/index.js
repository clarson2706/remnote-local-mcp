#!/usr/bin/env node
/**
 * Minimal local MCP server for RemNote (stdio).
 * Talks to the "Local MCP Bridge" RemNote plugin over an authenticated WebSocket on 127.0.0.1.
 * There is intentionally no delete tool.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { Bridge } from "./bridge.js";
const token = process.env.REMNOTE_MCP_TOKEN ?? "";
if (token.length < 16) {
    console.error("REMNOTE_MCP_TOKEN is required and must be at least 16 characters. Set the same value in the RemNote plugin settings.");
    process.exit(1);
}
const port = Number(process.env.REMNOTE_MCP_PORT ?? 3002);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error("REMNOTE_MCP_PORT must be an integer between 1024 and 65535");
    process.exit(1);
}
const CHARACTER_LIMIT = 25_000;
const bridge = new Bridge(port, token, (message) => console.error(`[remnote-mcp] ${message}`));
bridge.start();
for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
        bridge.stop();
        process.exit(0);
    });
}
process.stdin.on("end", () => {
    bridge.stop();
    process.exit(0);
});
function asText(data) {
    let text = JSON.stringify(data, null, 2);
    if (text.length > CHARACTER_LIMIT) {
        text = `${text.slice(0, CHARACTER_LIMIT)}\n... [truncated at ${CHARACTER_LIMIT} characters; narrow the request, e.g. lower depth or limit]`;
    }
    return { content: [{ type: "text", text }] };
}
const idSchema = z.string().min(1).max(100).describe("RemNote Rem ID, as returned by remnote_search or remnote_read_note");
const tagList = z.array(z.string().min(1).max(100)).max(20);
function createServer() {
    const server = new McpServer({ name: "remnote-local-mcp-server", version: "0.1.0" });
    server.registerTool("remnote_status", {
        title: "RemNote connection status",
        description: "Check whether the RemNote plugin is connected to this server. Call this first if any other remnote_ tool fails.",
        inputSchema: z.strictObject({}),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    }, async () => asText(bridge.status()));
    server.registerTool("remnote_search", {
        title: "Search RemNote",
        description: `Full-text search across the user's RemNote knowledge base. Returns matching Rems with their IDs and text.
Use remnote_read_note with an ID to see a Rem's children.
Example: "find my notes about the Q3 budget" -> query="Q3 budget"`,
        inputSchema: z.strictObject({
            query: z.string().min(1).max(500).describe("Text to search for"),
            limit: z.number().int().min(1).max(50).default(10).describe("Maximum number of results")
        }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    }, async ({ query, limit }, ctx) => asText(await bridge.request("search", { query, limit }, ctx.mcpReq.signal)));
    server.registerTool("remnote_read_note", {
        title: "Read a RemNote note",
        description: `Read one Rem (note) and its descendants as a tree of {id, text, children}.
depth=0 returns only the Rem itself, depth=1 adds direct children, and so on. Use a small depth first on large notes.`,
        inputSchema: z.strictObject({
            id: idSchema,
            depth: z.number().int().min(0).max(5).default(1).describe("How many levels of children to include"),
            max_nodes: z.number().int().min(1).max(500).default(200).describe("Upper bound on total Rems returned")
        }),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    }, async ({ id, depth, max_nodes }, ctx) => asText(await bridge.request("read_note", { id, depth, max_nodes }, ctx.mcpReq.signal)));
    server.registerTool("remnote_create_note", {
        title: "Create a RemNote note",
        description: `Create a new Rem. Each non-empty line of 'content' becomes a child Rem under it (Markdown inline formatting is parsed).
Without parent_id the note is created at the top level of the knowledge base. Tags are matched by name; missing tags are created.
Example: "save these meeting notes" -> title="Meeting 2026-12-06", content="Decided X\\nAction: Y"`,
        inputSchema: z.strictObject({
            title: z.string().min(1).max(2000).describe("Text of the new Rem"),
            content: z.string().max(50_000).optional().describe("Optional child lines, one Rem per line"),
            parent_id: idSchema.optional(),
            tags: tagList.optional().describe("Tag names to apply")
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    }, async (args, ctx) => asText(await bridge.request("create_note", args, ctx.mcpReq.signal)));
    server.registerTool("remnote_update_note", {
        title: "Update a RemNote note",
        description: `Update an existing Rem: rename it (title replaces its text), append child lines, add tags, or remove tags.
Existing children are never removed or reordered. Use remnote_search to find the ID.`,
        inputSchema: z.strictObject({
            id: idSchema,
            title: z.string().min(1).max(2000).optional().describe("New text for the Rem (replaces the old text)"),
            append_content: z.string().max(50_000).optional().describe("Lines to add as new children at the end, one Rem per line"),
            add_tags: tagList.optional(),
            remove_tags: tagList.optional()
        }),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false }
    }, async (args, ctx) => asText(await bridge.request("update_note", args, ctx.mcpReq.signal)));
    server.registerTool("remnote_append_journal", {
        title: "Append to today's journal",
        description: "Add a new entry at the end of today's daily document. Example: \"log that I finished the report\" -> text=\"Finished the report\"",
        inputSchema: z.strictObject({
            text: z.string().min(1).max(5000).describe("Journal entry text")
        }),
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    }, async ({ text }, ctx) => asText(await bridge.request("append_journal", { text }, ctx.mcpReq.signal)));
    return server;
}
serveStdio(createServer);
console.error("remnote-local-mcp-server running on stdio");
//# sourceMappingURL=index.js.map