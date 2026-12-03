#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import * as http from "node:http";
import * as https from "node:https";
import { join, relative } from "node:path";
import { argv, exit } from "node:process";
import * as zlib from "node:zlib";

const TARGET = 6_000_000;
const BUILD_LOCK = ".trunk-lock";
const BROWSER_ENCODINGS = "gzip, deflate, br, zstd";
const BROTLI_QUALITY = 11;
const BROTLI_LGWIN = 24;
const DECODERS = {
  gzip: zlib.gunzipSync,
  deflate: zlib.inflateSync,
  br: zlib.brotliDecompressSync,
  zstd: zlib.zstdDecompressSync,
};

const failures = [];

function usage() {
  console.error("usage: check-hosted.mjs <url> <dist>");
  exit(2);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function listFiles(dist) {
  const paths = [];
  for (const entry of readdirSync(dist, { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const path = relative(dist, join(entry.parentPath, entry.name));
    if (path === BUILD_LOCK) continue;
    paths.push(path);
  }
  return paths.sort();
}

function fetchRaw(url, encoding) {
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.request(url, { headers: { "Accept-Encoding": encoding } }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () =>
        resolve({
          status: response.statusCode,
          type: response.headers["content-type"] ?? "",
          encoding: response.headers["content-encoding"] ?? "identity",
          body: Buffer.concat(chunks),
        }),
      );
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end();
  });
}

function decode(response) {
  const encoding = response.encoding.toLowerCase();
  if (encoding === "identity") return response.body;
  const decoder = DECODERS[encoding];
  if (!decoder) throw new Error(`unknown Content-Encoding ${encoding}`);
  return decoder(response.body);
}

function mediaType(type) {
  return type.split(";")[0].trim().toLowerCase();
}

function checkType(path, mode, type) {
  if (path.endsWith(".wasm") && mediaType(type) !== "application/wasm") {
    failures.push(`${path} (${mode}): Content-Type is "${type}", not application/wasm`);
  }
}

async function checkFile(base, dist, path) {
  const local = readFileSync(join(dist, path));
  const localHash = sha256(local);
  const url = new URL(path.split("/").map(encodeURIComponent).join("/"), base);
  const entry = { name: path, raw: local.length, wire: 0, encoding: "identity", type: "" };

  for (const [mode, header] of [["identity", "identity"], ["browser", BROWSER_ENCODINGS]]) {
    const response = await fetchRaw(url, header);
    if (response.status !== 200) {
      failures.push(`${path} (${mode}): status ${response.status}`);
      continue;
    }
    checkType(path, mode, response.type);
    try {
      if (sha256(decode(response)) !== localHash) failures.push(`${path} (${mode}): sha256 differs from dist`);
    } catch (error) {
      failures.push(`${path} (${mode}): ${error.message}`);
    }
    if (mode === "browser") {
      entry.wire = response.body.length;
      entry.encoding = response.encoding;
      entry.type = response.type;
    }
  }
  return entry;
}

function brotliSize(bytes) {
  return zlib.brotliCompressSync(bytes, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
      [zlib.constants.BROTLI_PARAM_LGWIN]: BROTLI_LGWIN,
    },
  }).length;
}

if (argv.length !== 4) usage();
const [base, dist] = argv.slice(2);
if (!existsSync(dist)) {
  console.error(`FAIL: ${dist} does not exist`);
  exit(2);
}
let baseUrl;
try {
  baseUrl = new URL(base.endsWith("/") ? base : `${base}/`);
} catch {
  console.error(`FAIL: ${base} is not a URL`);
  exit(2);
}

const paths = listFiles(dist);
if (!paths.includes("index.html")) {
  console.error(`FAIL: ${dist} has no index.html`);
  exit(2);
}

const files = [];
for (const path of paths) {
  try {
    files.push(await checkFile(baseUrl, dist, path));
  } catch (error) {
    failures.push(`${path}: ${error.message}`);
  }
}

const wireTotal = files.reduce((sum, file) => sum + file.wire, 0);
const brotliTotal = paths.reduce((sum, path) => sum + brotliSize(readFileSync(join(dist, path))), 0);
const report = {
  url: baseUrl.href,
  files,
  wire_total: wireTotal,
  brotli_total: brotliTotal,
  ratio: Number((wireTotal / brotliTotal).toFixed(4)),
  target: TARGET,
  over_target: wireTotal > TARGET,
  failures,
  ok: failures.length === 0,
};
console.log(JSON.stringify(report));
for (const failure of failures) console.error(`FAIL: ${failure}`);
exit(failures.length === 0 ? 0 : 1);
