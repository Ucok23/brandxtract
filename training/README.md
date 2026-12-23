# `brandxtract` Training & Benchmark Pipeline

This folder contains everything needed to crawl real websites, generate ground-truth labels via a Playwright Computed-Style Oracle (+ optional VLM refinement), extract serving-identical features through Node.js, train LightGBM models, quantize them into the `BXG1` binary format, verify exact Python↔TypeScript parity, and run the benchmark suite.

## Easiest Path: Google Colab

1. Upload this repo (or clone it from GitHub) in Google Colab.
2. Open **`training/brandxtract_colab.ipynb`** in Colab (CPU runtime is plenty — LightGBM + Playwright run fast on CPU).
3. Run all cells top-to-bottom:
   - Checkpoints are saved incrementally to Google Drive (`crawled.jsonl`), so disconnects never lose work.
   - Outputs `packages/brandxtract/src/weights.ts` and `training/benchmark_results.md`.
4. Copy `weights.ts` back into your repo and run `npm run build && npm test`.

## Local CLI Workflow

```bash
pip install -r training/requirements.txt
playwright install chromium

# 1. Crawl & label real sites (resumable JSONL checkpoint)
python3 training/crawl_and_label.py --urls training/urls.txt --out training/data/crawled.jsonl --concurrency 6

# (Optional) Refine ambiguous primary/secondary colors with Gemini Flash or OpenAI Vision:
# GEMINI_API_KEY=... python3 training/crawl_and_label.py --urls training/urls.txt --out training/data/crawled.jsonl --vlm-provider gemini

# 2. Train 9 LightGBM models, quantize to BXG1, verify Python<->TS parity, export weights.ts
python3 training/train_and_export.py --data training/data/crawled.jsonl --out packages/brandxtract/src/weights.ts

# 3. Rebuild dist/ and run the held-out benchmark (Naive vs Rule Heuristic vs brandxtract GBDT)
node packages/brandxtract/scripts/build.mjs
python3 training/benchmark.py --data training/data/crawled.jsonl --out training/benchmark_results.md
```
