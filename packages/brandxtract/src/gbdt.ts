// Compact IEEE-754 float16 quantized GBDT binary format ("BXG1") & zero-alloc inference engine.
// Format (little-endian):
//   Header: "BXG1" (4B) + numModels (u8)
//   Per model:
//     nameLen (u8) + name (ASCII) + baseScore (f32) + numFeatures (u8) + numTrees (u16) + byteLen (u32)
//     followed by `numTrees` concatenated pre-order binary trees, each prefixed by treeByteLen (u16):
//       Internal node (5B): [featIdx: u8 (0..254), thresh: f16 (u16 LE), rightOffsetFromTreeStart: u16 LE]
//         (left child is always immediately next at pos + 5)
//       Leaf node (3B):     [0xFF: u8, value: f16 (u16 LE)]

export interface QuantizedModel {
  name: string;
  baseScore: number;
  numFeatures: number;
  numTrees: number;
  treeStarts: Uint32Array;
  data: Uint8Array;
}

export interface TreeNodeSpec {
  feature?: number; // undefined => leaf
  threshold?: number;
  left?: TreeNodeSpec;
  right?: TreeNodeSpec;
  value?: number; // leaf value
}

export interface ModelSpec {
  name: string;
  baseScore: number;
  numFeatures: number;
  trees: TreeNodeSpec[];
}

export function f16ToF32(h: number): number {
  const s = (h & 0x8000) >> 15;
  const e = (h & 0x7c00) >> 10;
  const f = h & 0x03ff;
  if (e === 0) {
    return (s ? -1 : 1) * Math.pow(2, -14) * (f / 1024);
  }
  if (e === 31) {
    return f ? NaN : (s ? -Infinity : Infinity);
  }
  return (s ? -1 : 1) * Math.pow(2, e - 15) * (1 + f / 1024);
}

const F32_BUF = new ArrayBuffer(4);
const F32_VIEW = new Float32Array(F32_BUF);
const U32_VIEW = new Uint32Array(F32_BUF);

export function f32ToF16(val: number): number {
  F32_VIEW[0] = val;
  const x = U32_VIEW[0];
  const sign = (x >> 16) & 0x8000;
  let exp = ((x >> 23) & 0xff) - 127 + 15;
  let frac = (x >> 13) & 0x03ff;
  const roundBit = (x >> 12) & 1;

  if (exp <= 0) {
    if (exp < -10) return sign;
    const m = (x & 0x007fffff) | 0x00800000;
    const shift = 14 - exp;
    return sign | ((m + (1 << (shift - 1))) >> shift);
  }
  if (exp >= 31) {
    return sign | 0x7c00;
  }
  frac += roundBit;
  if (frac === 0x0400) {
    frac = 0;
    exp++;
    if (exp >= 31) return sign | 0x7c00;
  }
  return sign | (exp << 10) | frac;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  if (!clean) return new Uint8Array(0);
  if (typeof atob === "function") {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  // Fallback (should not happen in Node 20+, Workers, or browsers)
  return Uint8Array.from(Buffer.from(clean, "base64"));
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === "function") {
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString("base64");
}

function readU16(buf: Uint8Array, off: number): number {
  return buf[off] | (buf[off + 1] << 8);
}

function readU32(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0;
}

export function decodeModelBundle(bytes: Uint8Array): Map<string, QuantizedModel> {
  const models = new Map<string, QuantizedModel>();
  if (bytes.length < 5) return models;
  if (bytes[0] !== 0x42 || bytes[1] !== 0x58 || bytes[2] !== 0x47 || bytes[3] !== 0x31) {
    throw new Error("brandxtract: invalid GBDT weights header (expected BXG1)");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numModels = bytes[4];
  let off = 5;

  for (let m = 0; m < numModels; m++) {
    const nameLen = bytes[off++];
    let name = "";
    for (let k = 0; k < nameLen; k++) name += String.fromCharCode(bytes[off++]);
    const baseScore = dv.getFloat32(off, true);
    off += 4;
    const numFeatures = bytes[off++];
    const numTrees = readU16(bytes, off);
    off += 2;
    const byteLen = readU32(bytes, off);
    off += 4;

    const data = bytes.subarray(off, off + byteLen);
    off += byteLen;

    const treeStarts = new Uint32Array(numTrees);
    let tOff = 0;
    for (let t = 0; t < numTrees; t++) {
      const treeLen = readU16(data, tOff);
      tOff += 2;
      treeStarts[t] = tOff;
      tOff += treeLen;
    }

    models.set(name, { name, baseScore, numFeatures, numTrees, treeStarts, data });
  }

  return models;
}

export function predictRaw(model: QuantizedModel, features: readonly number[]): number {
  let sum = model.baseScore;
  const { data, treeStarts, numTrees } = model;

  for (let t = 0; t < numTrees; t++) {
    const base = treeStarts[t];
    let pos = base;
    while (true) {
      const feat = data[pos];
      if (feat === 0xff) {
        sum += f16ToF32(data[pos + 1] | (data[pos + 2] << 8));
        break;
      }
      const thresh = f16ToF32(data[pos + 1] | (data[pos + 2] << 8));
      const v = feat < features.length ? features[feat] : 0;
      if (v <= thresh) {
        pos += 5; // left child immediately follows
      } else {
        pos = base + (data[pos + 3] | (data[pos + 4] << 8));
      }
    }
  }
  return sum;
}

export function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

export function predictProb(model: QuantizedModel, features: readonly number[]): number {
  return sigmoid(predictRaw(model, features));
}

// Pure-TS encoder (mirrors training/train_and_export.py byte-for-byte for tests & tooling).
export function encodeModelBundle(specs: ModelSpec[]): Uint8Array {
  const chunks: number[] = [0x42, 0x58, 0x47, 0x31, specs.length & 0xff];

  const pushU16 = (arr: number[], v: number) => {
    arr.push(v & 0xff, (v >> 8) & 0xff);
  };
  const pushU32 = (arr: number[], v: number) => {
    arr.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff);
  };

  for (const spec of specs) {
    chunks.push(spec.name.length & 0xff);
    for (let i = 0; i < spec.name.length; i++) chunks.push(spec.name.charCodeAt(i) & 0xff);
    F32_VIEW[0] = spec.baseScore;
    pushU32(chunks, U32_VIEW[0]);
    chunks.push(spec.numFeatures & 0xff);
    pushU16(chunks, spec.trees.length);

    const modelBytes: number[] = [];
    for (const root of spec.trees) {
      const treeBytes: number[] = [];
      const emit = (node: TreeNodeSpec) => {
        if (node.feature === undefined || !node.left || !node.right) {
          treeBytes.push(0xff);
          pushU16(treeBytes, f32ToF16(node.value ?? 0));
          return;
        }
        treeBytes.push(node.feature & 0xff);
        pushU16(treeBytes, f32ToF16(node.threshold ?? 0));
        const patchIdx = treeBytes.length;
        treeBytes.push(0, 0); // placeholder for rightOffsetFromTreeStart
        emit(node.left);
        const rightOffset = treeBytes.length;
        treeBytes[patchIdx] = rightOffset & 0xff;
        treeBytes[patchIdx + 1] = (rightOffset >> 8) & 0xff;
        emit(node.right);
      };
      emit(root);
      pushU16(modelBytes, treeBytes.length);
      for (let i = 0; i < treeBytes.length; i++) modelBytes.push(treeBytes[i]);
    }

    pushU32(chunks, modelBytes.length);
    for (let i = 0; i < modelBytes.length; i++) chunks.push(modelBytes[i]);
  }

  return new Uint8Array(chunks);
}
