import {
  ClampToEdgeWrapping, DataArrayTexture, DataUtils, FloatType, HalfFloatType, LinearFilter, Matrix3, NearestFilter, RGFormat, RGBAFormat,
  SRGBColorSpace, Texture, UnsignedByteType, type BufferAttribute, type InterleavedBufferAttribute,
} from "three/webgpu";
import { SurfaceTexture as SurfaceSource, type Attribute, type Pixels, type TextureSource } from "../gpu/types.js";

/** A live, top-left-origin Proscenium surface rendered in the same GPU viewport. */
export class SurfaceTexture extends Texture {
  readonly sourceSlot: SurfaceSource;

  constructor(slot: number | SurfaceSource) {
    super({ width: 1, height: 1 });
    this.sourceSlot = typeof slot === "number" ? new SurfaceSource(slot) : slot;
    if (!Number.isInteger(this.sourceSlot.surface) || this.sourceSlot.surface <= 0 ||
        this.sourceSlot.surface > 0xffffffff) throw new RangeError("Expected a positive 32-bit surface slot");
    this.colorSpace = SRGBColorSpace;
    this.flipY = false;
    this.repeat.y = -1;
    this.offset.y = 1;
    this.generateMipmaps = false;
    this.minFilter = LinearFilter;
    this.needsUpdate = true;
  }

  override clone(): this {
    return new SurfaceTexture(this.sourceSlot).copy(this) as this;
  }
}

type ArrayAttribute = BufferAttribute | InterleavedBufferAttribute;

/** The packet encoder uses typed-array identity. Keep one immutable snapshot
 * per Three.js resource version so reuse and .needsUpdate both work. */
export class Resources {
  private readonly attributes = new WeakMap<ArrayAttribute, { version: number; value: Attribute }>();
  private readonly indices = new WeakMap<BufferAttribute, { version: number; value: Uint16Array | Uint32Array }>();
  private readonly pixels = new WeakMap<Texture["source"], { version: number; value: Pixels }>();
  private readonly uvs = new WeakMap<Attribute, WeakMap<SurfaceTexture, { matrix: Matrix3; value: Attribute }>>();

  attribute(source: ArrayAttribute): Attribute {
    const size = source.itemSize;
    const storage = "data" in source ? source.data : source;
    const saved = this.attributes.get(source);
    if (saved?.version === storage.version) return saved.value;
    if (size !== 1 && size !== 2 && size !== 3 && size !== 4) {
      throw new Error("Proscenium requires attributes with one to four components");
    }
    const data = new Float32Array(size * source.count);
    if (!("data" in source) && source.array instanceof Float32Array) {
      data.set(source.array);
    } else if ("isFloat16BufferAttribute" in source) {
      // r187's getComponent() returns the raw binary16 bit pattern.
      for (let i = 0; i < data.length; ++i) data[i] = DataUtils.fromHalfFloat(source.array[i]);
    } else {
      // r187 also represents each column of an instance matrix as an
      // interleaved view over a BufferAttribute (itemSize, no stride).
      const column = "data" in source && "itemSize" in storage;
      const array = column ? storage : source;
      const offset = column ? source.offset : 0;
      for (let i = 0; i < source.count; i++) {
        for (let j = 0; j < size; j++) data[i * size + j] = array.getComponent(i, offset + j);
      }
    }
    const divisor = "meshPerAttribute" in storage ? Number(storage.meshPerAttribute) : 0;
    const value: Attribute = { size, data, divisor };
    this.attributes.set(source, { version: storage.version, value });
    return value;
  }

  index(source: BufferAttribute | null) {
    if (!source) return undefined;
    const saved = this.indices.get(source);
    if (saved?.version === source.version) return saved.value;
    const { array } = source;
    if (!(array instanceof Uint16Array || array instanceof Uint32Array)) {
      throw new Error("Proscenium requires 16- or 32-bit indices");
    }
    const value = array.slice();
    this.indices.set(source, { version: source.version, value });
    return value;
  }

  texture(texture: Texture): TextureSource {
    if (texture instanceof SurfaceTexture) return texture.sourceSlot;
    if (!texture.image) throw new Error("Expected initialized texture data");
    const { data, width, height, depth } = texture.image as { data?: unknown; width: number; height: number; depth: number };
    if (texture.wrapS !== ClampToEdgeWrapping || texture.wrapT !== ClampToEdgeWrapping || texture.flipY) {
      throw new Error("Proscenium data textures require clamp-to-edge and flipY=false");
    }
    const rgba = texture.type === UnsignedByteType && texture.format === RGBAFormat && data instanceof Uint8Array;
    const rg = texture.type === HalfFloatType && texture.format === RGFormat && data instanceof Uint16Array;
    const layers = texture instanceof DataArrayTexture && texture.type === FloatType && texture.format === RGBAFormat &&
      texture.minFilter === NearestFilter && texture.magFilter === NearestFilter && data instanceof Float32Array;
    if (texture instanceof DataArrayTexture && !layers)
      throw new Error("Expected a nearest RGBA32F array texture");
    if (!layers && !rgba && !rg) throw new Error("Expected a surface or RGBA8 / RG16F data texture");

    // GLTFLoader clones textures for different UV channels. Their pixels
    // and update counter belong to the shared Source. Keep one snapshot
    // even for Node Buffers, whose slice() would alias the caller's bytes.
    const { source } = texture;
    const saved = this.pixels.get(source);
    if (saved?.version === source.version) return saved.value;
    const value: Pixels = layers ? { data: data.slice(), width, height, format: "rgba32f-array", layers: depth }
      : rgba ? { data: new Uint8Array(data), width, height }
      : { data: new Uint16Array(data), width, height, format: "rg16f" };
    this.pixels.set(source, { version: source.version, value });
    return value;
  }

  /** Match the same matrix the material applies when sampling the surface. */
  pickUV(source: Attribute, texture: SurfaceTexture): Attribute {
    const { matrix } = texture;
    let byTexture = this.uvs.get(source);
    if (!byTexture) this.uvs.set(source, byTexture = new WeakMap());
    const saved = byTexture.get(texture);
    if (saved?.matrix.equals(matrix)) return saved.value;
    const e = matrix.elements;
    const data = source.data.slice();
    for (let i = 0; i < data.length; i += 2) {
      const u = data[i], v = data[i + 1];
      data[i] = e[0] * u + e[3] * v + e[6];
      data[i + 1] = e[1] * u + e[4] * v + e[7];
    }
    const value: Attribute = { data, size: 2 };
    byTexture.set(texture, { matrix: matrix.clone(), value });
    return value;
  }
}
