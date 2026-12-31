export type FetchSource = (
  source: string, types: string[], maxBytes: number, signal?: AbortSignal,
) => Promise<{ url: string, headers: Headers, bytes: Uint8Array<ArrayBuffer>, type: string }>;

export async function readResponse(url: URL, response: Response, types: string[], maxBytes: number, status = 200) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.status === status && type && types.includes(type) && response.body &&
      Number(response.headers.get("content-length")) <= maxBytes) {
    const bytes = new Uint8Array(maxBytes);
    let length = 0;
    // Safari before 27 lacks async iteration on response streams.
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (length + value.byteLength > maxBytes) {
          await reader.cancel();
          throw new Error("Page too large");
        }
        bytes.set(value, length);
        length += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
    return { url: url.href, headers: response.headers, bytes: bytes.subarray(0, length), type };
  }
  void response.body?.cancel();
  return null;
}
