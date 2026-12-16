import { isIP } from "node:net";
import { publicUrl } from "./url";

function publicAddress(address: string) {
  if (isIP(address) === 4) {
    const [a, b, c] = address.split(".").map(Number);
    return !(
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(address) !== 6 || address.includes("%")) return false;
  const [first, second] = address.split(":");
  const a = parseInt(first, 16);
  const b = parseInt(second || "0", 16);
  return a >= 0x2000 && a < 0x3fff && a !== 0x2002 &&
    !(a === 0x2001 && (b < 0x0200 || b === 0x0db8));
}

type DnsAnswer = { Status: number; Answer?: { type: number; data: string }[] };

async function resolve(host: string, type: string, signal: AbortSignal) {
  const url = new URL("https://cloudflare-dns.com/dns-query");
  url.searchParams.set("name", host);
  url.searchParams.set("type", type);
  const response = await fetch(url, {
    headers: { Accept: "application/dns-json" },
    redirect: "manual",
    signal,
  });
  if (response.status !== 200) throw new Error("DNS unavailable");
  const { Status, Answer } = await response.json<DnsAnswer>();
  if (Status !== 0) throw new Error("DNS lookup failed");
  return (Answer || []).filter(record => record.type === 1 || record.type === 28);
}

export async function fetchRemote(source: string, types: string[], maxBytes: number) {
  const signal = AbortSignal.timeout(10_000);
  let url = publicUrl(source);
  for (let hop = 0; hop <= 3 && url; hop++) {
    const records = (await Promise.all([
      resolve(url.hostname, "A", signal),
      resolve(url.hostname, "AAAA", signal),
    ])).flat();
    if (!records.length || records.some(record => !publicAddress(record.data))) break;

    const response = await fetch(url, {
      headers: { Accept: types.join(", ") },
      redirect: "manual",
      signal,
    });
    const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
    if (response.status === 200 && type && types.includes(type) && response.body &&
        Number(response.headers.get("content-length")) <= maxBytes) {
      const bytes = new Uint8Array(maxBytes);
      let length = 0;
      for await (const chunk of response.body) {
        if (length + chunk.byteLength > maxBytes) throw new Error("Page too large");
        bytes.set(chunk, length);
        length += chunk.byteLength;
      }
      return { url: url.href, headers: response.headers, bytes: bytes.subarray(0, length), type };
    }
    void response.body?.cancel();
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) break;
    url = publicUrl(new URL(location, url).href);
  }
  throw new Error("Page unavailable");
}
