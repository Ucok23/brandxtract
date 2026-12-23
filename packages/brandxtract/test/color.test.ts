import assert from "node:assert/strict";
import test from "node:test";
import {
  contrastRatio,
  lookupTailwindColor,
  oklabDeltaE,
  parseCssColor,
  rgbToOklab,
  rgbToOklch,
} from "../src/color.ts";

test("parseCssColor handles hex, rgb, hsl, oklch, named, and transparent", () => {
  assert.equal(parseCssColor("#f50")?.hex, "#ff5500");
  assert.equal(parseCssColor("#2563EB")?.hex, "#2563eb");
  assert.equal(parseCssColor("#2563ebff")?.hex, "#2563eb");
  assert.equal(parseCssColor("#2563eb00"), null); // fully transparent skipped
  assert.equal(parseCssColor("rgb(15, 23, 42)")?.hex, "#0f172a");
  assert.equal(parseCssColor("rgb(255 90 31 / 0.9)")?.hex, "#ff5a1f");
  assert.equal(parseCssColor("hsl(221, 83%, 53%)")?.hex, "#2463eb");
  assert.equal(parseCssColor("white")?.hex, "#ffffff");
  assert.equal(parseCssColor("transparent"), null);

  const ok = parseCssColor("oklch(0.62 0.21 260)");
  assert.ok(ok, "oklch parses");
  assert.ok(ok.b > ok.r, "blue hue has higher B than R");
});

test("lookupTailwindColor handles palette and arbitrary hex", () => {
  assert.equal(lookupTailwindColor("indigo-600")?.hex, "#4f46e5");
  assert.equal(lookupTailwindColor("slate-950/90")?.hex, "#020617");
  assert.equal(lookupTailwindColor("[#ff5a1f]")?.hex, "#ff5a1f");
  assert.equal(lookupTailwindColor("nonexistent-500"), null);
});

test("OKLab Delta-E and WCAG contrast are perceptually sane", () => {
  const a = rgbToOklab(37, 99, 235); // #2563eb
  const b = rgbToOklab(36, 98, 234); // near-identical blue
  const c = rgbToOklab(239, 68, 68); // red
  assert.ok(oklabDeltaE(a, b) < 0.01);
  assert.ok(oklabDeltaE(a, c) > 0.25);

  const lch = rgbToOklch(37, 99, 235);
  assert.ok(lch.L > 0.45 && lch.L < 0.65);
  assert.ok(lch.C > 0.15);

  assert.ok(Math.abs(contrastRatio([0, 0, 0], [255, 255, 255]) - 21) < 0.05);
  assert.ok(Math.abs(contrastRatio([128, 128, 128], [128, 128, 128]) - 1) < 0.01);
});
