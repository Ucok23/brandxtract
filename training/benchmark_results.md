# `brandxtract` Held-Out Benchmark (130 Unique Real Websites)

Color accuracy measured at OKLab $\Delta E < 0.065$ against Playwright Computed-Style Oracle (filtering broken browser-default `#0000ee` and invisible banner text).

| Method | Theme (L/D) | Primary Acc (ΔE) | Background Acc | Surface Acc | Text Acc | Heading Font | Logo | Latency p50 / p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Naive Frequency** | 71.0% | 44.6% (0.181) | 56.9% | 17.9% | 29.5% | 25.0% | 14.6% | 20.94 ms / 65.34 ms |
| **Rule-Based Heuristic** | 75.8% | 45.8% (0.187) | 64.6% | 64.1% | 43.8% | 39.8% | 52.4% | 20.68 ms / 71.20 ms |
| **brandxtract (Pure GBDT)** | 86.3% | 51.8% (0.170) | 79.2% | 76.9% | 61.6% | 50.9% | 64.1% | 26.12 ms / 68.63 ms |
| **brandxtract (GBDT + Prior)** | 87.9% | 53.0% (0.164) | 80.8% | 76.9% | 64.3% | 51.9% | 64.1% | 25.86 ms / 69.66 ms |
