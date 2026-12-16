export async function readBody(request: Request) {
  if (!request.body) return "";
  const bytes = new Uint8Array(16 * 1024);
  let length = 0;
  for await (const chunk of request.body) {
    if (length + chunk.length > bytes.length) {
      return Response.json({ error: "Request too large." }, { status: 413 });
    }
    bytes.set(chunk, length);
    length += chunk.length;
  }
  return new TextDecoder().decode(bytes.subarray(0, length));
}
