import assert from "node:assert/strict";
import test from "node:test";
import {
  base64ToBytes,
  bytesToBase64,
  decodeModelBundle,
  encodeModelBundle,
  f16ToF32,
  f32ToF16,
  predictProb,
  predictRaw,
  type ModelSpec,
} from "../src/gbdt.ts";

test("float16 round-trip preserves precision across tree thresholds and leaves", () => {
  const vals = [0, 0.001, 0.25, 0.5, 1.0, -2.35, 12.75, -0.0625, 100.5];
  for (const v of vals) {
    const h = f32ToF16(v);
    const back = f16ToF32(h);
    assert.ok(Math.abs(back - v) <= Math.max(1e-3, Math.abs(v) * 0.002), `f16 mismatch for ${v}: got ${back}`);
  }
});

test("BXG1 binary bundle encodes, base64 round-trips, and evaluates trees exactly", () => {
  const spec: ModelSpec = {
    name: "color_primary",
    baseScore: -0.5,
    numFeatures: 4,
    trees: [
      {
        feature: 0,
        threshold: 0.5,
        left: { value: -0.25 },
        right: {
          feature: 2,
          threshold: 1.5,
          left: { value: 0.75 },
          right: { value: 1.5 },
        },
      },
      {
        feature: 1,
        threshold: 0.2,
        left: { value: 0.1 },
        right: { value: 0.6 },
      },
    ],
  };

  const bytes = encodeModelBundle([spec]);
  assert.ok(bytes.length <= 72, `expected tiny bundle, got ${bytes.length} bytes`);

  const b64 = bytesToBase64(bytes);
  const decoded = decodeModelBundle(base64ToBytes(b64));
  const model = decoded.get("color_primary");
  assert.ok(model);
  assert.equal(model.numTrees, 2);

  // Case 1: f[0]=0.2 <= 0.5 (-0.25), f[1]=0.1 <= 0.2 (+0.1) => -0.5 - 0.25 + 0.1 = -0.65
  assert.ok(Math.abs(predictRaw(model, [0.2, 0.1, 0, 0]) - -0.65) < 0.005);

  // Case 2: f[0]=0.8 > 0.5, f[2]=2.0 > 1.5 (+1.5), f[1]=0.5 > 0.2 (+0.6) => -0.5 + 1.5 + 0.6 = +1.6
  const rawHigh = predictRaw(model, [0.8, 0.5, 2.0, 0]);
  assert.ok(Math.abs(rawHigh - 1.6) < 0.005);
  assert.ok(predictProb(model, [0.8, 0.5, 2.0, 0]) > 0.82);
});
