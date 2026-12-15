/**
 * Metro treats .bin files as bundled assets (see metro.config.js), so a
 * require() on one returns an asset module id — the same thing require()
 * returns for an image. expo-asset turns that id into a local file.
 */
declare module "*.bin" {
  const assetModule: number;
  export default assetModule;
}
