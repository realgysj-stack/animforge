const DEFAULT_BASE = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/title_card.json';

function settings(opts) {
  const o = opts || {};
  const format = o.format || 'mp4';
  return {
    baseUrl: o.baseUrl || DEFAULT_BASE,
    scenePath: o.scenePath || DEFAULT_SCENE,
    quality: o.quality || 'standard',
    format,
    out: o.out || 'out/render.' + format,
  };
}

// Emits a C++ string literal, escaping the characters C++ treats specially.
function cppString(text) {
  const escaped = String(text)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n')
    .replace(/\t/g, '\\t');
  return '"' + escaped + '"';
}

export default {
  id: 'cpp',
  label: 'C++',
  ext: 'cpp',
  family: 'systems',

  client(opts) {
    const s = settings(opts);
    return `// g++ client.cpp -lcurl -o client
// AnimForge render client: GET /health, POST /render, print path and bytes.
#include <curl/curl.h>
#include <cstdlib>
#include <iostream>
#include <string>

static const char* kDefaultBase = ${cppString(s.baseUrl)};

static size_t writeToString(void* data, size_t size, size_t count, void* userp) {
    static_cast<std::string*>(userp)->append(static_cast<char*>(data), size * count);
    return size * count;
}

// JSON forbids raw quotes and backslashes, so values are escaped on the way in.
static std::string jsonString(const std::string& value) {
    std::string out(1, '"');
    for (const char c : value) {
        if (c == '"' || c == '\\\\') out += '\\\\';
        out += (c == '\\n') ? ' ' : c;
    }
    return out + '"';
}

static std::string field(const std::string& body, const std::string& key) {
    size_t pos = body.find(key);
    if (pos == std::string::npos) return "";
    pos = body.find(':', pos + key.size());
    if (pos == std::string::npos) return "";
    while (++pos < body.size() && (body[pos] == ' ' || body[pos] == '\\t')) {}
    if (body[pos] == '"') {
        const size_t start = ++pos;
        while (pos < body.size() && body[pos] != '"') ++pos;
        return body.substr(start, pos - start);
    }
    return body.substr(pos, body.find_first_of(",}", pos) - pos);
}

static int request(CURL* curl, const std::string& url, const char* body, std::string& reply) {
    struct curl_slist* headers = curl_slist_append(nullptr, "Content-Type: application/json");
    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, writeToString);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &reply);
    if (body != nullptr) {
        curl_easy_setopt(curl, CURLOPT_POSTFIELDS, body);
        curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    }
    const CURLcode code = curl_easy_perform(curl);
    long status = 0;
    if (code == CURLE_OK) curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status);
    curl_slist_free_all(headers);
    if (code != CURLE_OK) { std::cerr << "request failed: " << curl_easy_strerror(code) << std::endl; return 1; }
    if (status != 200) { std::cerr << "HTTP " << status << ": " << reply << std::endl; return 1; }
    return 0;
}

int main() {
    curl_global_init(CURL_GLOBAL_DEFAULT);
    const char* env = std::getenv("ANIMFORGE_URL");
    const std::string base = (env != nullptr && *env != '\\0') ? env : kDefaultBase;
    const std::string scenePath = ${cppString(s.scenePath)};
    const std::string body = "{" + jsonString("scene_path") + ":" + jsonString(scenePath) + "," +
        jsonString("quality") + ":" + jsonString(${cppString(s.quality)}) + "," +
        jsonString("format") + ":" + jsonString(${cppString(s.format)}) + "," +
        jsonString("out") + ":" + jsonString(${cppString(s.out)}) + "}";
    CURL* curl = curl_easy_init();
    if (curl == nullptr) { std::cerr << "could not initialise libcurl" << std::endl; return 1; }
    std::string reply;
    int rc = request(curl, base + "/health", nullptr, reply);
    if (rc == 0) { reply.clear(); rc = request(curl, base + "/render", body.c_str(), reply); }
    curl_easy_cleanup(curl);
    curl_global_cleanup();
    if (rc != 0) return rc;
    const std::string path = field(reply, "path");
    if (path.empty()) { std::cerr << "no path in response: " << reply << std::endl; return 1; }
    std::cout << "wrote " << path << " (" << field(reply, "bytes") << " bytes)" << std::endl;
    return 0;
}`;
  },

  snippet(opts) {
    const s = settings(opts);
    const body = JSON.stringify({
      scene_path: s.scenePath,
      quality: s.quality,
      format: s.format,
      out: s.out,
    });
    return `std::string response;
CURL* curl = curl_easy_init();
struct curl_slist* headers = curl_slist_append(nullptr, "Content-Type: application/json");
curl_easy_setopt(curl, CURLOPT_URL, (std::string(${cppString(s.baseUrl)}) + "/render").c_str());
curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
curl_easy_setopt(curl, CURLOPT_POSTFIELDS, ${cppString(body)});
curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, +[](void* p, size_t s, size_t n, void* u) {
    static_cast<std::string*>(u)->append(static_cast<char*>(p), s * n); return s * n; });
curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response);
const CURLcode code = curl_easy_perform(curl);
curl_slist_free_all(headers);
curl_easy_cleanup(curl);
if (code != CURLE_OK) { std::cerr << curl_easy_strerror(code) << std::endl; return 1; }
std::cout << response << std::endl;`;
  },
};
