// Go REST client generator for the AnimForge studio code panel.
// Emits a complete program that checks /health and then POSTs /render.

const DEFAULT_BASE_URL = 'http://localhost:8770';
const DEFAULT_SCENE = 'examples/scenes/bars.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function value(opts, key, fallback) {
  const raw = opts && opts[key];
  return typeof raw === 'string' && raw.trim() ? raw : fallback;
}

// JSON string escapes are a subset of Go's, so JSON.stringify yields a safe
// double-quoted Go literal for every value we interpolate.
function goString(text) {
  return JSON.stringify(String(text));
}

function defaults(opts) {
  return {
    baseUrl: value(opts, 'baseUrl', DEFAULT_BASE_URL),
    scenePath: value(opts, 'scenePath', DEFAULT_SCENE),
    format: value(opts, 'format', DEFAULT_FORMAT),
    quality: value(opts, 'quality', DEFAULT_QUALITY),
    out: value(opts, 'out', DEFAULT_OUT)
  };
}

function client(opts) {
  const o = defaults(opts);
  return `// AnimForge REST client: health check, render, report. The base URL comes from
// ANIMFORGE_URL or defaultBaseURL; every flag default is documented in place.
package main

import (
\t"bytes"
\t"encoding/json"
\t"flag"
\t"fmt"
\t"io"
\t"net/http"
\t"os"
)

const defaultBaseURL = ${goString(o.baseUrl)}

type renderResult struct {
\tPath  string \`json:"path"\`
\tBytes int64  \`json:"bytes"\`
}

func main() {
\tbase := os.Getenv("ANIMFORGE_URL")
\tif base == "" {
\t\tbase = defaultBaseURL
\t}
\tscene := flag.String("scene", ${goString(o.scenePath)}, "scene JSON file to render")
\tquality := flag.String("quality", ${goString(o.quality)}, "quality preset: draft, preview, standard, high, ultra")
\tformat := flag.String("format", ${goString(o.format)}, "output format, for example mp4 or gif")
\tout := flag.String("out", ${goString(o.out)}, "output file path")
\tflag.Parse()

\thealth, err := http.Get(base + "/health")
\tif err != nil {
\t\tfail(err)
\t}
\tdefer health.Body.Close()
\tif health.StatusCode != http.StatusOK {
\t\tbody, _ := io.ReadAll(health.Body)
\t\tfail(fmt.Errorf("health check failed (%s): %s", health.Status, body))
\t}
\tpayload, err := json.Marshal(map[string]string{
\t\t"scene_path": *scene, "quality": *quality, "format": *format, "out": *out,
\t})
\tif err != nil {
\t\tfail(err)
\t}
\tresp, err := http.Post(base+"/render", "application/json", bytes.NewReader(payload))
\tif err != nil {
\t\tfail(err)
\t}
\tdefer resp.Body.Close()
\tbody, err := io.ReadAll(resp.Body)
\tif err != nil {
\t\tfail(err)
\t}
\tif resp.StatusCode != http.StatusOK {
\t\tfail(fmt.Errorf("render failed (%s): %s", resp.Status, body))
\t}
\tvar result renderResult
\tif err := json.Unmarshal(body, &result); err != nil {
\t\tfail(err)
\t}
\tfmt.Printf("rendered %s (%d bytes)\\n", result.Path, result.Bytes)
}

func fail(err error) {
\tfmt.Fprintf(os.Stderr, "animforge: %v\\n", err)
\tos.Exit(1)
}
`;
}

function snippet(opts) {
  const o = defaults(opts);
  return `baseURL := ${goString(o.baseUrl)}
payload, err := json.Marshal(map[string]string{"scene_path": ${goString(o.scenePath)}, "quality": ${goString(o.quality)}, "format": ${goString(o.format)}, "out": ${goString(o.out)}})
if err != nil {
\tlog.Fatal(err)
}
resp, err := http.Post(baseURL+"/render", "application/json", bytes.NewReader(payload))
if err != nil {
\tlog.Fatal(err)
}
defer resp.Body.Close()
body, _ := io.ReadAll(resp.Body)
if resp.StatusCode != http.StatusOK {
\tlog.Fatalf("render failed (%s): %s", resp.Status, body)
}
fmt.Println(string(body))
`;
}

export default {
  id: 'go',
  label: 'Go',
  ext: 'go',
  family: 'systems',
  client,
  snippet
};
