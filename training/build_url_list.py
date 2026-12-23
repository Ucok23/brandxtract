#!/usr/bin/env python3
"""Build a clean ~1,300-domain URL list combining our curated seed list + filtered Tranco Top Sites.

Filters out DNS/CDN/ad-tech/API/infrastructure/adult domains so crawled websites are real
human-facing brands, SaaS, media, e-commerce, universities, and organizations.
"""

from __future__ import annotations

import argparse
import io
import re
import urllib.request
import zipfile
from pathlib import Path

INFRA_SUBSTRINGS = (
    "googleapis", "gstatic", "googleusercontent", "googlevideo", "googlesyndication",
    "doubleclick", "googleadservices", "googletagmanager", "google-analytics", "gvt1", "gvt2",
    "akadns", "akamai", "akamaiedge", "akamaitechnologies", "edgekey", "edgesuite",
    "cloudfront", "amazonaws", "awsglobal", "azureedge", "trafficmanager", "windowsupdate",
    "office365", "sharepoint", "live.com", "msedge", "msecnd", "digicert", "verisign",
    "gtld-servers", "root-servers", "a-msedge", "l-msedge", "fastly", "cloudflare-dns",
    "cloudflare.net", "fbcdn", "fbsbx", "cdninstagram", "twimg", "ytimg", "tiktokcdn",
    "tiktokv", "byteoversea", "ibytedtos", "snapchat", "scdn.co", "spotifycdn",
    "applovin", "app-measurement", "crashlytics", "unity3d", "adnxs", "rubiconproject",
    "pubmatic", "criteo", "taboola", "outbrain", "scorecardresearch", "demdex", "omtrdc",
    "nr-data", "newrelic", "datadoghq", "sentry", "segment.io", "mixpanel", "amplitude",
    "branch.io", "appsflyer", "adjust.com", "onesignal", "pusher", "pubnub", "jsdelivr",
    "unpkg", "cdnjs", "bootstrapcdn", "gravatar", "wp.com", "blogspot", "tumblr",
    "t.co", "bit.ly", "tinyurl", "youtu.be", "goo.gl", "ow.ly", "buff.ly",
    "porn", "xvideos", "xnxx", "xhamster", "redtube", "youporn", "chaturbate", "onlyfans",
    "stripchat", "bongacams", "cam4", "livejasmin", "spankbang", "eporner", "hentai",
    "bet365", "1xbet", "casino", "slot", "gambling",
    "ntp.org", "in-addr.arpa", "ip6.arpa", "local", "internal", "invalid",
)

BAD_TLD_RE = re.compile(r"\.(?:arpa|local|internal|cn|ru|su|ir|kp|by|tk|ml|ga|cf|gq|top|xyz|buzz|icu|click)$", re.I)


def is_clean_domain(domain: str) -> bool:
    d = domain.strip().lower()
    if not d or "." not in d or len(d) > 45:
        return False
    if BAD_TLD_RE.search(d):
        return False
    if any(tok in d for tok in INFRA_SUBSTRINGS):
        return False
    # Prefer apex domains (1 dot, or 2 dots for co.uk / co.id / com.au / ac.id etc.)
    parts = d.split(".")
    if len(parts) > 3:
        return False
    if len(parts) == 3 and parts[1] not in ("co", "com", "org", "ac", "go", "edu", "gov", "or", "net"):
        return False
    if any(p.startswith(("ns", "dns", "cdn", "api", "static", "assets", "img", "media", "mail", "smtp", "ad", "ads", "track")) for p in parts[:-1]):
        return False
    return True


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", type=Path, default=Path("training/urls.txt"))
    ap.add_argument("--out", type=Path, default=Path("training/urls_1k.txt"))
    ap.add_argument("--target", type=int, default=1350, help="Total candidate URLs to write")
    args = ap.parse_args()

    urls: list[str] = []
    seen_hosts: set[str] = set()

    def add_url(u: str) -> None:
        host = re.sub(r"^https?://", "", u.strip()).split("/")[0].lower()
        apex = host[4:] if host.startswith("www.") else host
        if apex in seen_hosts:
            return
        seen_hosts.add(apex)
        urls.append(u.strip())

    if args.seed.exists():
        for line in args.seed.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if s and not s.startswith("#"):
                add_url(s)

    print(f"Seed URLs: {len(urls)}. Downloading Tranco Top 1M...")
    req = urllib.request.Request(
        "https://tranco-list.eu/top-1m.csv.zip",
        headers={"User-Agent": "brandxtract-dataset-builder/0.1"},
    )
    data = urllib.request.urlopen(req, timeout=30).read()
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        csv_text = zf.read(zf.namelist()[0]).decode("utf-8", errors="ignore")

    for line in csv_text.splitlines():
        if len(urls) >= args.target:
            break
        parts = line.split(",")
        if len(parts) < 2:
            continue
        dom = parts[1].strip().lower()
        if is_clean_domain(dom):
            add_url(f"https://{dom}")

    args.out.write_text("\n".join(urls) + "\n", encoding="utf-8")
    print(f"Wrote {len(urls)} clean candidate URLs -> {args.out}")


if __name__ == "__main__":
    main()
