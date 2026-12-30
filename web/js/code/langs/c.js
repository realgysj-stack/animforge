// C client for the AnimForge REST API. The generated program targets C11 with
// libcurl; the JSON handling is deliberately local so the file has no other
// dependency than the ones the build comment names.

const DEFAULTS = {
  baseUrl: 'http://localhost:8770',
  scenePath: 'examples/scenes/title_card.json',
  quality: 'standard',
  format: 'mp4',
  out: 'out/render.mp4',
};

function pick(opts, key) {
  const value = opts ? opts[key] : undefined;
  if (value === undefined || value === null || value === '') return DEFAULTS[key];
  return String(value);
}

// A C string literal and a JSON string value escape the same characters, so
// one escaper serves both; JSON embedded in C composes it twice.
function escapeText(text) {
  return String(text)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
}

// A configured base with a trailing slash would otherwise yield "//health".
function baseOf(opts) {
  return pick(opts, 'baseUrl').replace(/\/+$/, '');
}

function bodyJson(opts) {
  return '{"scene_path":"' + escapeText(pick(opts, 'scenePath')) +
    '","quality":"' + escapeText(pick(opts, 'quality')) +
    '","format":"' + escapeText(pick(opts, 'format')) +
    '","out":"' + escapeText(pick(opts, 'out')) + '"}';
}

function client(opts) {
  return String.raw`/* Build: cc client.c -lcurl -o client */
#include <curl/curl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define BASE_FALLBACK "${escapeText(baseOf(opts))}"
#define SCENE_PATH "${escapeText(escapeText(pick(opts, 'scenePath')))}"
#define QUALITY "${escapeText(escapeText(pick(opts, 'quality')))}"
#define FORMAT "${escapeText(escapeText(pick(opts, 'format')))}"
#define OUT_PATH "${escapeText(escapeText(pick(opts, 'out')))}"
#define BUF_CAP (2u << 20)
struct buf { char *data; size_t len; };

static size_t on_write(void *ptr, size_t size, size_t nmemb, void *user) {
  struct buf *b = user;
  size_t n = size * nmemb;
  if (b->len + n + 1 > BUF_CAP) return 0;
  memcpy(b->data + b->len, ptr, n);
  b->data[b->len += n] = '\0';
  return n;
}

static int json_field(const char *json, const char *key, char *out, size_t cap) {
  char pat[64];
  const char *p;
  size_t o = 0;
  snprintf(pat, sizeof pat, "\"%s\"", key);
  if ((p = strstr(json, pat)) == NULL) return 0;
  for (p += strlen(pat); *p == ' ' || *p == ':' || *p == '\t'; p++) {}
  if (*p == '"') for (p++; *p && *p != '"' && o + 1 < cap; p++) out[o++] = (*p == '\\' && p[1]) ? *++p : *p;
  else for (; *p && *p != ',' && *p != '}' && o + 1 < cap; p++) out[o++] = *p;
  out[o] = '\0';
  return o > 0;
}

static int request(const char *url, const char *payload, struct buf *out) {
  CURL *h = curl_easy_init();
  struct curl_slist *hdrs = curl_slist_append(NULL, "Content-Type: application/json");
  CURLcode rc; long status = 0;
  if (h == NULL || (out->data = malloc(BUF_CAP)) == NULL) { curl_easy_cleanup(h); return -1; }
  out->data[0] = '\0'; out->len = 0;
  curl_easy_setopt(h, CURLOPT_URL, url);
  curl_easy_setopt(h, CURLOPT_WRITEFUNCTION, on_write);
  curl_easy_setopt(h, CURLOPT_WRITEDATA, out);
  curl_easy_setopt(h, CURLOPT_TIMEOUT, 900L);
  curl_easy_setopt(h, CURLOPT_HTTPHEADER, hdrs);
  curl_easy_setopt(h, CURLOPT_POSTFIELDS, payload);
  rc = curl_easy_perform(h);
  curl_easy_getinfo(h, CURLINFO_RESPONSE_CODE, &status);
  curl_slist_free_all(hdrs);
  curl_easy_cleanup(h);
  if (rc != CURLE_OK) fprintf(stderr, "request failed: %s\n", curl_easy_strerror(rc));
  else if (status < 200 || status >= 300) fprintf(stderr, "HTTP %ld: %s\n", status, out->data);
  return (rc == CURLE_OK && status >= 200 && status < 300) ? 0 : -1;
}

int main(void) {
  const char *env = getenv("ANIMFORGE_URL");
  const char *base = (env != NULL && *env != '\0') ? env : BASE_FALLBACK;
  char url[512], body[4096], path[512], bytes[64];
  struct buf resp = {NULL, 0};
  if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) return 1;
  snprintf(url, sizeof url, "%s/health", base);
  if (request(url, NULL, &resp) != 0) goto fail;
  printf("health: ok\n");
  free(resp.data); resp.data = NULL;
  snprintf(body, sizeof body, "{\"scene_path\":\"%s\",\"quality\":\"%s\",\"format\":\"%s\",\"out\":\"%s\"}",
           SCENE_PATH, QUALITY, FORMAT, OUT_PATH);
  snprintf(url, sizeof url, "%s/render", base);
  if (request(url, body, &resp) != 0) goto fail;
  if (!json_field(resp.data, "path", path, sizeof path)) { fprintf(stderr, "no path in response\n"); goto fail; }
  if (!json_field(resp.data, "bytes", bytes, sizeof bytes)) strcpy(bytes, "unknown");
  printf("path: %s\nbytes: %s\n", path, bytes);
  free(resp.data); curl_global_cleanup();
  return 0;
fail:
  free(resp.data);
  curl_global_cleanup();
  return 1;
}`;
}

function snippet(opts) {
  return String.raw`CURL *h = curl_easy_init();
struct curl_slist *hdrs = curl_slist_append(NULL, "Content-Type: application/json");
const char *body = "${escapeText(bodyJson(opts))}";
CURLcode rc = CURLE_FAILED_INIT;
if (h != NULL) {
  curl_easy_setopt(h, CURLOPT_URL, "${escapeText(baseOf(opts))}/render");
  curl_easy_setopt(h, CURLOPT_HTTPHEADER, hdrs);
  curl_easy_setopt(h, CURLOPT_POSTFIELDS, body);
  rc = curl_easy_perform(h);
  if (rc != CURLE_OK) fprintf(stderr, "render failed: %s\n", curl_easy_strerror(rc));
}
curl_slist_free_all(hdrs);
curl_easy_cleanup(h);
return rc == CURLE_OK ? 0 : 1;`;
}

export default {
  id: 'c',
  label: 'C',
  ext: 'c',
  family: 'systems',
  client,
  snippet,
};
