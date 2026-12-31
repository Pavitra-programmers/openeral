import assert from "node:assert/strict";
import test from "node:test";

import { issueHaloopSandboxKey, resolveAgentSessionValue } from "../../electron/openshell/openrind-shell.mjs";

const assertion = `v1.${"12".repeat(16)}.1900000000000.1900000060000.${"ab".repeat(32)}`;

test("session markers require and carry a signed Haloop conversation context", () => {
  const marker = resolveAgentSessionValue(
    "openrind-shell-claude",
    "desktop-session-a",
    assertion,
  );
  assert.match(
    marker,
    /^openrind-shell-claude:[0-9a-f-]{36}:v1\.[0-9a-f.]+$/,
  );
  assert.equal(marker.endsWith(assertion), true);
  assert.equal(marker.includes("desktop-session-a"), false);
});

test("session markers fail closed without a valid signed context", () => {
  assert.throws(
    () => resolveAgentSessionValue("openrind-shell-claude", "session-a"),
    /signed Haloop conversation context is required/,
  );
  assert.throws(
    () =>
      resolveAgentSessionValue(
        "openrind-shell-openclaw",
        "session-a",
        "not-signed",
    ),
    /signed Haloop conversation context is required/,
  );
  assert.throws(
    () =>
      resolveAgentSessionValue(
        "openrind-shell-claude",
        "session-a",
        assertion.toUpperCase(),
      ),
    /signed Haloop conversation context is required/,
  );
});


test("sandbox keys are issued host-side with an expiry and person authentication", async () => {
  let request;
  const result = await issueHaloopSandboxKey({
    collectorUrl: "https://collector.example.com/",
    personKey: "w8c_person-secret",
    sandboxName: "sandbox-a",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return {
        ok: true,
        status: 201,
        text: async () => JSON.stringify({ id: "key-1", token: "w8c_sandbox-secret" }),
      };
    },
  });
  assert.equal(request.url, "https://collector.example.com/v1/collector/keys/sandbox");
  assert.equal(request.options.headers.authorization, "Bearer w8c_person-secret");
  const body = JSON.parse(request.options.body);
  assert.equal(body.name, "sandbox-a");
  assert.equal("sandbox" in body, false);
  assert.ok(Date.parse(body.expires_at) > Date.now());
  assert.equal(result.token, "w8c_sandbox-secret");
  assert.equal(result.id, "key-1");
});
