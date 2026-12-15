// Type declarations for the tiny slice of jpeg-js we use. The package ships
// no types of its own; this keeps TypeScript (and VS Code) happy.
declare module "jpeg-js" {
  export interface RawImageData {
    width: number;
    height: number;
    /** Decoded pixels — RGBA, 4 bytes per pixel. */
    data: Uint8Array;
  }
  export function decode(
    data: Uint8Array,
    opts?: { useTArray?: boolean; maxMemoryUsageInMB?: number }
  ): RawImageData;
  const jpegJs: { decode: typeof decode };
  export default jpegJs;
}
