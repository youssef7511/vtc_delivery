import { test } from "node:test";
import assert from "node:assert/strict";
import { PayloadTooLargeError, readBoundedJson, trustedClientIp } from "./request-limits";

function request(chunks: Uint8Array[], headers?: HeadersInit) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request("http://127.0.0.1/test", Object.assign({ method: "POST", body: stream, headers }, { duplex: "half" }));
}

test("decodes a JSON body split inside a UTF-8 character", async () => {
  const payload = new TextEncoder().encode('{"label":"école"}');
  const split = payload.indexOf(0xc3) + 1;
  assert.deepEqual(await readBoundedJson(request([payload.slice(0, split), payload.slice(split)]), payload.length), { label: "école" });
});

test("limits streamed JSON by bytes when Content-Length is absent", async () => {
  const payload = new TextEncoder().encode('{"label":"école"}');
  await assert.rejects(readBoundedJson(request([payload.slice(0, 8), payload.slice(8)]), payload.length - 1), PayloadTooLargeError);
});

test("accepts a proxy address only from an explicitly trusted deployment", () => {
  const singleAddress = request([], { "X-Real-IP": "192.0.2.10" });
  assert.equal(trustedClientIp(singleAddress, false), undefined);
  assert.equal(trustedClientIp(singleAddress, true), "192.0.2.10");
  assert.equal(trustedClientIp(request([], { "X-Real-IP": "192.0.2.10, 192.0.2.20" }), true), undefined);
});
