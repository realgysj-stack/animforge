// Zig language module: emits a runnable Zig program that drives the AnimForge
// REST API through std.http.Client. `String.raw` keeps the generated source
// readable: Zig's formatting needs doubled braces, and those backslashes must
// reach the generated file untouched instead of becoming JavaScript escapes.

const DEFAULT_BASE_URL = 'http://localhost:8770';
const DEFAULT_SCENE = 'examples/scenes/bars.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function value(opts, key, fallback) {
  const raw = opts && opts[key];
  return typeof raw === 'string' && raw.trim() ? raw : fallback;
}

// JSON string escapes are a valid subset of Zig's string escapes for the
// plain paths and format names we interpolate here.
function zig(text) {
  return JSON.stringify(String(text));
}

function defaults(opts) {
  return {
    baseUrl: value(opts, 'baseUrl', DEFAULT_BASE_URL),
    scenePath: value(opts, 'scenePath', DEFAULT_SCENE),
    quality: value(opts, 'quality', DEFAULT_QUALITY),
    format: value(opts, 'format', DEFAULT_FORMAT),
    out: value(opts, 'out', DEFAULT_OUT)
  };
}

function client(opts) {
  const o = defaults(opts);
  return String.raw`// AnimForge REST client for Zig 0.12+ (std.http.Client, standard library only).
// Build: zig build-exe client.zig
// Run:   ./client [scene.json] [quality] [format] [out]; ANIMFORGE_URL overrides the default address.
const std = @import("std");

const fallback_url = ${zig(o.baseUrl)};
const fallback_scene = ${zig(o.scenePath)};
const fallback_quality = ${zig(o.quality)};
const fallback_format = ${zig(o.format)};
const fallback_out = ${zig(o.out)};

pub fn main() !void {
    const allocator = std.heap.page_allocator;
    const args = try std.process.argsAlloc(allocator);
    defer std.process.argsFree(allocator, args);
    const scene_path = if (args.len > 1) args[1] else fallback_scene;
    const quality = if (args.len > 2) args[2] else fallback_quality;
    const format = if (args.len > 3) args[3] else fallback_format;
    const out = if (args.len > 4) args[4] else fallback_out;
    const base_url = std.process.getEnvVarOwned(allocator, "ANIMFORGE_URL") catch
        try allocator.dupe(u8, fallback_url);
    defer allocator.free(base_url);
    const payload = try std.fmt.allocPrint(allocator,
        "{{\"scene_path\":\"{s}\",\"quality\":\"{s}\",\"format\":\"{s}\",\"out\":\"{s}\"}}",
        .{ scene_path, quality, format, out });
    defer allocator.free(payload);

    var client = std.http.Client{ .allocator = allocator };
    defer client.deinit();
    const health_url = try std.fmt.allocPrint(allocator, "{s}/health", .{base_url});
    defer allocator.free(health_url);
    allocator.free(try call(allocator, &client, .GET, health_url, null));

    const render_url = try std.fmt.allocPrint(allocator, "{s}/render", .{base_url});
    defer allocator.free(render_url);
    const reply = try call(allocator, &client, .POST, render_url, payload);
    defer allocator.free(reply);

    const path = field(reply, "path") orelse return error.MissingPath;
    const bytes = field(reply, "bytes") orelse return error.MissingBytes;
    std.debug.print("rendered {s} ({s} bytes)\n", .{ path, bytes });
}

fn call(allocator: std.mem.Allocator, client: *std.http.Client, method: std.http.Method, url: []const u8, payload: ?[]const u8) ![]u8 {
    const uri = try std.Uri.parse(url);
    var header_buffer: [16 * 1024]u8 = undefined;
    var req = try client.open(method, uri, .{
        .server_header_buffer = &header_buffer,
        .extra_headers = &.{.{ .name = "content-type", .value = "application/json" }},
    });
    defer req.deinit();
    if (payload) |data| req.transfer_encoding = .{ .content_length = data.len };
    try req.send();
    if (payload) |data| try req.writer().writeAll(data);
    try req.finish();
    try req.wait();
    const body = try req.reader().readAllAlloc(allocator, 8 * 1024 * 1024);
    errdefer allocator.free(body);
    if (req.response.status != .ok) {
        std.debug.print("{s} returned HTTP {d}: {s}\n", .{ url, @intFromEnum(req.response.status), body });
        return error.RequestFailed;
    }
    return body;
}

// Minimal scan for one top-level field: enough for {"path":"x","bytes":1}.
fn field(body: []const u8, key: []const u8) ?[]const u8 {
    var needle_buffer: [64]u8 = undefined;
    const needle = std.fmt.bufPrint(&needle_buffer, "\"{s}\":", .{key}) catch return null;
    var index = (std.mem.indexOf(u8, body, needle) orelse return null) + needle.len;
    while (index < body.len and body[index] == ' ') index += 1;
    if (index < body.len and body[index] == '"') {
        const start = index + 1;
        const end = std.mem.indexOfScalarPos(u8, body, start, '"') orelse return null;
        return body[start..end];
    }
    const start = index;
    while (index < body.len and (std.ascii.isDigit(body[index]) or body[index] == '.' or body[index] == '-')) index += 1;
    return if (index > start) body[start..index] else null;
}
`;
}

function snippet(opts) {
  const o = defaults(opts);
  return String.raw`const payload = try std.fmt.allocPrint(allocator,
    "{{\"scene_path\":\"{s}\",\"quality\":\"{s}\",\"format\":\"{s}\",\"out\":\"{s}\"}}",
    .{ ${zig(o.scenePath)}, ${zig(o.quality)}, ${zig(o.format)}, ${zig(o.out)} });
var client = std.http.Client{ .allocator = allocator };
defer client.deinit();
const uri = try std.Uri.parse(${zig(o.baseUrl + '/render')});
var header_buffer: [16 * 1024]u8 = undefined;
var req = try client.open(.POST, uri, .{ .server_header_buffer = &header_buffer });
defer req.deinit();
req.transfer_encoding = .{ .content_length = payload.len };
try req.send();
try req.writer().writeAll(payload);
try req.finish();
try req.wait();
if (req.response.status != .ok) return error.RenderFailed;
`;
}

export default {
  id: 'zig',
  label: 'Zig',
  ext: 'zig',
  family: 'systems',
  client,
  snippet
};
