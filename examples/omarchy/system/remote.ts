/**
 * Where this session can be attached from: the addresses the compositor serves
 * its remote view on. The compositor is the director's parent, and it was told
 * where to listen with --remote [ADDRESS:]PORT, so its command line and the
 * machine's interfaces say what the addresses are.
 */

import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import type { RemoteIdentity } from "proscenium";
import icon192 from "../assets/remote-icon-192.png?url";
import icon512 from "../assets/remote-icon-512.png?url";

/**
 * What the remote view calls itself in a browser's tab and as an installed app:
 * Omarchy Remote, under the mark as scripts/fetch-omarchy draws it, or under
 * Proscenium's icon without the assets.
 */
export const remoteIdentity: RemoteIdentity = {
  name: "Omarchy Remote",
  shortName: "Omarchy",
  ...(existsSync(icon192) && existsSync(icon512) ? { icon: [icon192, icon512] } : {}),
};

export interface RemoteAddress {
  url: string;
  /** What reaches it: "This machine", "Wi-Fi", "Ethernet", "Tailscale", or the interface's name. */
  via: string;
}

export interface RemoteAccess {
  port: number;
  addresses: RemoteAddress[];
  /** Whether viewers must give a token (--remote-token), which the addresses leave out. */
  token: boolean;
}

/** Interfaces that lead nowhere a viewer could be: container bridges and their kin. */
const internal = /^(br-|docker|veth|virbr|lxc|cni|flannel|podman)/;

function describe(name: string): string {
  if (name.startsWith("wl")) return "Wi-Fi";
  if (name.startsWith("en") || name.startsWith("eth")) return "Ethernet";
  if (name.startsWith("tailscale")) return "Tailscale";
  return name;
}

/** The compositor's remote access, or null if it was started without --remote (or is not this process's parent). */
export function remoteAccess(): RemoteAccess | null {
  let args: string[];
  try {
    args = readFileSync(`/proc/${process.ppid}/cmdline`, "utf8").split("\0");
  } catch {
    return null;
  }
  const value = (option: string) => {
    const at = args.indexOf(option);
    return at >= 0 ? args[at + 1] : args.find((arg) => arg.startsWith(`${option}=`))?.slice(option.length + 1);
  };
  const listen = value("--remote");
  if (!listen) return null;
  // PORT, or ADDRESS:PORT with an IPv6 address in brackets, as the compositor reads it.
  const colon = listen.lastIndexOf(":");
  const port = Number(colon >= 0 ? listen.slice(colon + 1) : listen);
  const host = colon >= 0 ? listen.slice(0, colon).replace(/^\[|\]$/g, "") : "";
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;

  const everywhere = host === "" || host === "0.0.0.0" || host === "::";
  const loopback = host === "localhost" || host === "::1" || host.startsWith("127.");
  const addresses: RemoteAddress[] = [];
  if (everywhere) {
    for (const [name, list] of Object.entries(networkInterfaces())) {
      if (internal.test(name)) continue;
      for (const address of list ?? []) {
        // Other machines are served over https, as the compositor names these addresses in its log.
        if (address.family === "IPv4" && !address.internal) {
          addresses.push({ url: `https://${address.address}:${port}/`, via: describe(name) });
        }
      }
    }
  } else if (!loopback) {
    addresses.push({ url: `https://${host.includes(":") ? `[${host}]` : host}:${port}/`, via: "Network" });
  }
  if (everywhere || loopback) addresses.push({ url: `http://localhost:${port}/`, via: "This machine" });
  return { port, addresses, token: Boolean(value("--remote-token") ?? process.env.PROSCENIUM_REMOTE_TOKEN) };
}
