const DEFAULT_BASE_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function swiftLiteral(value) {
  const text = String(value == null ? '' : value);
  return '"' + text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t') + '"';
}

function resolve(opts) {
  const options = opts || {};
  return {
    baseUrl: swiftLiteral(options.baseUrl || DEFAULT_BASE_URL),
    scenePath: swiftLiteral(options.scenePath || DEFAULT_SCENE),
    format: swiftLiteral(options.format || DEFAULT_FORMAT),
    quality: swiftLiteral(options.quality || DEFAULT_QUALITY),
    out: swiftLiteral(options.out || DEFAULT_OUT),
  };
}

export default {
  id: 'swift',
  label: 'Swift',
  ext: 'swift',
  family: 'systems',

  client(opts) {
    const o = resolve(opts);
    return `// AnimForge REST client for Swift 5.7+. Run: swift client.swift [scene] [quality] [format] [out]
// Defaults: ${DEFAULT_SCENE} ${DEFAULT_QUALITY} ${DEFAULT_FORMAT} ${DEFAULT_OUT}; ANIMFORGE_URL overrides the base URL.
import Foundation

struct RenderResult: Decodable {
  let path: String
  let bytes: Int
  let frames: Int
}

let environment = ProcessInfo.processInfo.environment
let baseUrl = environment["ANIMFORGE_URL"] ?? ${o.baseUrl}
let arguments = Array(CommandLine.arguments.dropFirst())
let scenePath = arguments.count > 0 ? arguments[0] : ${o.scenePath}
let quality = arguments.count > 1 ? arguments[1] : ${o.quality}
let format = arguments.count > 2 ? arguments[2] : ${o.format}
let out = arguments.count > 3 ? arguments[3] : ${o.out}

func makeRequest(_ route: String, _ method: String, _ body: Data?) -> URLRequest? {
  guard let url = URL(string: baseUrl + route) else { return nil }
  var request = URLRequest(url: url)
  request.httpMethod = method
  request.timeoutInterval = 1800
  request.httpBody = body
  if body != nil {
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
  }
  return request
}

func failure(_ label: String, _ status: Int, _ data: Data) -> Int32 {
  let decoded = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
  let message = (decoded?["error"] as? String) ?? String(decoding: data, as: UTF8.self)
  print("\\(label) failed: HTTP \\(status) - \\(message)")
  return 1
}

func run() async throws -> Int32 {
  guard let health = makeRequest("/health", "GET", nil) else { print("invalid base URL: \\(baseUrl)"); return 1 }
  let (healthData, healthResponse) = try await URLSession.shared.data(for: health)
  let healthStatus = (healthResponse as? HTTPURLResponse)?.statusCode ?? 0
  guard healthStatus == 200 else { return failure("health check", healthStatus, healthData) }
  print("server healthy")
  let payload: [String: Any] = [
    "scene_path": scenePath, "quality": quality, "format": format, "out": out,
  ]
  let body = try JSONSerialization.data(withJSONObject: payload)
  guard let render = makeRequest("/render", "POST", body) else { print("invalid base URL: \\(baseUrl)"); return 1 }
  let (data, response) = try await URLSession.shared.data(for: render)
  let status = (response as? HTTPURLResponse)?.statusCode ?? 0
  guard status == 200 else { return failure("render", status, data) }
  let result = try JSONDecoder().decode(RenderResult.self, from: data)
  print("wrote \\(result.path) (\\(result.bytes) bytes, \\(result.frames) frames)")
  return 0
}

let semaphore = DispatchSemaphore(value: 0)
var exitCode: Int32 = 1
Task {
  do {
    exitCode = try await run()
  } catch {
    print("error: \\(error)")
    exitCode = 1
  }
  semaphore.signal()
}
semaphore.wait()
exit(exitCode)
`;
  },

  snippet(opts) {
    const o = resolve(opts);
    return `// AnimForge render request; run with: swift snippet.swift
import Foundation

let baseUrl = ProcessInfo.processInfo.environment["ANIMFORGE_URL"] ?? ${o.baseUrl}
var request = URLRequest(url: URL(string: baseUrl + "/render")!)
request.httpMethod = "POST"
request.setValue("application/json", forHTTPHeaderField: "Content-Type")
request.httpBody = try JSONSerialization.data(withJSONObject: [
  "scene_path": ${o.scenePath}, "quality": ${o.quality},
  "format": ${o.format}, "out": ${o.out},
])
let (data, response) = try await URLSession.shared.data(for: request)
let status = (response as? HTTPURLResponse)?.statusCode ?? 0
print("HTTP \\(status) \\(String(decoding: data, as: UTF8.self))")
`;
  },
};
