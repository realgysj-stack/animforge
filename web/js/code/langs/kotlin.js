/**
 * Kotlin/JVM client generator for the AnimForge code panel.
 * Emits a self-contained program that only uses java.net.http from the JDK.
 */

const DEFAULT_BASE_URL = 'http://127.0.0.1:8770';

function option(opts, key, fallback) {
  const value = opts && opts[key];
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

/**
 * Kotlin string literal: escapes backslashes, quotes and dollar signs so the
 * value is emitted verbatim instead of starting a template expression.
 */
function kotlinString(value) {
  return '"' + String(value)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\$/g, '\\$')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r') + '"';
}

/** Kotlin raw string; a raw string still interpolates, so dollars are splices. */
function kotlinRawString(value) {
  return '"""' + String(value).replace(/\$/g, () => "${'$'}") + '"""';
}

function client(opts) {
  const baseUrl = option(opts, 'baseUrl', DEFAULT_BASE_URL).replace(/\/+$/, '') || DEFAULT_BASE_URL;
  const scenePath = option(opts, 'scenePath', 'examples/scenes/spinner.json');
  const format = option(opts, 'format', 'mp4');
  const quality = option(opts, 'quality', 'standard');
  const out = option(opts, 'out', 'out/spin.mp4');

  return String.raw`// AnimForge REST client for Kotlin/JVM 11+: health check, then POST /render.
// Build: kotlinc client.kt -include-runtime -d client.jar
// Run:   java -jar client.jar [scenePath] [format] [quality] [out]
// Base URL: ANIMFORGE_URL when set, otherwise the compiled default below.

import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import kotlin.system.exitProcess

fun quote(value: String): String =
    "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"")
        .replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t") + "\""

fun jsonBody(vararg fields: Pair<String, String>): String =
    fields.joinToString(",", "{", "}") { (key, value) -> quote(key) + ":" + quote(value) }

fun field(json: String, name: String): String? {
    val match = Regex("\"" + name + "\"\\s*:\\s*(\"([^\"]*)\"|[-0-9.]+)").find(json) ?: return null
    return match.groupValues[2].ifEmpty { match.groupValues[1] }
}

fun main(args: Array<String>) {
    val base = (System.getenv("ANIMFORGE_URL") ?: ${kotlinString(baseUrl)}).trimEnd('/')
    val scenePath = args.getOrElse(0) { ${kotlinString(scenePath)} }
    val format = args.getOrElse(1) { ${kotlinString(format)} }
    val quality = args.getOrElse(2) { ${kotlinString(quality)} }
    val out = args.getOrElse(3) { ${kotlinString(out)} }
    val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()
    try {
        val health = client.send(
            HttpRequest.newBuilder(URI.create(base + "/health")).GET()
                .timeout(Duration.ofSeconds(10)).build(),
            HttpResponse.BodyHandlers.ofString(),
        )
        if (health.statusCode() != 200) {
            System.err.println("health check failed: HTTP " + health.statusCode() + " " + health.body())
            exitProcess(1)
        }
        val payload = jsonBody(
            "scene_path" to scenePath,
            "format" to format,
            "quality" to quality,
            "out" to out,
        )
        val render = client.send(
            HttpRequest.newBuilder(URI.create(base + "/render"))
                .header("Content-Type", "application/json")
                .timeout(Duration.ofMinutes(30))
                .POST(HttpRequest.BodyPublishers.ofString(payload)).build(),
            HttpResponse.BodyHandlers.ofString(),
        )
        if (render.statusCode() !in 200..299) {
            System.err.println("render failed: HTTP " + render.statusCode() + " " + render.body())
            exitProcess(1)
        }
        println("path: " + (field(render.body(), "path") ?: out))
        println("bytes: " + (field(render.body(), "bytes") ?: "unknown"))
    } catch (exc: Exception) {
        System.err.println("request failed: " + exc.message)
        exitProcess(1)
    }
}`;
}

function snippet(opts) {
  const baseUrl = option(opts, 'baseUrl', DEFAULT_BASE_URL).replace(/\/+$/, '') || DEFAULT_BASE_URL;
  const scenePath = option(opts, 'scenePath', 'examples/scenes/spinner.json');
  const format = option(opts, 'format', 'mp4');
  const quality = option(opts, 'quality', 'standard');
  const out = option(opts, 'out', 'out/spin.mp4');
  const payload = JSON.stringify({ scene_path: scenePath, format, quality, out });

  return [
    '// POST /render from Kotlin/JVM 11+ using java.net.http (no dependencies).',
    'import java.net.URI',
    'import java.net.http.HttpClient',
    'import java.net.http.HttpRequest',
    'import java.net.http.HttpResponse',
    'fun render() {',
    '    val payload = ' + kotlinRawString(payload),
    '    val request = HttpRequest.newBuilder(URI.create(' + kotlinString(baseUrl + '/render') + '))',
    '        .header("Content-Type", "application/json")',
    '        .POST(HttpRequest.BodyPublishers.ofString(payload))',
    '        .build()',
    '    val response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString())',
    '    check(response.statusCode() in 200..299) { "render failed: " + response.body() }',
    '    println(response.body())',
    '}',
  ].join('\n');
}

export default {
  id: 'kotlin',
  label: 'Kotlin',
  ext: 'kt',
  family: 'jvm',
  client,
  snippet,
};
