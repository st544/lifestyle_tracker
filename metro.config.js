const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Keep Metro from crawling the web/ (Vite) and worker/ (Cloudflare Worker)
// folders at the repo root — neither is part of the Expo bundle.
//
// IMPORTANT: this must be anchored to the repo root. A naive /web[\/\\].*/
// pattern also matches "web" as a path SEGMENT deep inside node_modules
// (e.g. react-native-reanimated/src/layoutReanimation/web/...), which broke
// `expo export` — reanimated's AnimatedComponent.tsx couldn't resolve
// "../layoutReanimation/web" once that legitimate path got block-listed.
function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
const rootEscaped = escapeRegex(__dirname);
const SEP = '[\\\\/]'; // matches a literal backslash or forward slash

config.resolver.blockList = [
  new RegExp(`^${rootEscaped}${SEP}web${SEP}`),
  new RegExp(`^${rootEscaped}${SEP}worker${SEP}`),
];

module.exports = config;
