/*
 * Browser-side replica of the Python API's read-only catalogue endpoints.
 *
 * Why: the studio is deployed to static hosting, so every GET /presets, /encoders,
 * /backends, /delivery, /tools and /schema loses its server. These objects let the
 * studio populate presets, format tables, delivery targets and schema help without a
 * network call, while staying byte-shaped like the responses produced by
 * src/animforge/server.py (which reads quality.QUALITY_PRESETS, exporters.encoder_report,
 * backends.available_backends, delivery.targets_json, tools.Registry.list and
 * scene.SCENE_SCHEMA). Field names, ordering and value types are copied, not invented.
 *
 * Deliberate differences, both reported to the reviewers:
 * 1. Encoder `available`/`detail` speak for this studio, not for a Python install. The
 *    native encoders need ffmpeg (mov, mp4, webm) or Pillow (apng, gif, png); none of
 *    that exists in a browser, so anything the page genuinely cannot produce says
 *    available: false with the reason. Formats the page really can produce stay true.
 * 2. Every encoder carries an extra `browser` block describing what a canvas plus
 *    MediaRecorder engine can actually emit. It exists so the UI never promises MP4,
 *    GIF or APNG in the browser. The static server payload has no such field.
 *
 * TOOLS mirrors the serialised tool descriptors only (name, description, inputSchema,
 * source). Handlers are Python callables and are not represented; the catalogue is
 * documentation for the API, not a way to run a tool.
 */

export const PRESETS = {
  presets: [
    {
      name: 'draft',
      scale: 0.5,
      aa: false,
      mb: 1,
      shutter: 0.5,
      description: 'Half-res, hard edges. Fast blocking pass.'
    },
    {
      name: 'high',
      scale: 1.0,
      aa: true,
      mb: 4,
      shutter: 0.5,
      description: 'Full res, AA, smooth motion blur.'
    },
    {
      name: 'preview',
      scale: 0.75,
      aa: true,
      mb: 1,
      shutter: 0.5,
      description: 'Three-quarter res with clean edges.'
    },
    {
      name: 'standard',
      scale: 1.0,
      aa: true,
      mb: 2,
      shutter: 0.5,
      description: 'Full res, AA, light motion blur. Default.'
    },
    {
      name: 'ultra',
      scale: 2.0,
      aa: true,
      mb: 8,
      shutter: 0.5,
      description: '2x supersampled, heavy motion blur. Slow, archival.'
    }
  ]
};

export const ENCODERS = {
  encoders: [
    {
      format: 'apng',
      available: false,
      detail: 'Animated PNG needs the server-side Pillow encoder; the browser has no APNG writer.',
      kind: 'image',
      description: 'Animated PNG via Pillow. Lossless, alpha-friendly.',
      browser: {
        supported: false,
        format: null,
        note: 'Canvas can save single still PNGs only, never an animated PNG stream.'
      }
    },
    {
      format: 'gif',
      available: false,
      detail: 'Animated GIF needs the server-side Pillow encoder and palette quantiser; the browser has neither.',
      kind: 'image',
      description: 'Animated GIF via Pillow palette quantisation.',
      browser: {
        supported: false,
        format: null,
        note: 'No in-browser GIF encoder exists here; use WebM or a PNG sequence instead.'
      }
    },
    {
      format: 'mov',
      available: false,
      detail: 'ProRes in QuickTime needs ffmpeg, which the browser cannot run.',
      kind: 'video',
      description: 'ProRes 422 HQ in QuickTime. Editing and archive master.',
      browser: {
        supported: false,
        format: null,
        note: 'No ProRes encoder is reachable from MediaRecorder or canvas.'
      }
    },
    {
      format: 'mp4',
      available: false,
      detail: 'H.264 in MP4 needs ffmpeg, which the browser cannot run.',
      kind: 'video',
      description: 'H.264 in MP4. Universal playback, small files.',
      browser: {
        supported: false,
        format: null,
        note: 'MediaRecorder records WebM here; H.264 muxing would need an ffmpeg-class encoder.'
      }
    },
    {
      format: 'png',
      available: true,
      detail: 'PNG frames come from canvas.toBlob in the browser; no Pillow needed.',
      kind: 'sequence',
      description: 'Numbered PNG frames in a directory. Compositing input.',
      browser: {
        supported: true,
        format: 'png-sequence',
        note: 'Every rendered frame is captured as PNG and offered as a numbered download; a still can be saved from the same capture.'
      }
    },
    {
      format: 'webm',
      available: true,
      detail: 'Recorded in-page with MediaRecorder; the Python encoder uses ffmpeg libvpx-vp9, which the browser cannot run.',
      kind: 'video',
      description: 'VP9 in WebM. Web-friendly, slower to encode.',
      browser: {
        supported: true,
        format: 'webm',
        note: 'MediaRecorder captures the canvas as VP8/VP9 WebM; exact codec support varies by browser.'
      }
    }
  ]
};

export const BACKENDS = {
  backends: [
    {
      name: 'cpu',
      available: true,
      detail: 'javascript (browser canvas engine)'
    },
    {
      name: 'gpu',
      available: false,
      detail: 'no GPU backend in a browser session (no CuPy or Torch); the in-page engine rasterises on the CPU'
    }
  ]
};

export const DELIVERY = {
  targets: [
    {
      id: 'archive',
      label: 'Archive',
      description: 'Supersampled master with heavy motion blur for future reuse.',
      format: 'mov',
      quality: 'ultra',
      max_width: 3840,
      max_fps: 60,
      crf: null,
      notes: [
        'Ultra supersamples 2x and is the slowest preset by a wide margin.',
        'Pair with a PNG sequence when the footage will be re-graded.'
      ]
    },
    {
      id: 'broadcast',
      label: 'Broadcast master',
      description: 'ProRes 422 HQ at full resolution for editing and grading.',
      format: 'mov',
      quality: 'high',
      max_width: 1920,
      max_fps: 60,
      crf: null,
      notes: [
        'ProRes is an intermediate: expect large files and no visible compression.',
        'Render at the delivery frame rate to avoid cadence conversion later.'
      ]
    },
    {
      id: 'email',
      label: 'Email',
      description: 'GIF fallback that renders inside email clients without plugins.',
      format: 'gif',
      quality: 'draft',
      max_width: 600,
      max_fps: 15,
      crf: null,
      notes: [
        'GIF has a 256-colour palette; flat colours survive, gradients band.',
        'Keep clips under about five seconds and 600px wide.'
      ]
    },
    {
      id: 'mobile',
      label: 'Mobile app',
      description: 'Small, loop-friendly file for bundled app assets.',
      format: 'mp4',
      quality: 'draft',
      max_width: 720,
      max_fps: 30,
      crf: 26,
      notes: [
        'Bundle size dominates here; draft quality is usually enough at 720p.',
        'Short loops compress better than long one-shot clips.'
      ]
    },
    {
      id: 'social',
      label: 'Social feed',
      description: 'Square-safe H.264 that survives re-encoding by social platforms.',
      format: 'mp4',
      quality: 'standard',
      max_width: 1080,
      max_fps: 30,
      crf: 23,
      notes: [
        'Platforms re-encode uploads, so ship a slightly higher bitrate than you need.',
        'Keep the first frame legible; it becomes the thumbnail on most feeds.'
      ]
    },
    {
      id: 'web',
      label: 'Web player',
      description: 'Balanced VP9 for inline playback on a marketing site.',
      format: 'webm',
      quality: 'preview',
      max_width: 1280,
      max_fps: 30,
      crf: 32,
      notes: [
        'WebM/VP9 plays in every current browser and keeps files small.',
        'Cap width at 1280 unless the layout is full-bleed.'
      ]
    }
  ]
};

export const TOOLS = {
  tools: [
    {
      name: 'compile_scene_graph',
      description: 'Compile a block graph into a scene without rendering it.',
      inputSchema: {
        type: 'object',
        properties: {
          graph: {
            type: 'object',
            description: 'Block graph JSON'
          }
        },
        required: ['graph']
      },
      source: 'builtin'
    },
    {
      name: 'describe_scene_schema',
      description: 'Describe the scene JSON schema.',
      inputSchema: {
        type: 'object',
        properties: {}
      },
      source: 'builtin'
    },
    {
      name: 'estimate_render',
      description: 'Estimate render cost for a scene. Accepts an inline scene object or a scene path.',
      inputSchema: {
        type: 'object',
        properties: {
          scene: {
            type: 'object',
            description: 'Inline scene JSON'
          },
          scene_path: {
            type: 'string'
          },
          quality: {
            type: 'string',
            enum: ['draft', 'high', 'preview', 'standard', 'ultra']
          },
          scale: {
            type: 'number'
          },
          mb: {
            type: 'integer'
          },
          fps: {
            type: 'number'
          },
          format: {
            type: 'string',
            enum: ['apng', 'gif', 'mov', 'mp4', 'png', 'webm']
          }
        },
        anyOf: [
          {
            required: ['scene']
          },
          {
            required: ['scene_path']
          }
        ]
      },
      source: 'builtin'
    },
    {
      name: 'list_backends',
      description: 'List compute backends and GPU availability.',
      inputSchema: {
        type: 'object',
        properties: {}
      },
      source: 'builtin'
    },
    {
      name: 'list_delivery_targets',
      description: 'List delivery targets for export.',
      inputSchema: {
        type: 'object',
        properties: {}
      },
      source: 'builtin'
    },
    {
      name: 'list_encoders',
      description: 'List export formats and their availability.',
      inputSchema: {
        type: 'object',
        properties: {}
      },
      source: 'builtin'
    },
    {
      name: 'list_quality_presets',
      description: 'List render quality presets.',
      inputSchema: {
        type: 'object',
        properties: {}
      },
      source: 'builtin'
    },
    {
      name: 'optimize_export',
      description: 'Recommend export settings for a delivery target and estimate their cost.',
      inputSchema: {
        type: 'object',
        properties: {
          scene: {
            type: 'object',
            description: 'Inline scene JSON'
          },
          scene_path: {
            type: 'string'
          },
          target: {
            type: 'string',
            description: 'Delivery target id (see list_delivery_targets)'
          },
          max_mb: {
            type: 'integer'
          },
          max_seconds: {
            type: 'number'
          },
          max_width: {
            type: 'integer'
          }
        },
        anyOf: [
          {
            required: ['scene']
          },
          {
            required: ['scene_path']
          }
        ]
      },
      source: 'builtin'
    },
    {
      name: 'polyglot_languages',
      description: 'List every supported language, which ones have runnable clients, and the model routing table.',
      inputSchema: {
        type: 'object',
        properties: {}
      },
      source: 'plugin'
    },
    {
      name: 'polyglot_route',
      description: 'Map an AI model or agent name to the programming language it writes best, with rationale.',
      inputSchema: {
        type: 'object',
        properties: {
          model: {
            type: 'string'
          }
        },
        required: ['model']
      },
      source: 'plugin'
    },
    {
      name: 'polyglot_snippet',
      description: 'Generate a complete runnable client for one language that renders a scene over REST.',
      inputSchema: {
        type: 'object',
        properties: {
          language: {
            type: 'string'
          },
          base_url: {
            type: 'string'
          },
          scene: {
            type: 'object'
          },
          scene_path: {
            type: 'string'
          },
          quality: {
            type: 'string'
          },
          format: {
            type: 'string'
          },
          out: {
            type: 'string'
          }
        }
      },
      source: 'plugin'
    },
    {
      name: 'render_animation',
      description: 'Render an animation scene to a file. Accepts an inline scene object or a scene path.',
      inputSchema: {
        type: 'object',
        properties: {
          scene: {
            type: 'object',
            description: 'Inline scene JSON'
          },
          scene_path: {
            type: 'string'
          },
          quality: {
            type: 'string',
            enum: ['draft', 'high', 'preview', 'standard', 'ultra']
          },
          backend: {
            type: 'string',
            enum: ['auto', 'cpu', 'gpu']
          },
          format: {
            type: 'string',
            enum: ['apng', 'gif', 'mov', 'mp4', 'png', 'webm']
          },
          out: {
            type: 'string'
          },
          fps: {
            type: 'number'
          },
          crf: {
            type: 'integer'
          },
          scale: {
            type: 'number'
          },
          mb: {
            type: 'integer'
          },
          jobs: {
            type: 'integer'
          }
        },
        anyOf: [
          {
            required: ['scene']
          },
          {
            required: ['scene_path']
          }
        ]
      },
      source: 'builtin'
    },
    {
      name: 'validate_scene',
      description: 'Validate a scene without rendering it.',
      inputSchema: {
        type: 'object',
        properties: {
          scene: {
            type: 'object'
          },
          scene_path: {
            type: 'string'
          }
        }
      },
      source: 'builtin'
    }
  ]
};

export const SCHEMA = {
  schema: {
    name: 'string (optional)',
    width: 'int, 8..8192 (default 1920)',
    height: 'int, 8..8192 (default 1080)',
    fps: 'number, 1..240 (default 30)',
    duration: 'seconds, 0 < d <= 3600 (default 3)',
    background: '[r,g,b] / [r,g,b,a] 0-255 or hex',
    layers: [
      {
        type: 'rect | ellipse | polygon | line',
        name: 'string (optional)',
        z: 'paint order, higher paints later',
        x: 'number, layer origin (animatable)',
        y: 'number, layer origin (animatable)',
        opacity: '0..1 (animatable)',
        rotation: 'degrees (animatable)',
        scale: 'polygon/line scale (animatable)',
        color: '[r,g,b,a] or hex (animatable)',
        rect: {
          w: 'number',
          h: 'number',
          radius: 'corner radius'
        },
        ellipse: {
          rx: 'number',
          ry: 'number'
        },
        polygon: {
          points: '[[x,y], ...] 3+ points, local space'
        },
        line: {
          x1: 'n',
          y1: 'n',
          x2: 'n',
          y2: 'n',
          width: 'stroke width'
        },
        tracks: {
          '<prop>': [
            {
              t: 'seconds',
              value: 'any',
              easing: 'easing name'
            }
          ]
        }
      }
    ],
    easings: [
      'back_out',
      'bounce_out',
      'cubic_in',
      'cubic_in_out',
      'cubic_out',
      'ease_in',
      'ease_in_out',
      'ease_out',
      'elastic_out',
      'expo_out',
      'linear',
      'smoothstep',
      'step'
    ]
  }
};

const ROUTES = new Map([
  ['/presets', PRESETS],
  ['/encoders', ENCODERS],
  ['/backends', BACKENDS],
  ['/delivery', DELIVERY],
  ['/tools', TOOLS],
  ['/schema', SCHEMA]
]);

/*
 * Server-shaped body for a GET path, or null when the path is not a static catalogue.
 * Each call returns a fresh deep copy so a caller that edits a result cannot corrupt
 * the shared constants or another caller's view, matching what a real fetch produces.
 */
export function catalogFor(path) {
  if (typeof path !== 'string') return null;
  const bare = path.split('?')[0].split('#')[0];
  const key = bare.length > 1 ? bare.replace(/\/+$/, '') : bare;
  const found = ROUTES.get(key);
  return found ? JSON.parse(JSON.stringify(found)) : null;
}
