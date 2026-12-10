import { isIP } from "node:net";

export class PayloadTooLargeError extends Error {}

export async function readBoundedJson(request: Request, maximum: number): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > maximum) throw new PayloadTooLargeError();
  if (!request.body) throw new SyntaxError("Empty JSON body");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximum) {
        void reader.cancel().catch(() => {});
        throw new PayloadTooLargeError();
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch (error) {
    if (error instanceof TypeError) throw new SyntaxError("Invalid UTF-8");
    throw error;
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(text) as unknown;
}

export function trustedClientIp(request: Request, behindProxy: boolean): string | undefined {
  if (!behindProxy) return;
  const address = request.headers.get("x-real-ip")?.trim();
  return address && isIP(address) !== 0 ? address.toLowerCase() : undefined;
}
