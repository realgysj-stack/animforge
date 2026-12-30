// Java REST client generator for the AnimForge code stage. Strings are emitted as a
// single runnable file so the studio can show copy-paste code with no build step.

const DEFAULTS = {
  baseUrl: 'http://localhost:8770',
  scenePath: 'examples/scenes/title_card.json',
  format: 'mp4',
  quality: 'standard',
  out: 'out/render.mp4'
};

function settings(opts) {
  return { ...DEFAULTS, ...(opts || {}) };
}

// Escapes a value for embedding inside a Java string literal in generated source.
function javaString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

function client(opts) {
  const cfg = settings(opts);
  return `// AnimForge REST client - Java 11+. Run: java AnimForgeClient.java
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

public class AnimForgeClient {
    static final String BASE_URL = env("ANIMFORGE_URL", "${javaString(cfg.baseUrl)}");
    static final String SCENE_PATH = env("ANIMFORGE_SCENE", "${javaString(cfg.scenePath)}");
    static final String QUALITY = env("ANIMFORGE_QUALITY", "${javaString(cfg.quality)}");
    static final String FORMAT = env("ANIMFORGE_FORMAT", "${javaString(cfg.format)}");
    static final String OUT = env("ANIMFORGE_OUT", "${javaString(cfg.out)}");

    public static void main(String[] args) throws Exception {
        HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
        HttpResponse<String> health = http.send(HttpRequest.newBuilder(URI.create(BASE_URL + "/health"))
                .timeout(Duration.ofSeconds(10)).GET().build(), HttpResponse.BodyHandlers.ofString());
        if (health.statusCode() != 200) {
            fail("health check failed: HTTP " + health.statusCode() + " " + health.body());
        }
        String body = json("scene_path", SCENE_PATH, "quality", QUALITY, "format", FORMAT, "out", OUT);
        HttpRequest request = HttpRequest.newBuilder(URI.create(BASE_URL + "/render"))
                .timeout(Duration.ofMinutes(30))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        HttpResponse<String> res = http.send(request, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() / 100 != 2) {
            fail("render failed: HTTP " + res.statusCode() + " " + res.body());
        }
        String path = field(res.body(), "path");
        String bytes = field(res.body(), "bytes");
        System.out.println("wrote " + (path == null ? OUT : path) + " (" + (bytes == null ? "?" : bytes) + " bytes)");
    }

    static void fail(String message) {
        System.err.println(message);
        System.exit(1);
    }

    static String json(String... keyValues) {
        StringBuilder sb = new StringBuilder("{");
        for (int i = 0; i + 1 < keyValues.length; i += 2) {
            if (i > 0) sb.append(',');
            sb.append(quote(keyValues[i])).append(':').append(quote(keyValues[i + 1]));
        }
        return sb.append('}').toString();
    }

    static String quote(String value) {
        StringBuilder sb = new StringBuilder("\\"");
        for (char c : value.toCharArray()) {
            if (c == '"' || c == '\\\\') sb.append('\\\\').append(c);
            else if (c == '\\n') sb.append("\\\\n");
            else if (c >= 0x20) sb.append(c);
        }
        return sb.append('"').toString();
    }

    static String field(String json, String key) {
        int i = json.indexOf("\\"" + key + "\\":");
        if (i < 0) return null;
        int j = i + key.length() + 3;
        while (j < json.length() && Character.isWhitespace(json.charAt(j))) j++;
        if (j >= json.length()) return null;
        int end = j + 1;
        if (json.charAt(j) == '"') {
            while (end < json.length() && json.charAt(end) != '"') end += json.charAt(end) == '\\\\' ? 2 : 1;
            return json.substring(j + 1, Math.min(end, json.length()));
        }
        while (end < json.length() && ",}] \\n\\r\\t".indexOf(json.charAt(end)) < 0) end++;
        return json.substring(j, end);
    }

    static String env(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isEmpty() ? fallback : value;
    }
}
`;
}

function snippet(opts) {
  const cfg = settings(opts);
  return `// POST /render - Java 11+, needs java.net.http and java.time imports.
String body = "{\\"scene_path\\":\\"${javaString(cfg.scenePath)}\\",\\"quality\\":\\"${javaString(cfg.quality)}\\","
        + "\\"format\\":\\"${javaString(cfg.format)}\\",\\"out\\":\\"${javaString(cfg.out)}\\"}";
HttpClient http = HttpClient.newHttpClient();
HttpRequest request = HttpRequest.newBuilder(URI.create("${javaString(cfg.baseUrl)}/render"))
        .timeout(Duration.ofMinutes(30))
        .header("Content-Type", "application/json")
        .POST(HttpRequest.BodyPublishers.ofString(body))
        .build();
HttpResponse<String> res = http.send(request, HttpResponse.BodyHandlers.ofString());
if (res.statusCode() / 100 != 2) throw new IllegalStateException(res.body());
System.out.println(res.body());
`;
}

export default {
  id: 'java',
  label: 'Java',
  ext: 'java',
  family: 'jvm',
  client,
  snippet
};
