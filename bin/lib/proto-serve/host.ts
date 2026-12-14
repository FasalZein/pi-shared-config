// The Host rule of the static server (server.ts): a request is answered only when its Host header names this
// server as 127.0.0.1, localhost, this Mac's tailnet DNS name or one of its tailnet IPv4 addresses, with no port or
// with the server's own port. Everything else is 403: a page on another name that DNS-rebinds to 127.0.0.1 or to
// the Mac's tailnet address carries its own name in Host and is refused. The tailnet names come from
// "tailscale status --json", read once when the page is shared (cli.ts writes them to <name>.hosts).

/** Pure: may a request with this Host header be answered by the server on this port? */
export function hostAllowed(host: string | undefined, port: number, tailnet: readonly string[]): boolean {
	if (!host) return false;
	const m = /^([A-Za-z0-9.-]+)(?::([0-9]{1,5}))?$/.exec(host);
	if (!m) return false;
	if (m[2] !== undefined && m[2] !== String(port)) return false;
	const norm = (n: string) => n.toLowerCase().replace(/\.$/, "");
	const allowed = new Set(["127.0.0.1", "localhost", ...tailnet.map(norm)].filter((n) => n !== ""));
	return allowed.has(norm(m[1]));
}
