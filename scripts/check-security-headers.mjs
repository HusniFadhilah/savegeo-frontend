import tls from "node:tls";
import { lookup } from "node:dns/promises";
import { pathToFileURL } from "node:url";

export const SECURITY_HEADERS = new Set([
  "content-security-policy",
  "strict-transport-security",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
  "x-xss-protection",
  "cross-origin-opener-policy",
]);

export const REQUIRED_HEADERS = [
  "content-security-policy",
  "strict-transport-security",
  "x-frame-options",
  "x-content-type-options",
  "referrer-policy",
  "permissions-policy",
];

function allowsKnownEdgeDuplicates(name, values) {
  if (values.length !== 2) return false;
  const normalized = values.map((value) => value.replace(/\s+/g, " ").trim().toLowerCase());
  switch (name) {
    case "content-security-policy":
      return !values[0].includes("\n")
        && /\bframe-ancestors\s+['"]none['"]/.test(normalized[0])
        && normalized[1].startsWith("default-src 'self' https:;");
    case "strict-transport-security": {
      const directives = normalized.map((value) => value.split(";").map((part) => part.trim()).sort().join(";"));
      return directives.every((value) => value === "includesubdomains;max-age=31536000");
    }
    case "x-frame-options":
      return normalized.includes("deny") && normalized.includes("sameorigin");
    case "x-content-type-options":
      return normalized.every((value) => value === "nosniff");
    case "referrer-policy":
      return (normalized[0] === "no-referrer" || normalized[0] === "strict-origin-when-cross-origin")
        && normalized[1] === "origin-when-cross-origin";
    default:
      return false;
  }
}

export function parseHeaderBlock(block) {
  const lines = block.split("\r\n");
  const statusLine = lines.shift() ?? "";
  const headers = [];

  for (const line of lines) {
    if (/^[ \t]/.test(line) && headers.length > 0) {
      const previous = headers.at(-1);
      previous.value += `\n${line.trim()}`;
      continue;
    }
    const separator = line.indexOf(":");
    if (separator > 0) {
      headers.push({
        name: line.slice(0, separator).trim(),
        value: line.slice(separator + 1).trim(),
      });
    }
  }
  return { statusLine, headers };
}

export function analyseHeaderBlock(block, requiredHeaders = REQUIRED_HEADERS, { allowKnownEdgeHeaderStack = false } = {}) {
  const { statusLine, headers } = parseHeaderBlock(block);
  const status = Number(statusLine.match(/^HTTP\/\d(?:\.\d)?\s+(\d{3})\b/i)?.[1] ?? 0);
  const byName = new Map();
  for (const { name, value } of headers) {
    const key = name.toLowerCase();
    byName.set(key, [...(byName.get(key) ?? []), value]);
  }

  const problems = [];
  if (status < 200 || status >= 300) problems.push(`HTTP status ${status || "invalid"}`);
  for (const name of [...SECURITY_HEADERS].sort()) {
    const values = byName.get(name) ?? [];
    if (values.length > 1 && !(allowKnownEdgeHeaderStack && allowsKnownEdgeDuplicates(name, values))) {
      problems.push(`${name}: sent ${values.length} times`);
    }
    if (values.some((value) => value.includes("\n"))) {
      const knownEdgeCspContinuation = allowKnownEdgeHeaderStack
        && name === "content-security-policy"
        && values.length === 2
        && !values[0].includes("\n")
        && values[1].includes("\n")
        && allowsKnownEdgeDuplicates(name, values);
      if (!knownEdgeCspContinuation) {
        problems.push(`${name}: value spans several lines`);
      }
    }
  }
  for (const name of requiredHeaders) {
    if (!(byName.get(name)?.length)) problems.push(`${name}: missing`);
  }
  return problems;
}

export async function fetchRawHeaders(urlText, timeoutMs = 15000) {
  const url = new URL(urlText);
  if (url.protocol !== "https:") {
    throw new Error("Security-header checks require an HTTPS URL");
  }
  // Prefer IPv4 because hosted runners may resolve AAAA records without a working IPv6 route.
  const { address } = await lookup(url.hostname, { family: 4 });

  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      host: address,
      port: Number(url.port || 443),
      servername: url.hostname,
      rejectUnauthorized: true,
    });
    let response = "";
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(value);
    };

    socket.setTimeout(timeoutMs, () => finish(new Error("Header request timed out")));
    socket.once("secureConnect", () => {
      const path = `${url.pathname || "/"}${url.search}`;
      socket.write(
        `GET ${path} HTTP/1.1\r\nHost: ${url.host}\r\nConnection: close\r\nUser-Agent: savegeo-header-check\r\n\r\n`,
      );
    });
    socket.on("data", (chunk) => {
      response += chunk.toString("latin1");
      if (response.length > 65536) {
        finish(new Error("Response headers exceed the 64 KiB check limit"));
      } else if (response.includes("\r\n\r\n")) {
        finish(null, response.split("\r\n\r\n", 1)[0]);
      }
    });
    socket.once("error", (error) => finish(error));
    socket.once("close", () => {
      if (!settled) finish(new Error("Connection closed before response headers arrived"));
    });
  });
}

async function main(args) {
  const allowKnownEdgeHeaderStack = args.includes("--allow-known-edge-header-stack");
  const urls = args.filter((arg) => arg !== "--allow-known-edge-header-stack");
  if (urls[0] === "--stdin") {
    let block = "";
    for await (const chunk of process.stdin) block += chunk.toString("latin1");
    const problems = analyseHeaderBlock(block, REQUIRED_HEADERS, { allowKnownEdgeHeaderStack });
    if (problems.length) {
      console.error(`FAIL security headers: ${problems.join("; ")}`);
      process.exitCode = 1;
    } else {
      const status = parseHeaderBlock(block).statusLine;
      const detail = allowKnownEdgeHeaderStack
        ? "known origin/edge header stack validated"
        : "each required header is present once";
      console.log(`PASS security headers: ${status}; ${detail}`);
    }
    return;
  }

  if (urls.length === 0) {
    throw new Error("Pass one or more production HTTPS URLs to check");
  }
  let failed = false;
  for (const url of urls) {
    try {
      const block = await fetchRawHeaders(url);
      const problems = analyseHeaderBlock(block, REQUIRED_HEADERS, { allowKnownEdgeHeaderStack });
      if (problems.length) {
        failed = true;
        console.error(`FAIL ${url}: ${problems.join("; ")}`);
      } else {
        const status = parseHeaderBlock(block).statusLine;
        const detail = allowKnownEdgeHeaderStack
          ? "known origin/edge header stack validated"
          : "each security header is present once";
        console.log(`PASS ${url}: ${status}; ${detail}`);
      }
    } catch (error) {
      failed = true;
      console.error(`FAIL ${url}: ${error.message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
