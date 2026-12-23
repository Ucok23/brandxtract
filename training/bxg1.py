"""Pure-Python BXG1 binary encoder/decoder matching packages/brandxtract/src/gbdt.ts byte-for-byte.

Supports converting LightGBM `dump_model()` JSON dicts (or generic tree dicts) into compact
IEEE-754 float16 quantized binary weights and emitting `packages/brandxtract/src/weights.ts`.
"""

from __future__ import annotations

import base64
import datetime as dt
import math
import struct
from pathlib import Path
from typing import Any


def f32_to_f16_bits(val: float) -> int:
    """Pack a Python float into IEEE-754 binary16 uint16."""
    clamped = max(-65504.0, min(65504.0, float(val)))
    return struct.unpack("<H", struct.pack("<e", clamped))[0]


def f16_bits_to_f32(bits: int) -> float:
    return float(struct.unpack("<e", struct.pack("<H", bits & 0xFFFF))[0])


def hex_to_oklab(hex_str: str) -> tuple[float, float, float]:
    h = hex_str.lstrip("#")
    r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0

    def lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    rl, gl, bl = lin(r), lin(g), lin(b)
    l = math.cbrt(0.4122214708 * rl + 0.5363325363 * gl + 0.0514459929 * bl)
    m = math.cbrt(0.2119034982 * rl + 0.6806995451 * gl + 0.1073969566 * bl)
    s = math.cbrt(0.0883024619 * rl + 0.2817188376 * gl + 0.6299787005 * bl)
    return (
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    )


def oklab_delta_e(h1: str, h2: str) -> float:
    a, b = hex_to_oklab(h1), hex_to_oklab(h2)
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def lgb_tree_to_spec(node: dict[str, Any]) -> dict[str, Any]:
    """Convert one LightGBM `tree_structure` node into our unified TreeNodeSpec."""
    if "leaf_value" in node:
        return {"value": float(node["leaf_value"])}
    return {
        "feature": int(node["split_feature"]),
        "threshold": float(node["threshold"]),
        "left": lgb_tree_to_spec(node["left_child"]),
        "right": lgb_tree_to_spec(node["right_child"]),
    }


def _encode_tree(root: dict[str, Any]) -> bytes:
    buf = bytearray()

    def emit(node: dict[str, Any]) -> None:
        if "feature" not in node or "left" not in node or "right" not in node:
            buf.append(0xFF)
            buf.extend(struct.pack("<H", f32_to_f16_bits(node.get("value", 0.0))))
            return
        buf.append(int(node["feature"]) & 0xFF)
        buf.extend(struct.pack("<H", f32_to_f16_bits(node["threshold"])))
        patch_idx = len(buf)
        buf.extend(b"\x00\x00")
        emit(node["left"])
        right_offset = len(buf)
        if right_offset > 0xFFFF:
            raise ValueError(f"Tree exceeds 65535 bytes ({right_offset})")
        buf[patch_idx : patch_idx + 2] = struct.pack("<H", right_offset)
        emit(node["right"])

    emit(root)
    return bytes(buf)


def encode_model_bundle(models: list[dict[str, Any]]) -> bytes:
    """Encode list of `{name, baseScore, numFeatures, trees}` into BXG1 binary bytes."""
    out = bytearray(b"BXG1")
    out.append(len(models) & 0xFF)
    for spec in models:
        name_b = spec["name"].encode("ascii")
        out.append(len(name_b) & 0xFF)
        out.extend(name_b)
        out.extend(struct.pack("<f", float(spec.get("baseScore", 0.0))))
        out.append(int(spec["numFeatures"]) & 0xFF)
        trees = spec["trees"]
        out.extend(struct.pack("<H", len(trees)))

        model_bytes = bytearray()
        for tree in trees:
            tb = _encode_tree(tree)
            model_bytes.extend(struct.pack("<H", len(tb)))
            model_bytes.extend(tb)

        out.extend(struct.pack("<I", len(model_bytes)))
        out.extend(model_bytes)
    return bytes(out)


def eval_spec_tree(node: dict[str, Any], features: list[float]) -> float:
    """Evaluate a TreeNodeSpec using float16-quantized thresholds & leaves (mirrors gbdt.ts)."""
    cur = node
    while "feature" in cur and "left" in cur and "right" in cur:
        fidx = int(cur["feature"])
        thresh = f16_bits_to_f32(f32_to_f16_bits(cur["threshold"]))
        val = features[fidx] if fidx < len(features) else 0.0
        cur = cur["left"] if val <= thresh else cur["right"]
    return f16_bits_to_f32(f32_to_f16_bits(cur.get("value", 0.0)))


def eval_spec_model(spec: dict[str, Any], features: list[float]) -> tuple[float, float]:
    raw = float(struct.unpack("<f", struct.pack("<f", float(spec.get("baseScore", 0.0))))[0])
    for t in spec["trees"]:
        raw += eval_spec_tree(t, features)
    prob = 1.0 / (1.0 + math.exp(-raw)) if raw >= 0 else math.exp(raw) / (1.0 + math.exp(raw))
    return raw, prob


def write_weights_ts(
    bundle_bytes: bytes,
    out_path: Path,
    trained_sites: int,
    version: str = "0.1.0",
) -> str:
    b64 = base64.b64encode(bundle_bytes).decode("ascii")
    # Wrap at 100 chars for clean git diffs
    wrapped = "\n".join(b64[i : i + 100] for i in range(0, len(b64), 100))
    ts_now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()
    content = f"""// Auto-generated quantized GBDT weights bundle ("BXG1" base64).
// Generated by training/train_and_export.py ({len(bundle_bytes)} raw bytes).

export const MODEL_META = {{
  format: "BXG1",
  version: "{version}",
  trainedSites: {trained_sites},
  generatedAt: "{ts_now}" as string | null,
}};

export const WEIGHTS_B64 = `{wrapped}`;
"""
    out_path.write_text(content, encoding="utf-8")
    return b64
