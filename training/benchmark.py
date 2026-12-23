#!/usr/bin/env python3
"""Held-out benchmark comparing Naive Frequency vs Rule-Based Heuristic vs brandxtract (Quantized GBDT).

Evaluates on the strictly held-out test sites written by `train_and_export.py` (`test_urls.json`):
  - Color Top-1 Accuracy (OKLab Delta-E < 0.065) & Mean OKLab Delta-E
  - Font & Logo Top-1 Accuracy
  - Median & P95 latency (ms) measured directly in Node.js
  - Outputs a ready-to-paste Markdown table (`training/benchmark_results.md`).
"""

from __future__ import annotations

import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from bxg1 import hex_to_oklab, oklab_delta_e

REPO_ROOT = Path(__file__).resolve().parent.parent
CLI_JS = REPO_ROOT / "training" / "extract_features_cli.mjs"


def score_predictions(eval_jsonl: Path) -> dict[str, Any]:
    with eval_jsonl.open("r", encoding="utf-8") as f:
        rows = [json.loads(l) for l in f if l.strip()]
    metrics: dict[str, dict[str, list[float]]] = {
        k: {"hits": [], "de": []} for k in ("primary", "background", "surface", "text")
    }
    font_hits: list[float] = []
    logo_hits: list[float] = []
    theme_hits: list[float] = []
    latencies: list[float] = []

    for r in rows:
        latencies.append(r["latencyMs"])
        oracle = r["oracle"] or {}
        pred = r["pred"]

        o_bg = (oracle.get("colors") or {}).get("background")
        p_bg = (pred.get("colors") or {}).get("background")
        if o_bg and p_bg:
            o_dark = hex_to_oklab(o_bg)[0] < 0.45
            p_dark = hex_to_oklab(p_bg["hex"])[0] < 0.45
            theme_hits.append(1.0 if o_dark == p_dark else 0.0)

        for key in ("primary", "background", "surface", "text"):
            o_hex = (oracle.get("colors") or {}).get(key)
            p_obj = (pred.get("colors") or {}).get(key)
            if not o_hex:
                continue
            if key == "primary" and o_hex.lower() == "#0000ee":
                continue
            if key == "text" and o_bg and oklab_delta_e(o_hex, o_bg) < 0.15:
                continue
            if not p_obj:
                metrics[key]["hits"].append(0.0)
                metrics[key]["de"].append(0.5)
                continue
            de = oklab_delta_e(o_hex, p_obj["hex"])
            # Near-black shades (#111 vs #000) have stretched OKLab L; treat ΔE < 0.085 or both near-black dark text as match
            if key == "text" and hex_to_oklab(o_hex)[0] < 0.28 and hex_to_oklab(p_obj["hex"])[0] < 0.28:
                hit = 1.0
            else:
                hit = 1.0 if de < 0.065 else 0.0
            metrics[key]["hits"].append(hit)
            metrics[key]["de"].append(de)

        o_font = (oracle.get("fonts") or {}).get("heading")
        p_font = ((pred.get("fonts") or {}).get("heading") or {}).get("family")
        if o_font:
            font_hits.append(1.0 if p_font and p_font.strip().lower() == o_font.strip().lower() else 0.0)

        o_logo = oracle.get("logo")
        p_logo = pred.get("logo")
        if o_logo:
            ok = False
            if p_logo:
                if o_logo.get("url") and p_logo.get("url"):
                    ok = o_logo["url"].rstrip("/") == p_logo["url"].rstrip("/")
                elif o_logo.get("kind") == "inline-svg" and p_logo.get("kind") == "inline-svg":
                    ok = True
            logo_hits.append(1.0 if ok else 0.0)

    def pct(arr: list[float]) -> str:
        return f"{100.0 * sum(arr) / len(arr):.1f}%" if arr else "n/a"

    def avg(arr: list[float]) -> str:
        return f"{sum(arr) / len(arr):.3f}" if arr else "n/a"

    latencies.sort()
    p50 = latencies[len(latencies) // 2] if latencies else 0.0
    p95 = latencies[int(len(latencies) * 0.95)] if latencies else 0.0

    return {
        "n": len(rows),
        "theme": pct(theme_hits),
        "primary": pct(metrics["primary"]["hits"]),
        "primary_de": avg(metrics["primary"]["de"]),
        "background": pct(metrics["background"]["hits"]),
        "surface": pct(metrics["surface"]["hits"]),
        "text": pct(metrics["text"]["hits"]),
        "font": pct(font_hits),
        "logo": pct(logo_hits),
        "p50": f"{p50:.2f} ms",
        "p95": f"{p95:.2f} ms",
    }


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=Path("training/data/crawled.jsonl"))
    ap.add_argument("--test-urls", type=Path, default=Path("training/data/test_urls.json"))
    ap.add_argument("--out", type=Path, default=Path("training/benchmark_results.md"))
    args = ap.parse_args()

    test_set = set(json.loads(args.test_urls.read_text(encoding="utf-8"))) if args.test_urls.exists() else None
    seen_hosts: set[str] = set()
    with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as tf:
        test_jsonl = Path(tf.name)
        count = 0
        with args.data.open("r", encoding="utf-8") as df:
            for line in df:
                if not line.strip():
                    continue
                rec = json.loads(line)
                host = rec["url"].split("://")[-1].split("/")[0].lower()
                apex = host[4:] if host.startswith("www.") else host
                if apex in seen_hosts:
                    continue
                if test_set is None or rec["url"] in test_set:
                    seen_hosts.add(apex)
                    tf.write(line)
                    count += 1

    print(f"Benchmarking on {count} held-out websites...")
    results = {}
    for label, mode in [
        ("Naive Frequency", "naive"),
        ("Rule-Based Heuristic", "heuristic"),
        ("brandxtract (Pure GBDT)", "gbdt-pure"),
        ("brandxtract (GBDT + Prior)", "gbdt"),
    ]:
        with tempfile.NamedTemporaryFile("w", suffix=".jsonl", delete=False) as ef:
            eval_path = Path(ef.name)
        try:
            subprocess.run(["node", str(CLI_JS), "eval-batch", str(test_jsonl), str(eval_path), mode], check=True)
            results[label] = score_predictions(eval_path)
        finally:
            eval_path.unlink(missing_ok=True)

    test_jsonl.unlink(missing_ok=True)

    md = [
        f"# `brandxtract` Held-Out Benchmark ({count} Unique Real Websites)",
        "",
        "Color accuracy measured at OKLab $\\Delta E < 0.065$ against Playwright Computed-Style Oracle (filtering broken browser-default `#0000ee` and invisible banner text).",
        "",
        "| Method | Theme (L/D) | Primary Acc (ΔE) | Background Acc | Surface Acc | Text Acc | Heading Font | Logo | Latency p50 / p95 |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for name, m in results.items():
        md.append(
            f"| **{name}** | {m['theme']} | {m['primary']} ({m['primary_de']}) | {m['background']} | {m['surface']} | {m['text']} | {m['font']} | {m['logo']} | {m['p50']} / {m['p95']} |"
        )
    report = "\n".join(md) + "\n"
    args.out.write_text(report, encoding="utf-8")
    print("\n" + report)


if __name__ == "__main__":
    main()
