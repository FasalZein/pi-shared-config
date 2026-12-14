// The static server of bin/proto-serve: node server.ts <root> <port> <ready-file> [<hosts-file>]. Listens on 127.0.0.1 only
// (never all interfaces); port 0 takes a free port. Writes the port to <ready-file> once it listens; a taken
// port or another listen error goes to stderr and exits 3. Every request passes resolveRequest (folder.ts): only
// web file types are sent; a folder answers with its index.html or 404 (no listing). Before that, the Host rule
// (host.ts): 403 unless Host names 127.0.0.1, localhost or a tailnet name of this Mac listed in <hosts-file>
// (written by cli.ts at share time, read at each request; missing: loopback names only).
import { createReadStream, readFileSync, statSync, writeFileSync, renameSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { extname } from "node:path";
import { resolveRequest, WEB_TYPES } from "./folder.ts";
import { hostAllowed } from "./host.ts";

const [root, portArg, ready, hostsFile] = process.argv.slice(2);
const tailnetNames = (): string[] => {
	if (!hostsFile) return [];
	try {
		return readFileSync(hostsFile, "utf8").split("\n").map((l) => l.trim()).filter(Boolean);
	} catch {
		return [];
	}
};
if (!root || portArg === undefined || !ready) {
	process.stderr.write("usage: server.ts <real root> <port> <ready-file> [<hosts-file>]\n");
	process.exit(2);
}

const server = createServer((req, res) => {
	const head = { "cache-control": "no-store", "x-content-type-options": "nosniff" };
	const notFound = () => { res.writeHead(404, { ...head, "content-type": "text/plain" }); res.end("not found\n"); };
	try {
		const port = (server.address() as AddressInfo).port;
		if (!hostAllowed(req.headers.host, port, tailnetNames())) { res.writeHead(403, { ...head, "content-type": "text/plain" }); res.end("forbidden host\n"); return; }
		if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, head); res.end(); return; }
		const url = req.url ?? "/";
		let real = resolveRequest(root, url);
		if (!real) return notFound();
		let st = statSync(real);
		if (st.isDirectory()) {
			const segs = url.split("?")[0].split("#")[0].split("/").filter((s) => s !== "");
			const path = "/" + segs.map((s) => s + "/").join("");
			// The redirect names a path of this host only ("//x" would leave it).
			if (!url.split("?")[0].endsWith("/") || url.startsWith("//")) { res.writeHead(301, { ...head, location: path }); res.end(); return; }
			const index = resolveRequest(root, path + "index.html");
			if (!index) return notFound();
			real = index;
			st = statSync(real);
		}
		if (!st.isFile()) return notFound();
		res.writeHead(200, { ...head, "content-type": WEB_TYPES.get(extname(real).toLowerCase()) ?? "application/octet-stream", "content-length": st.size });
		if (req.method === "HEAD") { res.end(); return; }
		createReadStream(real).on("error", () => res.destroy()).pipe(res);
	} catch {
		// A file gone or unreadable between the check and the read: 404, and the server lives on.
		if (!res.headersSent) notFound();
		else res.destroy();
	}
});

server.on("error", (e: NodeJS.ErrnoException) => {
	process.stderr.write(e.code === "EADDRINUSE" ? `proto-serve: port ${portArg} on 127.0.0.1 is taken\n` : `proto-serve: listen failed: ${e.message}\n`);
	process.exit(3);
});
server.listen(Number(portArg), "127.0.0.1", () => {
	// A TCP listener: address() is an AddressInfo.
	const port = (server.address() as AddressInfo).port;
	writeFileSync(ready + ".tmp", String(port));
	renameSync(ready + ".tmp", ready);
	process.stdout.write(`serving ${root} on http://127.0.0.1:${port}/\n`);
});
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, () => { server.close(); process.exit(0); });
