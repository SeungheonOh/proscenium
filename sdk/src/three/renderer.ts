import {
  Backend, BackSide, CodeNode, Color, DirectRenderPipeline, DoubleSide, GLSLNodeBuilder, LessEqualDepth,
  Matrix4, NoBlending, NormalBlending, Renderer, SRGBColorSpace, StandardNodeLibrary, WebGLCoordinateSystem,
  type BufferAttribute, type Camera, type InterleavedBufferAttribute, type Material, type Mesh,
  type Object3D, type Texture,
} from "three/webgpu";
import { DECODE_SRGB } from "../color-shader.js";
import type { Draw, GpuFrame, Pick, TextureSource } from "../gpu/types.js";
import { Resources, SurfaceTexture } from "./resources.js";

export interface RendererOptions {
  width: number;
  height: number;
  submit(frame: GpuFrame): void;
  /** Opt an ordinary mesh into native hit testing. */
  pickId?: (object: Object3D) => number | undefined;
}

// r187 publishes Backend but leaves most of the backend hook signatures out
// of @types/three. Keep this small structural contract here at the boundary.
interface RenderContext {
  width: number;
  height: number;
  clearColorValue: { r: number; g: number; b: number; a: number };
  renderTarget: object | null;
  viewport: boolean;
  scissor: boolean;
}

interface Pipeline {
  vertex: string;
  fragment: string;
  position: number;
  uv: number;
}

type UniformBinding = { isUniformBuffer: true; buffer: ArrayBufferView; isSampledTexture?: false };
type Binding = { name: string } & (
  | UniformBinding
  | { isSampledTexture: true; texture: Texture; isUniformBuffer?: false }
  | { isUniformBuffer?: false; isSampledTexture?: false }
);

interface RenderObject {
  object: Mesh;
  camera: Camera;
  material: Material & { map?: Texture; wireframe?: boolean; isShaderMaterial?: boolean };
  pipeline: object;
  getAttributes(): (BufferAttribute | InterleavedBufferAttribute)[];
  getIndex(): BufferAttribute | null;
  getDrawParameters(): { vertexCount: number; firstVertex: number; instanceCount: number } | null;
  getBindings(): { bindings: Binding[] }[];
  getNodeBuilderState(): { vertexShader: string; fragmentShader: string; nodeAttributes: { name: string }[] };
}

// Native surfaces store premultiplied sRGB. Three's lighting expects
// straight linear values. The same Three pipeline can be shared by maps
// with different encodings, so choose the conversion per binding.
const sample = new CodeNode(`${DECODE_SRGB}
vec4 stage_sample(vec4 c, float encoding) {
  if (encoding > 1.5 && c.a > 0.0) c.rgb /= c.a;
  if (encoding > 0.5) c.rgb = decode_srgb(c.rgb);
  return c;
}`);

type TextureArgs = [texture: Texture | null, property: string, ...coordinates: unknown[]];
const Builder = GLSLNodeBuilder as new (object: Object3D, renderer: Renderer) => GLSLNodeBuilder & {
  generateTexture(...args: TextureArgs): string;
  generateTextureLevel(...args: TextureArgs): string;
  generateTextureBias(...args: TextureArgs): string;
  generateTextureGrad(...args: TextureArgs): string;
  generateTextureLoad(...args: TextureArgs): string;
};
class NativeBuilder extends Builder {
  private readonly encodings = new Map<string, CodeNode>();

  // Screen coordinates are top-left in TSL and bottom-left in GLES. The
  // texture matrix already carries row order for our data and UI textures.
  declare readonly currentNode?: { isViewportNode?: boolean };
  isFlipY() { return this.currentNode?.isViewportNode === true; }
  needsToWorkingColorSpace() { return false; }

  private decode([texture, property]: TextureArgs, snippet: string) {
    // Three also uses texelFetch for buffer emulation and linear morph data.
    if (!texture || "isDataArrayTexture" in texture) return snippet;
    const encoding = "stage_encoding_" + property;
    sample.build(this);
    let declaration = this.encodings.get(encoding);
    if (!declaration) {
      declaration = new CodeNode(`uniform float ${encoding};`);
      this.encodings.set(encoding, declaration);
    }
    declaration.build(this);
    return `stage_sample(${snippet}, ${encoding})`;
  }

  override generateTexture(...args: TextureArgs) { return this.decode(args, super.generateTexture(...args)); }
  override generateTextureLevel(...args: TextureArgs) { return this.decode(args, super.generateTextureLevel(...args)); }
  override generateTextureBias(...args: TextureArgs) { return this.decode(args, super.generateTextureBias(...args)); }
  override generateTextureGrad(...args: TextureArgs) { return this.decode(args, super.generateTextureGrad(...args)); }
  override generateTextureLoad(...args: TextureArgs) { return this.decode(args, super.generateTextureLoad(...args)); }
}

/** Three owns culling, material compilation, sorting, lighting, animation
 * and packing uniform groups. Translate its prepared draws to one snapshot. */
export class ProsceniumBackend extends Backend {
  readonly extensions = { has: () => false };
  readonly capabilities = {
    getMaxAnisotropy: () => 1,
    // ES 3.0 guarantees a 16 KiB uniform block. Three uses this to choose
    // the uniform-buffer path for skeletal animation.
    getUniformBufferLimit: () => 16 << 10,
  };
  clearColorSpace: string = SRGBColorSpace;
  // r187's Pipelines.isReady reads the prepared pipeline from Backend.data.
  // GPU linking and program lifetime belong to the compositor.
  declare private readonly data: WeakMap<object, { pipeline: Pipeline }>;
  private readonly resources = new Resources();
  private readonly blocks = new WeakMap<UniformBinding, Uint8Array>();
  private draws: Draw[] = [];

  constructor(private readonly options: RendererOptions) {
    // CanvasTarget needs dimensions and a style object. It never creates a
    // browser canvas or obtains a GL context in this backend.
    super({ canvas: { width: options.width, height: options.height, style: {} } as HTMLCanvasElement });
  }

  get coordinateSystem() { return WebGLCoordinateSystem; }
  createNodeBuilder(object: Object3D, renderer: Renderer): GLSLNodeBuilder {
    return new NativeBuilder(object, renderer);
  }
  getRenderCacheKey() { return ""; }
  needsRenderUpdate() { return false; }
  hasFeature() { return false; }

  // Three calls this hook when a block changes. Snapshot it once so that
  // shared groups and unchanged draws can reuse the same immutable bytes.
  updateBinding(binding: UniformBinding) {
    const { buffer, byteOffset, byteLength } = binding.buffer;
    const bytes = new Uint8Array(buffer, byteOffset, byteLength).slice();
    this.blocks.set(binding, bytes);
    return bytes;
  }

  destroyUniformBuffer(binding: UniformBinding) { this.blocks.delete(binding); }

  createRenderPipeline(ro: RenderObject) {
    const { vertexShader: vertex, fragmentShader: fragment, nodeAttributes } = ro.getNodeBuilderState();
    const position = nodeAttributes.findIndex(a => a.name === "position");
    const uv = nodeAttributes.findIndex(a => a.name === "uv");
    this.data.set(ro.pipeline, { pipeline: { vertex, fragment, position, uv } });
  }

  beginRender(context: RenderContext) {
    if (context.renderTarget || context.viewport || context.scissor) {
      throw new Error("ProsceniumRenderer requires the full viewport and its default target");
    }
    this.draws.length = 0;
  }

  draw(ro: RenderObject, info: { update(object: Object3D, count: number, instances: number): void }) {
    const params = ro.getDrawParameters();
    if (!params || !params.vertexCount || !params.instanceCount) return;
    const { object, material, camera } = ro;
    if (!object.isMesh || material.isShaderMaterial || material.wireframe || material.stencilWrite || !material.colorWrite ||
        (material.depthTest && material.depthFunc !== LessEqualDepth) ||
        (material.blending !== NormalBlending && material.blending !== NoBlending)) {
      throw new Error("ProsceniumRenderer requires solid triangle meshes with standard depth and blending");
    }
    const { vertex, fragment, position, uv } = this.data.get(ro.pipeline)!.pipeline;
    const attributes = ro.getAttributes().map(a => this.resources.attribute(a));
    const blocks: Record<string, ArrayBufferView> = {};
    const textures: Record<string, TextureSource> = {};
    const uniforms: Record<string, number> = {};
    for (const group of ro.getBindings()) {
      for (const binding of group.bindings) {
        if (binding.isUniformBuffer) {
          blocks[binding.name] = this.blocks.get(binding) ?? this.updateBinding(binding);
        } else if (binding.isSampledTexture) {
          const { texture } = binding;
          textures[binding.name] = this.resources.texture(texture);
          uniforms["stage_encoding_" + binding.name] = texture instanceof SurfaceTexture
            ? 2 : texture.colorSpace === SRGBColorSpace ? 1 : 0;
        } else {
          throw new Error("Unsupported Three.js binding: " + binding.name);
        }
      }
    }

    let pick: Pick | undefined;
    const surface = material.map instanceof SurfaceTexture ? material.map : undefined;
    const id = object.userData.pickId ?? this.options.pickId?.(object);
    if ((surface || id !== undefined) && object.userData.pick !== false) {
      if (id !== undefined && (!Number.isInteger(id) || id <= 0 || id > 0xffffffff)) {
        throw new RangeError("Expected a positive 32-bit object pick ID");
      }
      if (position < 0 || attributes[position].size !== 3 || params.instanceCount > 1 ||
          "isInstancedMesh" in object || "isSkinnedMesh" in object) {
        throw new Error("Picking requires a single mesh with position.xyz");
      }
      const clip = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
        .multiply(object.matrixWorld);
      pick = { position, matrix: clip.elements, id };
      if (surface) {
        if (uv < 0 || attributes[uv].size !== 2 || surface.channel !== 0) {
          throw new Error("Surface picking requires a two-component uv attribute");
        }
        pick.surface = surface.sourceSlot.surface;
        pick.uv = attributes.length;
        attributes.push(this.resources.pickUV(attributes[uv], surface));
      }
    }

    const reverse = (material.side === BackSide) !== (object.matrixWorld.determinant() < 0);
    const blend = material.transparent && material.blending === NormalBlending;
    this.draws.push({
      vertex, fragment, attributes,
      indices: this.resources.index(ro.getIndex()), first: params.firstVertex,
      count: params.vertexCount, instances: params.instanceCount, uniforms, blocks, textures, pick,
      cull: material.side === DoubleSide ? "none" : reverse ? "front" : "back",
      blend: blend ? material.premultipliedAlpha ? "premultiplied" : "alpha" : "none",
      depthTest: material.depthTest, depthWrite: material.depthWrite,
    });
    info.update(object, params.vertexCount, params.instanceCount);
  }

  finishRender(context: RenderContext) {
    const { width, height, clearColorValue: { r, g, b, a } } = context;
    const draws = this.draws;
    this.draws = [];
    // Background supplies premultiplied working-space values. A clear
    // bypasses the material shader's output conversion.
    const clear: [number, number, number, number] = [r, g, b, a];
    if (a > 0 && (r || g || b) && this.clearColorSpace === SRGBColorSpace) {
      const rgb = new Color(r / a, g / a, b / a).convertLinearToSRGB();
      clear[0] = rgb.r * a;
      clear[1] = rgb.g * a;
      clear[2] = rgb.b * a;
    }
    this.options.submit({ passes: [{ width, height, clear, draws }] });
  }
}

/** The director's render() call is the clock. Never start a browser timer. */
export class ProsceniumRenderer extends Renderer {
  declare backend: ProsceniumBackend;
  private readonly direct: DirectRenderPipeline;
  private rendering = false;
  private tick?: (time: number) => void;
  declare private readonly _animation: { setContext(clock: object): void };

  constructor(options: RendererOptions) {
    super(new ProsceniumBackend(options));
    this.library = new StandardNodeLibrary();
    this.direct = new DirectRenderPipeline(this);
  }

  override async init(): Promise<this> {
    await super.init();
    // Three r187 owns an Animation even for explicit rendering. Supply
    // frame callbacks only on submission so a static director can sleep.
    this._animation.setContext({
      requestAnimationFrame: (tick: (time: number) => void) => { this.tick = tick; return 1; },
      cancelAnimationFrame: () => { this.tick = undefined; },
    });
    return this;
  }

  override render(scene: Object3D, camera: Camera) {
    // DirectRenderPipeline calls back into the renderer after setting up
    // output color conversion inline. This keeps depth and picks in one pass.
    if (this.rendering) return super.render(scene, camera);
    this.rendering = true;
    this.backend.clearColorSpace = this.outputColorSpace;
    try {
      this.tick?.(performance.now());
      this.direct.render(scene, camera);
    } finally {
      this.rendering = false;
    }
  }

  override async setAnimationLoop(callback: Parameters<Renderer["setAnimationLoop"]>[0]) {
    if (callback) throw new Error("Call render() from the director's clock instead of starting a browser loop");
  }

  override async dispose() {
    this.direct.dispose();
    await super.dispose();
  }
}
