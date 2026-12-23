#!/usr/bin/env python3
"""Train 9 LightGBM models for brandxtract, quantize to BXG1, verify Python<->TS parity, and export weights.ts.

Pipeline:
  1. Invokes `node training/extract_features_cli.mjs extract` so training uses the EXACT TypeScript feature extractor.
  2. Splits by site (70% train / 15% val / 15% held-out test) with deterministic seed.
  3. Trains compact regularized LightGBM binary classifiers for:
       - color_background, color_surface, color_text, color_muted, color_primary, color_secondary
       - font_heading, font_body
       - logo
  4. Quantizes all trees to IEEE-754 float16 (`BXG1` binary format) via `training/bxg1.py`.
  5. Verifies exact Python <-> TypeScript inference parity via `extract_features_cli.mjs verify-parity`.
  6. Writes `packages/brandxtract/src/weights.ts`.
"""

from __future__ import annotations

import argparse
import base64
import gzip
import json
import math
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import lightgbm as lgb
import numpy as np
from sklearn.model_selection import GroupKFold

from bxg1 import encode_model_bundle, eval_spec_model, lgb_tree_to_spec, oklab_delta_e, write_weights_ts

REPO_ROOT = Path(__file__).resolve().parent.parent
CLI_JS = REPO_ROOT / "training" / "extract_features_cli.mjs"

COLOR_ROLES = [
    ("color_background", "background"),
    ("color_surface", "surface"),
    ("color_text", "text"),
    ("color_muted", "mutedText"),
    ("color_primary", "primary"),
    ("color_secondary", "secondary"),
]

FONT_ROLES = [
    ("font_heading", "heading"),
    ("font_body", "body"),
]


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


def build_color_dataset(
    records: list[dict[str, Any]], oracle_key: str
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    X, y, groups = [], [], []
    for rec in records:
        colors_oracle = (rec.get("oracle") or {}).get("colors") or {}
        target = colors_oracle.get(oracle_key)
        bg_target = colors_oracle.get("background")
        cands = rec["features"]["colors"]
        if not target or len(cands) < 2:
            continue
        # Clean known oracle noise:
        # - browser default unvisited <a> blue (#0000ee) is not a brand primary
        if oracle_key == "primary" and target.lower() == "#0000ee":
            continue
        # - hero h1 white text on a white body background is inverted banner text, not body text
        if oracle_key == "text" and bg_target and oklab_delta_e(target, bg_target) < 0.15:
            continue
        dists = [oklab_delta_e(c["hex"], target) for c in cands]
        best_idx = int(np.argmin(dists))
        if dists[best_idx] > 0.075:
            continue  # oracle color not present in raw HTML/CSS candidates
        for idx, c in enumerate(cands):
            X.append(c["features"])
            if idx == best_idx:
                y.append(2)
            elif dists[idx] < 0.035:
                y.append(1)
            else:
                y.append(0)
        groups.append(len(cands))
    return (
        np.asarray(X, dtype=np.float32),
        np.asarray(y, dtype=np.int32),
        np.asarray(groups, dtype=np.int32),
    )


def build_font_dataset(
    records: list[dict[str, Any]], oracle_key: str
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    X, y, groups = [], [], []
    for rec in records:
        target = (rec.get("oracle") or {}).get("fonts", {}).get(oracle_key)
        cands = rec["features"]["fonts"]
        if not target or len(cands) < 2:
            continue
        t_low = target.strip().lower()
        has_pos = any(c["family"].strip().lower() == t_low for c in cands)
        if not has_pos:
            continue
        for c in cands:
            X.append(c["features"])
            y.append(1 if c["family"].strip().lower() == t_low else 0)
        groups.append(len(cands))
    return (
        np.asarray(X, dtype=np.float32),
        np.asarray(y, dtype=np.int32),
        np.asarray(groups, dtype=np.int32),
    )


def build_logo_dataset(records: list[dict[str, Any]]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    X, y, groups = [], [], []
    for rec in records:
        target = (rec.get("oracle") or {}).get("logo")
        cands = rec["features"]["logos"]
        if not target or len(cands) < 2:
            continue
        t_url = (target.get("url") or "").strip().rstrip("/")
        t_kind = target.get("kind")
        matches = []
        for c in cands:
            c_url = (c.get("url") or "").strip().rstrip("/")
            if t_url and c_url and (c_url == t_url or c_url.endswith(t_url.split("/")[-1])):
                matches.append(1)
            elif not t_url and t_kind == "inline-svg" and c.get("kind") == "inline-svg":
                matches.append(1)
            else:
                matches.append(0)
        if sum(matches) == 0:
            continue
        for c, label in zip(cands, matches):
            X.append(c["features"])
            y.append(label)
        groups.append(len(cands))
    return (
        np.asarray(X, dtype=np.float32),
        np.asarray(y, dtype=np.int32),
        np.asarray(groups, dtype=np.int32),
    )


def top1_group_acc(scores: np.ndarray, y: np.ndarray, groups: np.ndarray) -> float:
    hits, total, off = 0, 0, 0
    for g in groups:
        s_g = scores[off : off + g]
        y_g = y[off : off + g]
        off += g
        if y_g.max() == 0:
            continue
        if y_g[int(np.argmax(s_g))] > 0:
            hits += 1
        total += 1
    return hits / max(1, total)


def train_lgb_model(
    name: str,
    X: np.ndarray,
    y: np.ndarray,
    groups: np.ndarray,
    n_estimators: int = 45,
    max_depth: int = 3,
    num_leaves: int = 8,
) -> dict[str, Any] | None:
    if len(groups) < 12 or (y > 0).sum() < 5:
        print(f"  [skip] {name}: too few groups ({len(groups)})")
        return None

    # Expand per-site group IDs for leak-free 5-fold GroupKFold CV
    site_ids = np.repeat(np.arange(len(groups)), groups)
    n_splits = min(5, len(groups))
    gkf = GroupKFold(n_splits=n_splits)

    y_bin = (y > 0).astype(np.int32)
    pos = max(1, int(y_bin.sum()))
    neg = max(1, len(y_bin) - pos)
    scale_pos = min(4.0, math.sqrt(neg / pos))

    candidates = [
        ("binary", {"objective": "binary", "scale_pos_weight": scale_pos}),
        ("lambdarank", {"objective": "lambdarank"}),
    ]

    best_cfg: tuple[str, int, float] = ("binary", 25, -1.0)
    tree_grid = [12, 20, 32, n_estimators]

    for kind, extra in candidates:
        fold_preds_by_n: dict[int, list[tuple[np.ndarray, np.ndarray, np.ndarray]]] = {n: [] for n in tree_grid}
        for tr_idx, va_idx in gkf.split(X, y_bin, site_ids):
            X_tr, X_va = X[tr_idx], X[va_idx]
            tr_sites, tr_counts = np.unique(site_ids[tr_idx], return_counts=True)
            va_sites, va_counts = np.unique(site_ids[va_idx], return_counts=True)
            _ = (tr_sites, va_sites)

            params = dict(
                n_estimators=max(tree_grid),
                learning_rate=0.06,
                max_depth=max_depth,
                num_leaves=num_leaves,
                min_child_samples=max(5, min(20, len(X_tr) // 45)),
                subsample=0.85,
                colsample_bytree=0.85,
                reg_alpha=0.3,
                reg_lambda=2.0,
                random_state=42,
                verbosity=-1,
                **extra,
            )
            if kind == "binary":
                m = lgb.LGBMClassifier(**params)
                m.fit(X_tr, y_bin[tr_idx])
            else:
                m = lgb.LGBMRanker(**params)
                m.fit(X_tr, y[tr_idx], group=tr_counts)

            for n_t in tree_grid:
                raw = m.booster_.predict(X_va, num_iteration=n_t, raw_score=True)
                fold_preds_by_n[n_t].append((raw, y[va_idx], va_counts))

        for n_t in tree_grid:
            accs = [top1_group_acc(r, yv, gc) for r, yv, gc in fold_preds_by_n[n_t]]
            mean_acc = float(np.mean(accs))
            if mean_acc > best_cfg[2]:
                best_cfg = (kind, n_t, mean_acc)

    kind, best_n, cv_top1 = best_cfg
    extra = {"objective": "binary", "scale_pos_weight": scale_pos} if kind == "binary" else {"objective": "lambdarank"}
    final_params = dict(
        n_estimators=best_n,
        learning_rate=0.06,
        max_depth=max_depth,
        num_leaves=num_leaves,
        min_child_samples=max(5, min(20, len(X) // 45)),
        subsample=0.85,
        colsample_bytree=0.85,
        reg_alpha=0.3,
        reg_lambda=2.0,
        random_state=42,
        verbosity=-1,
        **extra,
    )
    if kind == "binary":
        final_model = lgb.LGBMClassifier(**final_params)
        final_model.fit(X, y_bin)
    else:
        final_model = lgb.LGBMRanker(**final_params)
        final_model.fit(X, y, group=groups)

    dump = final_model.booster_.dump_model()
    trees = [lgb_tree_to_spec(t["tree_structure"]) for t in dump["tree_info"]]
    print(f"  [ok]   {name:18s} | {kind:10s} | trees={len(trees):2d} | sites={len(groups):3d} | 5f_cv_top1={100*cv_top1:5.1f}%")

    return {
        "name": name,
        "baseScore": 0.0,
        "numFeatures": int(X.shape[1]),
        "trees": trees,
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("training/data/crawled.jsonl"))
    ap.add_argument("--features-out", type=Path, default=Path("training/data/features.jsonl"))
    ap.add_argument("--out", type=Path, default=REPO_ROOT / "packages/brandxtract/src/weights.ts")
    ap.add_argument("--n-estimators", type=int, default=60)
    ap.add_argument("--max-depth", type=int, default=4)
    ap.add_argument("--num-leaves", type=int, default=12)
    ap.add_argument("--skip-extract", action="store_true", help="Reuse existing --features-out JSONL")
    args = ap.parse_args()

    # 1. Extract exact serving features using Node CLI
    args.features_out.parent.mkdir(parents=True, exist_ok=True)
    if not (args.skip_extract and args.features_out.exists()):
        subprocess.run(
            ["node", str(CLI_JS), "extract", str(args.data), str(args.features_out)],
            check=True,
        )

    with args.features_out.open("r", encoding="utf-8") as f:
        raw_records = [json.loads(line) for line in f if line.strip()]

    # Deduplicate by normalized apex host so no domain ever spans dev and test
    seen_hosts: set[str] = set()
    records = []
    for r in raw_records:
        host = r["url"].split("://")[-1].split("/")[0].lower()
        apex = host[4:] if host.startswith("www.") else host
        if apex in seen_hosts:
            continue
        seen_hosts.add(apex)
        records.append(r)

    rng = np.random.default_rng(42)
    perm = rng.permutation(len(records))
    records = [records[i] for i in perm]

    n_dev = int(len(records) * 0.85)
    dev_recs, test_recs = records[:n_dev], records[n_dev:]
    print(f"Dataset split: dev(5-fold CV)={len(dev_recs)} | held-out test={len(test_recs)}")

    # Persist split URLs so benchmark.py evaluates strictly on held-out test sites
    split_path = args.features_out.parent / "test_urls.json"
    split_path.write_text(json.dumps([r["url"] for r in test_recs], indent=2), encoding="utf-8")

    # 2. Train all 9 LightGBM models using 5-fold GroupKFold CV on dev_recs
    model_specs: list[dict[str, Any]] = []
    parity_cases: list[dict[str, Any]] = []

    for model_name, oracle_key in COLOR_ROLES:
        X_dev, y_dev, g_dev = build_color_dataset(dev_recs, oracle_key)
        spec = train_lgb_model(model_name, X_dev, y_dev, g_dev, args.n_estimators, args.max_depth, args.num_leaves)
        if spec:
            model_specs.append(spec)
            for row in X_dev[:8]:
                raw, prob = eval_spec_model(spec, row.tolist())
                parity_cases.append({"model": model_name, "features": row.tolist(), "expectedRaw": raw, "expectedProb": prob})

    for model_name, oracle_key in FONT_ROLES:
        X_dev, y_dev, g_dev = build_font_dataset(dev_recs, oracle_key)
        spec = train_lgb_model(model_name, X_dev, y_dev, g_dev, args.n_estimators, args.max_depth, args.num_leaves)
        if spec:
            model_specs.append(spec)
            for row in X_dev[:8]:
                raw, prob = eval_spec_model(spec, row.tolist())
                parity_cases.append({"model": model_name, "features": row.tolist(), "expectedRaw": raw, "expectedProb": prob})

    X_dev, y_dev, g_dev = build_logo_dataset(dev_recs)
    logo_spec = train_lgb_model("logo", X_dev, y_dev, g_dev, args.n_estimators, args.max_depth, args.num_leaves)
    if logo_spec:
        model_specs.append(logo_spec)
        for row in X_dev[:8]:
            raw, prob = eval_spec_model(logo_spec, row.tolist())
            parity_cases.append({"model": "logo", "features": row.tolist(), "expectedRaw": raw, "expectedProb": prob})

    # 3. Quantize & encode BXG1 binary bundle
    bundle = encode_model_bundle(model_specs)
    gz_len = len(gzip.compress(bundle, compresslevel=9))
    print(f"Encoded BXG1 bundle: {len(model_specs)} models | {len(bundle)/1024:.1f} KB raw | {gz_len/1024:.1f} KB gzip")

    # 4. Verify Python <-> TypeScript inference parity BEFORE writing weights.ts
    b64 = base64.b64encode(bundle).decode("ascii")
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as tf:
        json.dump({"weightsB64": b64, "cases": parity_cases}, tf)
        parity_file = Path(tf.name)
    try:
        res = subprocess.run(
            ["node", str(CLI_JS), "verify-parity", str(parity_file)],
            check=True,
            capture_output=True,
            text=True,
        )
        print("Python <-> TS parity check:", res.stdout.strip())
    finally:
        parity_file.unlink(missing_ok=True)

    # 5. Export packages/brandxtract/src/weights.ts
    write_weights_ts(bundle, args.out, trained_sites=len(dev_recs))
    print(f"Exported quantized weights -> {args.out}")


if __name__ == "__main__":
    main()
