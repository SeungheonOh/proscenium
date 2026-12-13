import { endianness } from "node:os";
import type { Draw, GpuFrame, Pixels } from "./types.js";

// See docs/GPU-PACKET.md and render/gpu.c. One binary snapshot per update.
// The resource table is local to this viewport and replaces the previous one.
const LIMIT = 64 << 20;
const MAGIC = 0x31555047; // GPU1
const CULL = ["none", "back", "front"];
const BLEND = ["none", "premultiplied", "alpha", "add"];

class Writer {
  buffer: Buffer;
  size = 0;

  constructor(capacity: number) { this.buffer = Buffer.allocUnsafe(capacity); }

  private reserve(length: number) {
    const start = this.size;
    this.size += length;
    if (this.size > LIMIT) throw new RangeError("GPU packet exceeds 64 MiB");
    if (this.size > this.buffer.length) {
      const next = Buffer.allocUnsafe(Math.min(LIMIT, Math.max(this.size, this.buffer.length * 2)));
      this.buffer.copy(next, 0, 0, start);
      this.buffer = next;
    }
    return start;
  }

  word(n: number) {
    if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError("Expected a GPU uint32");
    const offset = this.reserve(4);
    this.buffer.writeUInt32LE(n, offset);
  }

  scalar(n: number) {
    if (!Number.isFinite(Math.fround(n))) throw new RangeError("Expected a finite GPU float");
    const offset = this.reserve(4);
    this.buffer.writeFloatLE(n, offset);
  }

  floats(values: ArrayLike<number>, count: number) {
    if (values.length !== count) throw new RangeError(`Expected ${count} GPU scalar values`);
    const offset = this.reserve(count * 4);
    for (let i = 0; i < count; ++i) {
      if (!Number.isFinite(Math.fround(values[i]))) throw new RangeError("Expected a finite GPU float");
      this.buffer.writeFloatLE(values[i], offset + i * 4);
    }
  }

  blob(bytes: ArrayBufferView) {
    this.word(bytes.byteLength);
    const pad = (-bytes.byteLength) & 3;
    const offset = this.reserve(bytes.byteLength + pad);
    this.buffer.set(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), offset);
    if (pad) this.buffer.fill(0, offset + bytes.byteLength, this.size);
  }

  text(s: string, limit = 256) {
    if (!s || s.includes("\0")) throw new TypeError("Expected nonempty GPU source or binding name");
    const length = Buffer.byteLength(s);
    if (length >= limit) throw new RangeError("GPU source or binding name is too long");
    this.word(length + 1);
    // Write straight into the packet. A nul byte and up to three pad bytes
    // complete the final word, even for multibyte UTF-8 names.
    const offset = this.reserve((length + 4) & ~3);
    this.buffer.writeUInt32LE(0, this.size - 4);
    this.buffer.write(s, offset, length);
  }
}

type Resource = Float32Array | Uint16Array | Uint32Array | Pixels | { vertex: string; fragment: string };
type Identity = ArrayBufferView | string | number;
type Programs = Map<string, Map<string, number>>;

function extent(width: number, height: number) {
  if (!Number.isInteger(width) || width < 1 || width > 8192 ||
      !Number.isInteger(height) || height < 1 || height > 8192)
    throw new RangeError("Expected GPU dimensions from 1 to 8192");
}

function maxIndex(data: Uint16Array | Uint32Array, start: number, end: number) {
  let max = 0;
  for (let i = start; i < end; i++) if (data[i] > max) max = data[i];
  return max;
}

/** One per viewport and connection. Keep on the sending side of backpressure:
 * the next packet may refer to resources defined in the last delivered one. */
export class PacketEncoder {
  private previous = new Map<Identity, number>();
  private serial = 0;
  private programs: Programs = new Map();
  private nextProgramId = 0;
  private maxima = new WeakMap<ArrayBufferView, number>();

  private pixelIds = new WeakMap<ArrayBufferView, {
    id: number; width: number; height: number; format: string; layers: number; key: string;
  }>();
  private nextPixelId = 0;
  private capacity = 1024;

  private key(r: Resource, programs: Programs): Identity {
    if (ArrayBuffer.isView(r)) return r;
    // Keep sources separate. Joining large generated shaders on each draw
    // rebuilds and hashes the entire program even on an unchanged frame.
    if ("vertex" in r) {
      let fragments = programs.get(r.vertex);
      if (!fragments) programs.set(r.vertex, fragments = new Map());
      let id = fragments.get(r.fragment);
      if (id === undefined) {
        id = this.programs.get(r.vertex)?.get(r.fragment) ?? ++this.nextProgramId;
        fragments.set(r.fragment, id);
      }
      return id;
    }
    // Many materials bind the same atlas. Build its key once per image
    // layout while still distinguishing views of the same bytes.
    const saved = this.pixelIds.get(r.data);
    const { width, height, format = "rgba8" } = r;
    const layers = r.format === "rgba32f-array" ? r.layers : 1;
    if (saved && saved.width === width && saved.height === height &&
        saved.format === format && saved.layers === layers) return saved.key;
    const id = saved?.id ?? ++this.nextPixelId;
    const key = `${id}:${width}x${height}x${layers}:${format}`;
    this.pixelIds.set(r.data, { id, width, height, format, layers, key });
    return key;
  }

  reset() {
    this.previous.clear();
    this.programs.clear();
    this.maxima = new WeakMap();
    this.capacity = 1024;
    this.serial = 0;
  }

  encode(frame: GpuFrame, arrayTextures = false): Buffer {
    if (endianness() !== "LE") throw new Error("GPU packets require little-endian typed arrays");
    if (!frame.passes.length || frame.passes.length > 16)
      throw new RangeError("Expected 1 to 16 GPU passes");
    const w = new Writer(this.capacity);
    const programs: Programs = new Map();
    const resources: Resource[] = [];
    const current = new Map<Identity, number>();
    const resource = (r: Resource) => {
      const k = this.key(r, programs);
      let index = current.get(k);
      if (index === undefined) {
        index = resources.length;
        current.set(k, index);
        resources.push(r);
      }
      return index;
    };
    let pixels = 0, draws = 0;
    for (const pass of frame.passes) {
      extent(pass.width, pass.height);
      if ((pixels += pass.width * pass.height) > (16 << 20) || (draws += pass.draws.length) > 4096)
        throw new RangeError("GPU frame exceeds pixel or draw budget");
      for (const draw of pass.draws) {
        resource(draw);
        for (const attribute of draw.attributes) resource(attribute.data);
        if (draw.indices) resource(draw.indices);
        for (const texture of Object.values(draw.textures ?? {})) {
          if ("data" in texture) {
            if (texture.format === "rgba32f-array" && !arrayTextures)
              throw new Error("GPU array textures require gpu-array-v1");
            resource(texture);
          }
        }
      }
    }

    if (resources.length > 8192) throw new RangeError("Too many GPU resources");
    const serial = (this.serial + 1) >>> 0 || 1;
    w.word(MAGIC);
    w.word(serial);
    w.word(0); // patched below if a resource is borrowed
    w.word(resources.length);
    w.word(frame.passes.length);
    let resident = 0;
    // Map insertion order is the on-wire slot order. Avoid computing shader
    // and texture identities again for the resource declarations.
    for (const [key, index] of current) {
      const r = resources[index];
      const slot = this.previous.get(key);
      if (slot !== undefined) {
        w.buffer.writeUInt32LE(this.serial, 8);
        w.word(0);
        w.word(slot);
      } else if ("vertex" in r) {
        w.word(5);
        w.text(r.vertex, 1 << 20);
        w.text(r.fragment, 1 << 20);
      } else if ("data" in r) {
        extent(r.width, r.height);
        if (r.format === "rgba32f-array") {
          if (!(r.data instanceof Float32Array) || !Number.isInteger(r.layers) || r.layers < 1 || r.layers > 256 ||
              r.width * r.height * r.layers * 4 !== r.data.length)
            throw new RangeError("Expected 1 to 256 tightly packed RGBA32F layers");
          for (let i = 0; i < r.data.length; ++i) {
            if (!Number.isFinite(r.data[i])) throw new RangeError("Non-finite GPU texel");
          }
          w.word(7);
          w.word(r.width);
          w.word(r.height);
          w.word(r.layers);
        } else {
          if (r.format && r.format !== "rgba8" && r.format !== "rg16f")
            throw new RangeError("Unknown GPU pixel format");
          const half = r.format === "rg16f";
          if (!(r.data instanceof (half ? Uint16Array : Uint8Array)) || r.width * r.height * 4 !== r.data.byteLength)
            throw new RangeError("Expected tightly packed RGBA8 or RG16F pixels");
          w.word(half ? 6 : 4);
          w.word(r.width);
          w.word(r.height);
        }
        w.blob(r.data);
      } else {
        if (!(r instanceof Float32Array || r instanceof Uint16Array || r instanceof Uint32Array))
          throw new TypeError("Expected a Float32Array, Uint16Array or Uint32Array GPU buffer");
        if (!r.length) throw new RangeError("Expected a nonempty GPU buffer");
        if (r instanceof Float32Array) {
          for (let i = 0; i < r.length; i++) {
            if (!Number.isFinite(r[i])) throw new RangeError("Non-finite GPU attribute");
          }
        } else this.maxima.set(r, maxIndex(r, 0, r.length));
        w.word(r instanceof Float32Array ? 1 : r instanceof Uint16Array ? 2 : 3);
        w.blob(r);
      }
      resident += "vertex" in r ? Buffer.byteLength(r.vertex) + Buffer.byteLength(r.fragment) + 2 :
        "data" in r ? r.data.byteLength : r.byteLength;
      if (resident > LIMIT) throw new RangeError("GPU resources exceed 64 MiB");
    }
    const budget = { triangles: 0, picks: 0, surfaces: new Set<number>() };
    for (const [index, pass] of frame.passes.entries()) {
      w.word(pass.width);
      w.word(pass.height);
      w.floats(pass.clear ?? [0, 0, 0, 0], 4);
      w.word(pass.draws.length);
      for (const draw of pass.draws) {
        const count = validateRange(draw, this.maxima, budget, index, frame.passes.length);
        writeDraw(w, draw, resource, count);
      }
    }
    this.programs = programs;
    this.previous = current;
    this.serial = serial;
    // Learn the steady-state size without retaining a large initial asset upload.
    this.capacity = Math.max(1024, Math.min(1 << 20, w.size + (w.size >>> 3)));
    return w.buffer.subarray(0, w.size);
  }
}

function validateRange(draw: Draw, maxima: WeakMap<ArrayBufferView, number>,
  budget: { triangles: number; picks: number; surfaces: Set<number> }, pass: number, passes: number) {
  const { indices, attributes, first = 0, instances = 1, pick } = draw;
  const position = attributes.find(a => !a.divisor);
  const available = indices?.length ?? (position ? position.data.length / position.size : undefined);
  const count = draw.count ?? ((available ?? 0) - first);
  if (attributes.length > 16 || !Number.isInteger(first) || first < 0 ||
      !Number.isInteger(count) || count < 3 || count % 3 || first + count > (available ?? 0x7fffffff) ||
      !Number.isInteger(instances) || instances < 1 ||
      (budget.triangles += count / 3 * instances) > (16 << 20))
    throw new RangeError("Invalid GPU triangle range or instance count");
  if (indices && !(indices instanceof Uint16Array || indices instanceof Uint32Array))
    throw new TypeError("Expected Uint16Array or Uint32Array indices");
  let last = indices ? maxima.get(indices)! : first + count - 1;
  for (const { data, size, divisor = 0 } of attributes) {
    if (!(data instanceof Float32Array) || !(size >= 1 && size <= 4) || data.length % size)
      throw new RangeError("Invalid GPU attribute format");
    const length = data.length / size;
    if (indices && !divisor && last >= length) last = maxIndex(indices, first, first + count);
    if ((divisor ? Math.floor((instances - 1) / divisor) : last) >= length)
      throw new RangeError("GPU attribute index out of bounds");
  }
  for (const texture of Object.values(draw.textures ?? {})) {
    if ("pass" in texture && texture.pass >= pass) throw new RangeError("Expected an earlier GPU pass");
    if ("surface" in texture) budget.surfaces.add(texture.surface);
  }
  if (pick) {
    const xyz = attributes[pick.position];
    const uv = pick.uv === undefined ? undefined : attributes[pick.uv];
    if (pass + 1 !== passes || instances !== 1 || xyz?.size !== 3 || xyz.divisor ||
        (pick.surface !== undefined && pick.uv === undefined) ||
        (pick.uv !== undefined && (uv?.size !== 2 || uv.divisor)) ||
        (budget.picks += count / 3) > (256 << 10))
      throw new RangeError("Invalid GPU pick geometry or pick triangle budget");
    if (pick.surface !== undefined) budget.surfaces.add(pick.surface);
  }
  if (budget.surfaces.has(0) || budget.surfaces.size > 64)
    throw new RangeError("Expected at most 64 positive GPU surface IDs");
  return count;
}

function writeDraw(w: Writer, draw: Draw, resource: (r: Resource) => number, count: number) {
  const { indices, attributes, first = 0, instances = 1, pick } = draw;
  const uniforms = Object.keys(draw.uniforms ?? {});
  const blocks = Object.keys(draw.blocks ?? {});
  const textures = Object.keys(draw.textures ?? {});
  const cull = CULL.indexOf(draw.cull ?? "none");
  const blend = BLEND.indexOf(draw.blend ?? "none");
  if (cull < 0 || blend < 0) throw new RangeError("Unknown GPU culling or blending mode");
  const flags = cull | (blend << 2) | (draw.depthTest === false ? 0 : 16) |
    (draw.depthWrite === false ? 0 : 32) | (pick ? 64 : 0);
  if (uniforms.length > 256 || blocks.length > 12 || textures.length > 16)
    throw new RangeError("Too many GPU draw bindings");
  w.word(resource(draw));
  w.word(flags);
  w.word(first);
  w.word(count);
  w.word(instances);
  w.word(indices ? resource(indices) + 1 : 0);
  w.word(attributes.length);
  w.word(uniforms.length);
  w.word(blocks.length);
  w.word(textures.length);
  for (const a of attributes) {
    w.word(resource(a.data));
    w.word(a.size);
    w.word(a.divisor ?? 0);
  }
  for (const name of uniforms) {
    const value = draw.uniforms![name];
    w.text(name);
    if (typeof value === "number") {
      w.word(4);
      w.scalar(value);
    } else {
      if (![1, 2, 3, 4, 9, 16].includes(value.length)) throw new RangeError("Invalid GPU uniform width");
      w.word(value.length * 4);
      w.floats(value, value.length);
    }
  }
  for (const name of blocks) {
    const data = draw.blocks![name];
    w.text(name);
    if (!ArrayBuffer.isView(data)) throw new TypeError("Expected a std140 block view");
    if (!data.byteLength || data.byteLength % 4 || data.byteLength > 65536)
      throw new RangeError("Expected a nonempty aligned std140 block up to 64 KiB");
    w.blob(data);
  }
  for (const name of textures) {
    const src = draw.textures![name];
    w.text(name);
    if ("surface" in src) {
      w.word(0);
      w.word(src.surface);
    } else if ("pass" in src) {
      w.word(1);
      w.word(src.pass);
    } else {
      w.word(2);
      w.word(resource(src));
    }
  }
  if (pick) {
    w.word(pick.position);
    w.word(pick.uv === undefined ? 0 : pick.uv + 1);
    w.word(pick.surface ?? 0);
    w.word(pick.id ?? 0);
    w.floats(pick.matrix, 16);
  }
}
