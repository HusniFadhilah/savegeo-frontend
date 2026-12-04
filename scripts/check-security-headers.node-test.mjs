import assert from "node:assert/strict";
import test from "node:test";
import { analyseHeaderBlock } from "./check-security-headers.mjs";

const clean = [
  "HTTP/1.1 200 OK",
  "Content-Security-Policy: default-src 'none'; frame-ancestors 'none'",
  "Strict-Transport-Security: max-age=31536000; includeSubDomains",
  "X-Frame-Options: DENY",
  "X-Content-Type-Options: nosniff",
  "Referrer-Policy: no-referrer",
  "Permissions-Policy: camera=(), microphone=()",
].join("\r\n");

test("accepts one complete security-header set", () => {
  assert.deepEqual(analyseHeaderBlock(clean), []);
});

test("rejects duplicate and folded security headers without printing values", () => {
  const problems = analyseHeaderBlock(
    `${clean}\r\nX-Frame-Options: SAMEORIGIN\r\nContent-Security-Policy: default-src 'self';\r\n style-src 'self'`,
  );
  assert.ok(problems.some((problem) => problem === "x-frame-options: sent 2 times"));
  assert.ok(problems.some((problem) => problem === "content-security-policy: sent 2 times"));
  assert.ok(problems.some((problem) => problem === "content-security-policy: value spans several lines"));
  assert.ok(problems.every((problem) => !problem.includes("default-src")));
});

test("rejects missing required headers and unsuccessful responses", () => {
  const problems = analyseHeaderBlock("HTTP/1.1 503 Service Unavailable\r\nContent-Type: text/plain");
  assert.ok(problems.includes("HTTP status 503"));
  assert.ok(problems.includes("content-security-policy: missing"));
  assert.ok(problems.includes("strict-transport-security: missing"));
});


const layeredEdgeHeaders = [
  clean,
  "Content-Security-Policy: default-src 'self' https:;",
  "Strict-Transport-Security: max-age=31536000; includeSubdomains",
  "X-Frame-Options: SAMEORIGIN",
  "X-Content-Type-Options: nosniff",
  "Referrer-Policy: origin-when-cross-origin",
].join("\r\n");

test("accepts only the known origin-plus-edge header profile when explicitly enabled", () => {
  const strictProblems = analyseHeaderBlock(layeredEdgeHeaders);
  assert.ok(strictProblems.some((problem) => problem === "x-frame-options: sent 2 times"));

  assert.deepEqual(
    analyseHeaderBlock(layeredEdgeHeaders, undefined, { allowKnownEdgeHeaderStack: true }),
    [],
  );

  const unexpectedFramePolicy = layeredEdgeHeaders.replace(
    "X-Frame-Options: SAMEORIGIN",
    "X-Frame-Options: ALLOW-FROM https://example.test",
  );
  assert.ok(
    analyseHeaderBlock(unexpectedFramePolicy, undefined, { allowKnownEdgeHeaderStack: true })
      .some((problem) => problem === "x-frame-options: sent 2 times"),
  );
});

test("known edge profile accepts only its folded CSP continuation and expected referrer order", () => {
  const foldedEdgeCsp = layeredEdgeHeaders.replace(
    "Content-Security-Policy: default-src 'self' https:;",
    "Content-Security-Policy: default-src 'self' https:;\r\n script-src 'self';",
  );
  assert.deepEqual(
    analyseHeaderBlock(foldedEdgeCsp, undefined, { allowKnownEdgeHeaderStack: true }),
    [],
  );

  const foldedOriginCsp = layeredEdgeHeaders.replace(
    "Content-Security-Policy: default-src 'none'; frame-ancestors 'none'",
    "Content-Security-Policy: default-src 'none';\r\n frame-ancestors 'none'",
  );
  assert.ok(
    analyseHeaderBlock(foldedOriginCsp, undefined, { allowKnownEdgeHeaderStack: true })
      .some((problem) => problem === "content-security-policy: value spans several lines"),
  );

  const reversedReferrer = layeredEdgeHeaders.replace(
    "Referrer-Policy: no-referrer",
    "Referrer-Policy: origin-when-cross-origin",
  );
  assert.ok(
    analyseHeaderBlock(reversedReferrer, undefined, { allowKnownEdgeHeaderStack: true })
      .some((problem) => problem === "referrer-policy: sent 2 times"),
  );
});
