// R client generator for the AnimForge REST API.
// Emits base-R-only code: curl through system2(), no CRAN packages.

const DEFAULT_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/bars.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function value(opts, key, fallback) {
  const raw = opts && opts[key];
  return typeof raw === 'string' && raw.trim() ? raw : fallback;
}

// JSON string literals are valid R string literals for every value we embed,
// because both languages escape backslashes and double quotes the same way.
function rString(text) {
  return JSON.stringify(String(text));
}

function defaults(opts) {
  return {
    baseUrl: value(opts, 'baseUrl', DEFAULT_URL),
    scenePath: value(opts, 'scenePath', DEFAULT_SCENE),
    format: value(opts, 'format', DEFAULT_FORMAT),
    quality: value(opts, 'quality', DEFAULT_QUALITY),
    out: value(opts, 'out', DEFAULT_OUT)
  };
}

function client(opts) {
  const o = defaults(opts);
  // String.raw keeps the R backslashes in json_escape exactly as written.
  const script = String.raw`#!/usr/bin/env Rscript
# AnimForge REST client. Base R has no HTTP client or JSON parser, so this script
# drives the curl binary through system2(), keeps the response in a tempfile and
# reads the two fields it needs with regmatches().
# With packages: httr::POST() plus jsonlite::fromJSON() replace http() below.
# Flags: --scene, --quality, --format, --out (defaults below); ANIMFORGE_URL overrides the URL.

base_url <- sub("/+$", "", Sys.getenv("ANIMFORGE_URL", unset = ${rString(o.baseUrl)}))
argv <- commandArgs(trailingOnly = TRUE)

option <- function(name, default) {
  hit <- match(paste0("--", name), argv)
  if (is.na(hit) || hit == length(argv)) default else argv[[hit + 1L]]
}
params <- list(scene_path = option("scene", ${rString(o.scenePath)}),
               quality = option("quality", ${rString(o.quality)}),
               format = option("format", ${rString(o.format)}),
               out = option("out", ${rString(o.out)}))

json_escape <- function(x) {
  x <- gsub("[\r\n\t]", " ", x)
  x <- gsub("\\\\", "\\\\\\\\", x)
  gsub("\"", "\\\\\"", x)
}

request <- sprintf('{"scene_path":"%s","quality":"%s","format":"%s","out":"%s"}',
                    json_escape(params$scene_path), json_escape(params$quality),
                    json_escape(params$format), json_escape(params$out))
http <- function(method, path, payload = NULL) {
  out <- tempfile("animforge-")
  on.exit(unlink(out), add = TRUE)
  args <- c("-sS", "-X", method, "-o", out, "-w", "%{http_code}")
  if (!is.null(payload)) {
    tmp <- tempfile(fileext = ".json")
    on.exit(unlink(tmp), add = TRUE)
    writeLines(payload, tmp, useBytes = TRUE)
    args <- c(args, "-H", "Content-Type: application/json", "--data-binary", paste0("@", tmp))
  }
  code <- suppressWarnings(system2("curl", c(args, paste0(base_url, path)), stdout = TRUE))
  list(status = if (length(code)) code[[1L]] else "000",
       body = if (file.exists(out)) paste(readLines(out, warn = FALSE), collapse = "\n") else "")
}

reason <- function(res) if (nzchar(res$body)) res$body else "no response; is animforge serve running and curl on PATH?"

health <- http("GET", "/health")
if (!identical(health$status, "200")) {
  stop("animforge: GET /health failed (HTTP ", health$status, "): ", reason(health), call. = FALSE)
}
rendered <- http("POST", "/render", request)
if (!identical(rendered$status, "200")) {
  stop("animforge: POST /render failed (HTTP ", rendered$status, "): ", reason(rendered), call. = FALSE)
}

field <- function(text, key, default) {
  hit <- regmatches(text, regexpr(sprintf('"%s"\\s*:\\s*"?([^",}]*)', key), text))
  if (length(hit) == 0L) default else sub('^[^:]*:\\s*"?', "", hit[[1L]])
}
message(sprintf("rendered %s (%s bytes)", field(rendered$body, "path", params$out),
                field(rendered$body, "bytes", "unknown")))`;
  return script;
}

function snippet(opts) {
  const o = defaults(opts);
  const payload = JSON.stringify({
    scene_path: o.scenePath,
    quality: o.quality,
    format: o.format,
    out: o.out
  });
  const body = String.raw`base <- sub("/+$", "", Sys.getenv("ANIMFORGE_URL", unset = ${rString(o.baseUrl)}))
tmp <- tempfile(fileext = ".json")
writeLines('${payload}', tmp, useBytes = TRUE)
response <- suppressWarnings(system2(
  "curl", c("-sSf", "-X", "POST", "-H", "Content-Type: application/json",
            "--data-binary", paste0("@", tmp), paste0(base, "/render")),
  stdout = TRUE, stderr = TRUE
))
if (!is.null(attr(response, "status"))) stop("POST /render failed: ", paste(response, collapse = " "))
cat(paste(response, collapse = "\n"), "\n")`;
  return body;
}

export default {
  id: 'r',
  label: 'R',
  ext: 'R',
  family: 'data',
  client,
  snippet
};
