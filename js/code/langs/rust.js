// Rust language module for the AnimForge code stage: generated REST client and a
// short render snippet. Sources are plain Rust with no crates.

const DEFAULT_BASE_URL = 'http://localhost:8770';
const DEFAULT_SCENE = 'examples/scenes/title_card.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function rustString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function buildClient(opts = {}) {
  const baseUrl = opts.baseUrl || DEFAULT_BASE_URL;
  const scenePath = opts.scenePath || DEFAULT_SCENE;
  const format = opts.format || DEFAULT_FORMAT;
  const quality = opts.quality || DEFAULT_QUALITY;
  const out = opts.out || DEFAULT_OUT;

  return `// AnimForge REST client in plain Rust, no crates.
//
// Rust has no HTTP client in std, so this shells out to "curl", which must be on
// PATH (present on macOS, most Linux distros and Windows 10+). It asks curl for the
// HTTP status via -w so a failure is reported instead of printed as an error page.
// Build and run: rustc client.rs -o client   (override the server with ANIMFORGE_URL)

use std::env;
use std::process::Command;

const DEFAULT_BASE_URL: &str = "${rustString(baseUrl)}";
const SCENE_PATH: &str = "${rustString(scenePath)}";
const QUALITY: &str = "${rustString(quality)}";
const FORMAT: &str = "${rustString(format)}";
const OUT: &str = "${rustString(out)}";

fn base_url() -> String {
    let raw = env::var("ANIMFORGE_URL").unwrap_or_else(|_| DEFAULT_BASE_URL.to_string());
    raw.trim_end_matches('/').to_string()
}

// Runs curl and returns (http status, response body); a non-zero exit is an error too.
fn curl(url: &str, extra: &[&str]) -> Result<(u16, String), String> {
    let mut args = vec!["-sS".to_string(), "-w".to_string(), "\\n%{http_code}".to_string()];
    args.extend(extra.iter().map(|arg| arg.to_string()));
    args.push(url.to_string());
    let output = Command::new("curl").args(&args).output().map_err(|err| {
        format!("cannot run curl (is it installed and on PATH?): {}", err)
    })?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("curl failed ({}): {}", output.status, stderr.trim()));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let (body, code) = text.rsplit_once('\\n')
        .ok_or_else(|| "curl returned no HTTP status line".to_string())?;
    let status = code.trim().parse::<u16>()
        .map_err(|_| format!("cannot read the HTTP status curl reported: {:?}", code.trim()))?;
    Ok((status, body.to_string()))
}

// Pulls a top-level scalar out of the flat JSON reply without a serde dependency.
fn field<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("\\"{}\\":", key);
    let rest = body.get(body.find(&needle)? + needle.len()..)?.trim_start();
    if let Some(quoted) = rest.strip_prefix('"') {
        return quoted.get(..quoted.find('"')?);
    }
    let end = rest.find(|c: char| c == ',' || c == '}').unwrap_or(rest.len());
    rest.get(..end).map(str::trim)
}

fn main() -> Result<(), String> {
    let base = base_url();

    let (health_status, health_body) = curl(&format!("{}/health", base), &[])?;
    if health_status != 200 {
        return Err(format!("health check failed: HTTP {} {}", health_status, health_body.trim()));
    }
    println!("server ok: {}", health_body.trim());

    let payload = format!(
        r#"{{"scene_path":"{}","quality":"{}","format":"{}","out":"{}"}}"#,
        SCENE_PATH, QUALITY, FORMAT, OUT
    );
    let (status, body) = curl(
        &format!("{}/render", base),
        &["-X", "POST", "-H", "Content-Type: application/json", "-d", payload.as_str()],
    )?;
    if !(200..300).contains(&status) {
        return Err(format!("render failed: HTTP {} {}", status, body.trim()));
    }
    let path = field(&body, "path").unwrap_or("<unknown>");
    let bytes = field(&body, "bytes").unwrap_or("0");
    println!("wrote {} ({} bytes)", path, bytes);
    Ok(())
}
`;
}

function buildSnippet(opts = {}) {
  const baseUrl = opts.baseUrl || DEFAULT_BASE_URL;
  const scenePath = opts.scenePath || DEFAULT_SCENE;
  const format = opts.format || DEFAULT_FORMAT;
  const quality = opts.quality || DEFAULT_QUALITY;
  const out = opts.out || DEFAULT_OUT;

  return `use std::process::Command;

fn main() {
    let body = r#"{"scene_path":"${rustString(scenePath)}","quality":"${rustString(quality)}","format":"${rustString(format)}","out":"${rustString(out)}"}"#;
    let result = Command::new("curl")
        .args(["-sS", "-X", "POST", "${rustString(baseUrl)}/render"])
        .args(["-H", "Content-Type: application/json", "-d", body])
        .output()
        .expect("curl must be on PATH");
    if !result.status.success() {
        panic!("render failed: {}", String::from_utf8_lossy(&result.stderr).trim());
    }
    println!("{}", String::from_utf8_lossy(&result.stdout));
}
`;
}

export default {
  id: 'rust',
  label: 'Rust',
  ext: 'rs',
  family: 'systems',
  client(opts) {
    return buildClient(opts);
  },
  snippet(opts) {
    return buildSnippet(opts);
  }
};
