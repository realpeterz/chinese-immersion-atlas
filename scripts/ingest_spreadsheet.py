#!/usr/bin/env python3
"""Ingest a MIP workbook using locally reviewed school coordinates only."""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

from openpyxl import load_workbook

FIELDS = [
    "name", "district", "address", "city", "state", "zip", "country", "grades",
    "type", "phone", "year", "mandarin", "model", "otherLang", "website",
    "language", "lat", "lng", "approx",
]


def clean(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).replace("\xa0", " ").strip()


def cell(row: tuple[Any, ...], idx: int) -> Any:
    return row[idx] if idx < len(row) else None


def title_model(v: str) -> str:
    v = clean(v)
    return {"strand": "Strand", "whole": "Whole School", "whole school": "Whole School"}.get(v.lower(), v)


COUNTRY_ALIASES = {
    "u.k.": "United Kingdom",
    "uk": "United Kingdom",
    "usa": "USA",
    "u.s.a.": "USA",
    "united states": "USA",
}


def canonical_country(v: str) -> str:
    v = clean(v)
    return COUNTRY_ALIASES.get(v.lower(), v)


def norm(*parts: str) -> str:
    fixed = [canonical_country(p) if i == len(parts) - 1 else clean(p) for i, p in enumerate(parts)]
    return "|".join(re.sub(r"[^a-z0-9]+", " ", p.lower()).strip() for p in fixed)


def geo_key(s: dict[str, Any]) -> str:
    return norm(s.get("name", ""), s.get("address", ""), s.get("city", ""), s.get("state", ""), s.get("zip", ""), s.get("country", ""))


def geocode_query(s: dict[str, Any]) -> str:
    parts = [s.get("name", ""), s.get("address", ""), s.get("city", ""), s.get("state", ""), s.get("zip", ""), s.get("country", "")]
    return ", ".join(p for p in map(clean, parts) if p)


def load_geocode_cache(path: Path) -> dict[str, dict[str, Any]]:
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def write_geocode_cache(path: Path, cache: dict[str, dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cache, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def extract_const(html: str, name: str, next_name: str) -> Any:
    m = re.search(rf"const {name} = (.*?);\nconst {next_name}\b", html, re.S)
    if not m:
        raise SystemExit(f"Could not find const {name} before const {next_name}")
    return json.loads(m.group(1))


def read_existing(html_path: Path, schools_json_path: Path, labels_json_path: Path) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    html = html_path.read_text(encoding="utf-8")
    try:
        schools = extract_const(html, "SCHOOLS", "WORLD")
    except SystemExit:
        schools = json.loads(schools_json_path.read_text(encoding="utf-8")) if schools_json_path.exists() else []
    try:
        labels = extract_const(html, "LABELS", "C_MANDARIN")
    except SystemExit:
        labels = json.loads(labels_json_path.read_text(encoding="utf-8")) if labels_json_path.exists() else {}
    return schools, labels


def base_school(language: str = "Mandarin") -> dict[str, Any]:
    return {
        "name": "", "district": "", "address": "", "city": "", "state": "", "zip": "",
        "country": "USA", "grades": "", "type": "", "phone": "", "year": "",
        "mandarin": "", "model": "", "otherLang": "", "website": "",
        "language": language, "lat": None, "lng": None, "approx": True,
    }


def parse_us(ws) -> list[dict[str, Any]]:
    out = []
    for i, row in enumerate(ws.iter_rows(values_only=True)):
        if i == 0 and clean(cell(row, 0)).lower() in {"school", "school name", "name of school"}:
            continue
        if not clean(row[0] if row else None):
            continue
        s = base_school("Mandarin")
        s.update({
            "name": clean(row[0]), "district": clean(row[1]), "address": clean(row[2]),
            "city": clean(row[3]), "state": clean(row[4]), "zip": clean(row[5]),
            "grades": clean(row[6]), "type": clean(row[7]), "phone": clean(row[8]),
            "year": clean(row[9]), "mandarin": clean(row[10]), "model": title_model(row[11]),
            "otherLang": clean(row[13]), "website": clean(row[14]),
        })
        if notes := clean(cell(row, 15)):
            s["notes"] = notes
        out.append(s)
    return out


def parse_cantonese(ws) -> list[dict[str, Any]]:
    out = []
    for row in ws.iter_rows(min_row=3, values_only=True):
        if not clean(row[0] if row else None):
            continue
        s = base_school("Cantonese")
        district = clean(row[2]) or clean(row[1])
        address = clean(row[3])
        s.update({
            "name": clean(row[0]), "district": district, "address": address,
            "city": clean(row[4]), "state": clean(row[5]), "zip": clean(row[6]),
            "grades": clean(row[13]) or clean(row[9]), "type": clean(row[7]), "phone": clean(row[8]),
            "year": clean(row[10]), "mandarin": "", "model": title_model(row[11]),
            "otherLang": "", "website": clean(row[14]),
        })
        out.append(s)
    return out


def parse_international(ws) -> list[dict[str, Any]]:
    out = []
    current_country = ""
    for row in ws.iter_rows(min_row=2, values_only=True):
        name = clean(row[0] if row else None)
        nonempty = [clean(v) for v in row if clean(v)]
        if not nonempty:
            continue
        # Country separator rows have only the country name in column A.
        if name and len(nonempty) == 1:
            current_country = name
            continue
        if not name:
            continue
        s = base_school("Mandarin")
        country = canonical_country(clean(row[6]) or current_country)
        s.update({
            "name": name, "district": clean(row[2]), "address": clean(row[3]),
            "city": clean(row[4]), "state": clean(row[5]), "zip": clean(row[7]),
            "country": country or "", "grades": clean(row[10]), "type": clean(row[8]),
            "phone": clean(cell(row, 9)), "year": clean(cell(row, 11)), "mandarin": clean(cell(row, 14)),
            "model": title_model(cell(row, 15)), "otherLang": "", "website": clean(cell(row, 12)),
        })
        out.append(s)
    return out


def seed_cache_from_existing(cache: dict[str, dict[str, Any]], existing: list[dict[str, Any]]) -> None:
    for s in existing:
        if s.get("lat") is None or s.get("lng") is None:
            continue
        key = geo_key(s)
        cache.setdefault(key, {
            "lat": float(s["lat"]),
            "lng": float(s["lng"]),
            "approx": bool(s.get("approx", False)),
            "source": "existing-html",
            "query": geocode_query(s),
        })


def apply_geo_hit(s: dict[str, Any], hit: dict[str, Any]) -> None:
    s["lat"], s["lng"] = float(hit["lat"]), float(hit["lng"])
    s["approx"] = bool(hit.get("approx", False))


def dedupe_schools(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # Source-backed aliases: the Utah note identifies Tonaquint as the old name;
    # the Singapore references identify the same schools. Scope to their locality.
    aliases = {
        ("Tonaquint Intermediate", "USA", "St. George"): "Dixie Intermediate",
        ("Tonaquint Intermediate School", "USA", "St. George"): "Dixie Intermediate",
        ("St. Joseph's Institution", "Singapore", ""): "St. Joseph's Institution International",
        ("Chinese International School", "Singapore", ""): "Hillside World Academy",
    }
    groups = {}
    for school in rows:
        name, city, country = school["name"], school["city"], school["country"]
        alias = aliases.get((name, country, city), name)
        # Singapore is both city and country; the alias rows omit the city.
        if country == "Singapore" and not city and alias in {
            "Canadian International School", "Hillside World Academy",
            "St. Joseph's Institution International",
        }:
            city = country
        key = (school["language"], norm(alias, school["address"], city, school["state"], school["zip"], country))
        prev = groups.get(key)
        if prev is None:
            groups[key] = school.copy()
            continue
        # Prefer the canonical spelling and richer locality, while backfilling
        # blank fields. Do not overwrite contradictory nonblank source values.
        if (name == alias, bool(school["city"])) > (prev["name"] == alias, bool(prev["city"])):
            groups[key] = school.copy()
            school = prev
        for field, value in school.items():
            if not groups[key].get(field) and value:
                groups[key][field] = value
    return list(groups.values())


def attach_known_geo(schools: list[dict[str, Any]], existing: list[dict[str, Any]], cache: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    seed_cache_from_existing(cache, existing)
    # Four workbook renames with unchanged street, city, state and ZIP.
    # Use full keys so later moves never inherit the old pin.
    renames = {
        "buckeye union mandarin immersion charter school elementary|7701 silva valley parkway|el dorado hills|ca|95762|usa": "buckey union mandarin immersion charter school",
        "bayside academy|2025 kehoe ave|san mateo|ca|94403 1061|usa": "bayside s t e m academy",
        "guy b phillips middle school|606 north estes drive|chapel hill|nc|27514|usa": "phillips middle school",
        "o b gates elementary school|10001 courthouse road|chesterfield|va|23832|usa": "gates elementary",
    }
    missing = []
    for s in schools:
        key = geo_key(s)
        hit = cache.get(key)
        if hit is None and key in renames:
            old_key = renames[key] + "|" + key.split("|", 1)[1]
            inherited = cache.get(old_key)
            if inherited:
                hit = {**inherited, "source": "same-campus rename", "previous_key": old_key, "query": geocode_query(s)}
        if hit and -90 <= hit["lat"] <= 90 and -180 <= hit["lng"] <= 180:
            apply_geo_hit(s, hit)
            cache.setdefault(key, hit)
        else:
            missing.append(s)
    return missing




def make_city_labels(schools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    buckets = defaultdict(list)
    for s in schools:
        if s.get("lat") is None or s.get("lng") is None or not s.get("city"):
            continue
        buckets[(s["city"], s.get("state", ""), s.get("country", ""))].append(s)
    labels = []
    for (city, state, country), rows in buckets.items():
        labels.append({
            "name": city,
            "lat": round(sum(float(r["lat"]) for r in rows) / len(rows), 3),
            "lng": round(sum(float(r["lng"]) for r in rows) / len(rows), 3),
            "n": len(rows),
        })
    labels.sort(key=lambda x: (-x["n"], x["name"]))
    return labels[:100]


def replace_const(html: str, name: str, next_name: str, value: Any) -> str:
    payload = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    pattern = rf"const {name} = .*?;\nconst {next_name}\b"
    replacement = f"const {name} = {payload};\nconst {next_name}"
    return re.sub(pattern, lambda _m: replacement, html, count=1, flags=re.S)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("spreadsheet", type=Path)
    ap.add_argument("--html", type=Path, default=Path("index.html"))
    ap.add_argument("--schools-json", type=Path, default=Path("data/schools.json"))
    ap.add_argument("--labels-json", type=Path, default=Path("data/labels.json"))
    ap.add_argument("--geocode-cache", type=Path, default=Path("data/geocodes.json"))
    ap.add_argument("--no-geocode-missing", action="store_true", help=argparse.SUPPRESS)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--allow-missing-geo", action="store_true")
    args = ap.parse_args()

    existing, labels = read_existing(args.html, args.schools_json, args.labels_json)
    cache = load_geocode_cache(args.geocode_cache)

    wb = load_workbook(args.spreadsheet, read_only=True, data_only=True)
    try:
        rows = parse_us(wb["MIP List"]) + parse_international(wb["International"]) + parse_cantonese(wb["Cantonese"])
    finally:
        wb.close()
    schools = dedupe_schools(rows)
    missing = attach_known_geo(schools, existing, cache)
    if missing:
        print(f"Missing coordinates for {len(missing)} schools:", file=sys.stderr)
        for s in missing:
            print(f"- {geocode_query(s)}", file=sys.stderr)
        if not args.allow_missing_geo:
            print("No files changed. Add reviewed cache entries or use --allow-missing-geo.", file=sys.stderr)
            return 2

    schools = [{k: s[k] for k in FIELDS + ["notes"] if k in s} for s in schools]
    labels["cities"] = make_city_labels(schools)
    print(f"Deduplicated {len(rows) - len(schools)} source rows")

    print(f"Parsed {len(schools)} schools ({Counter(s['language'] for s in schools)})")
    print(f"Missing geo: {len(missing)}")
    if args.dry_run:
        return 0

    write_geocode_cache(args.geocode_cache, cache)
    args.schools_json.parent.mkdir(parents=True, exist_ok=True)
    args.schools_json.write_text(json.dumps(schools, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    args.labels_json.parent.mkdir(parents=True, exist_ok=True)
    args.labels_json.write_text(json.dumps(labels, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Updated {args.schools_json} and {args.labels_json}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
