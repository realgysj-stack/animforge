// Scala 3 REST client generator for the AnimForge studio code panel.
// Emits a self-contained script that uses the JDK HttpClient and no libraries.

const DEFAULT_BASE_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/bars.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function value(opts, key, fallback) {
  const raw = opts && opts[key];
  return typeof raw === 'string' && raw.trim() ? raw : fallback;
}

// JSON string escapes are also valid Scala string escapes, so JSON.stringify
// gives a safe double-quoted Scala literal for every value we interpolate.
function scalaString(text) {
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
  return String.raw`// AnimForge REST client: render a scene over HTTP and report where it landed.
// Run: scala client.scala
// Optional args: scene path, quality preset, format, output path.
// Defaults: ${o.scenePath}, ${o.quality}, ${o.format}, ${o.out}.
// The base URL comes from ANIMFORGE_URL, else ${o.baseUrl}.

import java.net.URI
import java.net.http.{HttpClient, HttpRequest, HttpResponse}
import java.time.Duration
import scala.util.control.NonFatal

object Main {
  // Hand-rolled JSON escaping keeps the client free of third-party libraries.
  def jsonString(value: String): String =
    "\"" + value
      .replace("\\", "\\\\")
      .replace("\"", "\\\"")
      .replace("\n", "\\n")
      .replace("\r", "\\r")
      .replace("\t", "\\t") + "\""

  def jsonBody(pairs: (String, String)*): String =
    pairs.map { case (k, v) => jsonString(k) + ":" + jsonString(v) }.mkString("{", ",", "}")

  // Sends one request and returns (status, body); an empty payload means GET.
  def call(client: HttpClient, url: String, payload: Option[String]): (Int, String) = {
    val builder = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMinutes(15))
    val request = payload match {
      case Some(body) => builder.header("Content-Type", "application/json")
        .POST(HttpRequest.BodyPublishers.ofString(body)).build()
      case None => builder.GET().build()
    }
    val response = client.send(request, HttpResponse.BodyHandlers.ofString())
    (response.statusCode, response.body)
  }

  // Pulls the first "name": value pair out of a flat JSON object.
  def field(raw: String, name: String): Option[String] = {
    val at = raw.indexOf("\"" + name + "\":")
    if (at < 0) None
    else {
      val rest = raw.substring(at + name.length + 3).dropWhile(_.isWhitespace)
      val quoted = rest.startsWith("\"")
      val end = if (quoted) rest.indexOf('"', 1) else rest.indexWhere(c => c == ',' || c == '}')
      if (end < 0) None else Some(rest.substring(if (quoted) 1 else 0, end))
    }
  }

  def main(args: Array[String]): Unit = {
    def arg(slot: Int, fallback: String): String =
      if (slot < args.length && args(slot).nonEmpty) args(slot) else fallback
    val base = sys.env.getOrElse("ANIMFORGE_URL", ${scalaString(o.baseUrl)}).stripSuffix("/")
    val client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()
    try {
      val (healthStatus, healthBody) = call(client, base + "/health", None)
      if (healthStatus != 200)
        throw new RuntimeException("health check failed (" + healthStatus + "): " + healthBody.trim)
      println("server online: " + field(healthBody, "version").getOrElse("unknown version"))
      val body = jsonBody("scene_path" -> arg(0, ${scalaString(o.scenePath)}),
        "quality" -> arg(1, ${scalaString(o.quality)}), "format" -> arg(2, ${scalaString(o.format)}),
        "out" -> arg(3, ${scalaString(o.out)}))
      val (status, raw) = call(client, base + "/render", Some(body))
      if (status != 200)
        throw new RuntimeException("render failed (" + status + "): " + field(raw, "error").getOrElse(raw.trim))
      println("wrote " + field(raw, "path").getOrElse("unknown") + " (" + field(raw, "bytes").getOrElse("0") + " bytes)")
    } catch {
      case NonFatal(err) => { println("error: " + err.getMessage); sys.exit(1) }
    }
  }
}
`;
}

function snippet(opts) {
  const o = defaults(opts);
  return String.raw`import java.net.URI
import java.net.http.{HttpClient, HttpRequest, HttpResponse}

def jsonBody(pairs: (String, String)*): String =
  pairs.map { case (k, v) => "\"" + k + "\":\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\"" }.mkString("{", ",", "}")

val base = sys.env.getOrElse("ANIMFORGE_URL", ${scalaString(o.baseUrl)}).stripSuffix("/")
val body = jsonBody("scene_path" -> ${scalaString(o.scenePath)}, "quality" -> ${scalaString(o.quality)},
  "format" -> ${scalaString(o.format)}, "out" -> ${scalaString(o.out)})
val request = HttpRequest.newBuilder(URI.create(base + "/render"))
  .header("Content-Type", "application/json")
  .POST(HttpRequest.BodyPublishers.ofString(body)).build()
val response = HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString())
if (response.statusCode != 200) sys.error("render failed (" + response.statusCode + "): " + response.body)
println(response.body)
`;
}

export default {
  id: 'scala',
  label: 'Scala',
  ext: 'scala',
  family: 'jvm',
  client,
  snippet
};
