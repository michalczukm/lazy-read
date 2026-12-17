export type FetchSource = (
  source: string, types: string[], maxBytes: number, signal?: AbortSignal,
) => Promise<{ url: string, headers: Headers, bytes: Uint8Array<ArrayBuffer>, type: string }>;

export async function readResponse(url: URL, response: Response, types: string[], maxBytes: number) {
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
  return null;
}
