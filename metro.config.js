const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// The pet spotter's TensorFlow weight shards (.bin) ship inside the app's
// assets, so animal detection works fully offline — no model download needed.
config.resolver.assetExts.push("bin");

module.exports = config;
