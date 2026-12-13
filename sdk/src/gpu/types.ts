/** One buffer per attribute. Data is uploaded once per typed array identity.
 * Treat arrays as immutable after submission. */
export interface Attribute {
  data: Float32Array;
  size: 1 | 2 | 3 | 4;
  divisor?: number;
}

/** Row zero is sampled at v = 0. RGBA32F arrays require gpu-array-v1,
 * use nearest filtering, and stack complete layers in increasing order. */
export type Pixels = { width: number; height: number } & (
  | { data: Uint8Array; format?: "rgba8" }
  | { data: Uint16Array; format: "rg16f" }
  | { data: Float32Array; format: "rgba32f-array"; layers: number }
);

/** The root of an ordinary UI tree, identified within this viewport. */
export class SurfaceTexture {
  constructor(readonly surface: number) {}
}

export type TextureSource = SurfaceTexture | Pixels | { pass: number };

/** Optional CPU pick geometry for the final pass. Uses the same indices and
 * draw range as the mesh. Supply column-major clipFromLocal and UVs whose
 * (0,0) addresses the top left of a surface. */
export interface Pick {
  position: number;
  matrix: ArrayLike<number>;
  uv?: number;
  surface?: number;
  /** For ordinary interactive objects, returned in stage events. */
  id?: number;
}

export interface Draw {
  vertex: string;
  fragment: string;
  /** Shader input locations, in order, starting at zero. */
  attributes: readonly Attribute[];
  indices?: Uint16Array | Uint32Array;
  first?: number;
  count?: number;
  instances?: number;
  /** Floats, vectors and column-major matrices. */
  uniforms?: Record<string, number | ArrayLike<number>>;
  /** Raw std140 block bytes. */
  blocks?: Record<string, ArrayBufferView>;
  textures?: Record<string, TextureSource>;
  depthTest?: boolean;
  depthWrite?: boolean;
  cull?: "none" | "back" | "front";
  blend?: "none" | "premultiplied" | "alpha" | "add";
  pick?: Pick;
}

export interface Pass {
  /** Physical resolution. The last pass becomes the viewport's content. */
  width: number;
  height: number;
  clear?: readonly [number, number, number, number];
  draws: readonly Draw[];
}

export interface GpuFrame { passes: readonly Pass[] }
