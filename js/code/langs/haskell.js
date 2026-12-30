// Haskell REST client generator for the AnimForge studio code panel.
// GHC ships no HTTP client, so the generated program shells out to curl and
// keeps the JSON handling to a few Text helpers.

const DEFAULT_BASE = 'http://localhost:8770';
const DEFAULT_SCENE = 'examples/scenes/bars.json';
const DEFAULT_FORMAT = 'mp4';
const DEFAULT_QUALITY = 'standard';
const DEFAULT_OUT = 'out/render.mp4';

function value(opts, key, fallback) {
  const raw = opts && opts[key];
  return typeof raw === 'string' && raw.trim() ? raw : fallback;
}

// Haskell double-quoted literals share JSON's escapes for the characters that
// appear in file paths, so one pass over these five is enough.
function hsString(text) {
  const escaped = String(text)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
  return '"' + escaped + '"';
}

function defaults(opts) {
  return {
    baseUrl: value(opts, 'baseUrl', DEFAULT_BASE),
    scenePath: value(opts, 'scenePath', DEFAULT_SCENE),
    quality: value(opts, 'quality', DEFAULT_QUALITY),
    format: value(opts, 'format', DEFAULT_FORMAT),
    out: value(opts, 'out', DEFAULT_OUT)
  };
}

// String.raw keeps the Haskell source readable here: every backslash below is
// a backslash in the emitted file, not a JavaScript escape.
function client(opts) {
  const o = defaults(opts);
  return String.raw`-- AnimForge REST client: GET /health, then POST /render, printing the output path and bytes.
-- HTTP shells out to curl via System.Process.readProcessWithExitCode, reading the status from -w output.
-- Install curl, then build with GHC: ghc client.hs -o client && ./client
-- Flags, all optional: --scene PATH (default ${o.scenePath}), --quality NAME (default ${o.quality}),
-- --format EXT (default ${o.format}), --out PATH (default ${o.out}); base URL from ANIMFORGE_URL else ${o.baseUrl}.
{-# LANGUAGE OverloadedStrings #-}
module Main (main) where

import Data.Text (Text)
import qualified Data.Text as T
import qualified Data.Text.IO as TIO
import System.Environment (getArgs, lookupEnv)
import System.Exit (ExitCode (..), exitFailure)
import System.IO (stderr)
import System.Process (readProcessWithExitCode)

data Options = Options { optBase, optScene, optQuality, optFormat, optOut :: Text }

parseArgs :: Text -> [String] -> Either Text Options
parseArgs base = go (Options base ${hsString(o.scenePath)} ${hsString(o.quality)} ${hsString(o.format)} ${hsString(o.out)})
  where
    go opts [] = Right opts
    go opts (flag : value : rest)
      | Just setter <- lookup flag setters = go (setter value opts) rest
      | otherwise = Left ("unknown flag " <> T.pack flag)
    go _ [flag] = Left ("missing value for " <> T.pack flag)
    setters = [("--scene", \v o -> o {optScene = T.pack v}), ("--quality", \v o -> o {optQuality = T.pack v})
              , ("--format", \v o -> o {optFormat = T.pack v}), ("--out", \v o -> o {optOut = T.pack v})]

request :: Text -> [String] -> IO (Either Text Text)
request url extra = do
  (code, out, err) <- readProcessWithExitCode "curl" (["-sS", "-w", "__STATUS__%{http_code}", T.unpack url] ++ extra) ""
  pure $ case code of
    ExitFailure n -> Left ("curl failed (" <> T.pack (show n) <> "): " <> T.strip (T.pack err))
    ExitSuccess -> case T.breakOn "__STATUS__" (T.pack out) of
      (body, rest)
        | not (T.null rest), [(status, _)] <- reads (T.unpack (T.takeWhile (/= '\n') (T.drop 10 rest))) ->
            if status >= 200 && status < 300 then Right body
              else Left ("HTTP " <> T.pack (show status) <> ": " <> T.strip body)
      _ -> Left "curl reported no usable HTTP status"

quote :: Text -> Text
quote value = "\"" <> T.replace "\n" "\\n" (T.replace "\"" "\\\"" (T.replace "\\" "\\\\" value)) <> "\""

renderBody :: Options -> Text
renderBody opts = "{\"scene_path\":" <> quote (optScene opts) <> ",\"quality\":" <> quote (optQuality opts)
  <> ",\"format\":" <> quote (optFormat opts) <> ",\"out\":" <> quote (optOut opts) <> "}"

stringField :: Text -> Text -> Maybe Text
stringField key body = case T.breakOn ("\"" <> key <> "\":\"") body of
  (_, rest) | not (T.null rest) -> Just (T.takeWhile (/= '"') (T.drop (T.length key + 5) rest))
  _ -> Nothing

numberField :: Text -> Text -> Maybe Text
numberField key body = case T.breakOn ("\"" <> key <> "\":") body of
  (_, rest) | not (T.null rest) -> Just (T.takeWhile (\c -> c >= '0' && c <= '9') (T.drop (T.length key + 4) rest))
  _ -> Nothing

summary :: Text -> Text
summary body = "rendered " <> maybe "(unknown path)" id (stringField "path" body)
  <> " (" <> maybe "0" id (numberField "bytes" body) <> " bytes)"

run :: Options -> IO (Either Text Text)
run opts = do
  health <- request (optBase opts <> "/health") []
  case health of
    Left message -> pure (Left ("health check failed: " <> message))
    Right _ -> fmap (fmap summary) (request (optBase opts <> "/render")
      ["-X", "POST", "-H", "Content-Type: application/json", "-d", T.unpack (renderBody opts)])

die :: Text -> IO a
die message = TIO.hPutStrLn stderr ("animforge: " <> message) >> exitFailure

main :: IO ()
main = do
  fromEnv <- lookupEnv "ANIMFORGE_URL"
  args <- getArgs
  case parseArgs (maybe ${hsString(o.baseUrl)} T.pack fromEnv) args of
    Left message -> die message
    Right opts -> run opts >>= either die TIO.putStrLn
`;
}

function snippet(opts) {
  const o = defaults(opts);
  // Split the JSON body at a comma so both halves fit in readable literals.
  const head = '{"scene_path":' + JSON.stringify(o.scenePath) + ',';
  const tail =
    '"quality":' + JSON.stringify(o.quality) +
    ',"format":' + JSON.stringify(o.format) +
    ',"out":' + JSON.stringify(o.out) + '}';
  return String.raw`-- POST /render through curl and hand back the raw response body.
postRender :: Text -> IO (Either Text Text)
postRender base = do
  let body = T.pack (${hsString(head)}
        <> ${hsString(tail)})
  (code, out, err) <- readProcessWithExitCode "curl"
    ["-sS", "-X", "POST", "-H", "Content-Type: application/json",
     "-d", T.unpack body, T.unpack base <> "/render"] ""
  pure $ case code of
    ExitFailure n -> Left ("curl failed (" <> T.pack (show n) <> "): " <> T.strip (T.pack err))
    ExitSuccess -> Right (T.pack out)
`;
}

export default {
  id: 'haskell',
  label: 'Haskell',
  ext: 'hs',
  family: 'functional',
  client,
  snippet
};
