import { createHash, timingSafeEqual } from "node:crypto";
import { randomUUID } from "node:crypto";
import { WebSocketServer } from "ws";
export const PROTOCOL_VERSION = 1;
const HELLO_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PAYLOAD_BYTES = 5 * 1024 * 1024;
function sha256(value) {
    return createHash("sha256").update(value).digest();
}
/**
 * WebSocket server bound to 127.0.0.1 only. The RemNote plugin connects to it and must
 * authenticate with a shared token in its first message, otherwise it is disconnected.
 * This stops arbitrary web pages from impersonating the plugin.
 */
export class Bridge {
    port;
    log;
    wss = null;
    socket = null;
    pluginVersion;
    listenError;
    pending = new Map();
    tokenHash;
    constructor(port, token, log) {
        this.port = port;
        this.log = log;
        this.tokenHash = sha256(token);
    }
    start() {
        const wss = new WebSocketServer({ host: "127.0.0.1", port: this.port, maxPayload: MAX_PAYLOAD_BYTES });
        this.wss = wss;
        wss.on("listening", () => this.log(`WebSocket listening on 127.0.0.1:${this.port}`));
        wss.on("error", (error) => {
            this.listenError =
                error.code === "EADDRINUSE"
                    ? `Port ${this.port} is already in use. Another RemNote MCP server instance is probably running; close it or set REMNOTE_MCP_PORT to a different port (and the same port in the plugin settings).`
                    : `WebSocket server error: ${error.message}`;
            this.log(this.listenError);
        });
        wss.on("connection", (ws) => this.onConnection(ws));
    }
    stop() {
        this.failAll(new Error("Server shutting down"));
        this.socket?.close(1001, "Server shutting down");
        this.wss?.close();
    }
    status() {
        return {
            listening: this.wss !== null && this.listenError === undefined,
            ...(this.listenError ? { listenError: this.listenError } : {}),
            connected: this.socket !== null,
            ...(this.pluginVersion ? { pluginVersion: this.pluginVersion } : {}),
            port: this.port
        };
    }
    async request(action, payload, signal) {
        if (this.listenError)
            throw new Error(this.listenError);
        const ws = this.socket;
        if (!ws || ws.readyState !== ws.OPEN) {
            throw new Error("The RemNote plugin is not connected. Open RemNote, make sure the 'Local MCP Bridge' plugin is enabled, and that its Token setting matches REMNOTE_MCP_TOKEN. Then retry.");
        }
        const id = randomUUID();
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`RemNote did not answer '${action}' within ${REQUEST_TIMEOUT_MS / 1000}s. Is RemNote open and responsive?`));
            }, REQUEST_TIMEOUT_MS);
            this.pending.set(id, { resolve, reject, timer });
            signal?.addEventListener("abort", () => {
                const entry = this.pending.get(id);
                if (!entry)
                    return;
                clearTimeout(entry.timer);
                this.pending.delete(id);
                reject(new Error("Request cancelled"));
            }, { once: true });
            ws.send(JSON.stringify({ id, action, payload }));
        });
    }
    onConnection(ws) {
        let authed = false;
        const helloTimer = setTimeout(() => {
            if (!authed)
                ws.close(1008, "hello timeout");
        }, HELLO_TIMEOUT_MS);
        ws.on("message", (raw) => {
            let message;
            try {
                message = JSON.parse(raw.toString());
            }
            catch {
                ws.close(1008, "invalid json");
                return;
            }
            if (!authed) {
                const token = typeof message.token === "string" ? message.token : "";
                const ok = message.type === "hello" &&
                    message.protocol === PROTOCOL_VERSION &&
                    timingSafeEqual(sha256(token), this.tokenHash);
                if (!ok) {
                    this.log("Rejected a connection (bad hello, token or protocol version)");
                    ws.close(1008, "unauthorized or incompatible");
                    return;
                }
                authed = true;
                clearTimeout(helloTimer);
                if (this.socket && this.socket !== ws)
                    this.socket.close(1000, "replaced by a newer connection");
                this.socket = ws;
                this.pluginVersion = typeof message.pluginVersion === "string" ? message.pluginVersion : undefined;
                this.log(`Plugin connected (version ${this.pluginVersion ?? "unknown"})`);
                ws.send(JSON.stringify({ type: "ready" }));
                return;
            }
            if (typeof message.id === "string") {
                const entry = this.pending.get(message.id);
                if (!entry)
                    return;
                clearTimeout(entry.timer);
                this.pending.delete(message.id);
                if (typeof message.error === "string")
                    entry.reject(new Error(message.error));
                else
                    entry.resolve(message.result);
            }
        });
        ws.on("close", () => {
            clearTimeout(helloTimer);
            if (this.socket === ws) {
                this.socket = null;
                this.pluginVersion = undefined;
                this.failAll(new Error("The RemNote plugin disconnected mid-request. Retry once it reconnects."));
                this.log("Plugin disconnected");
            }
        });
        ws.on("error", (error) => this.log(`Socket error: ${error.message}`));
    }
    failAll(error) {
        for (const [id, entry] of this.pending) {
            clearTimeout(entry.timer);
            entry.reject(error);
            this.pending.delete(id);
        }
    }
}
//# sourceMappingURL=bridge.js.map