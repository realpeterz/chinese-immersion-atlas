# Chinese Immersion Atlas

An interactive web map of Chinese immersion programs.

## Files

- `index.html` — interactive atlas page and GitHub Pages entrypoint.
- `Chinese-Immersion-Atlas.html` — legacy redirect to `index.html`.
- `data/schools.json` — generated school data loaded by the atlas.
- `data/labels.json` — generated map label data loaded by the atlas.
- `data/geocodes.json` — geocode cache used during spreadsheet ingestion.
- `data/source/mip-list-2026-1-17-1.xlsx` — source spreadsheet downloaded from the Mandarin Immersion Parents Council.
- `data/source/SOURCES.txt` — source URLs.

## Run locally

Serve the folder locally:

```bash
python3 -m http.server 8000
```

Then visit <http://localhost:8000/>.

## Ingest a new spreadsheet

The atlas loads generated school data from `data/schools.json` and label data from `data/labels.json`. To refresh them from a newer MIP spreadsheet:

```bash
uv run ./scripts/ingest_spreadsheet.py data/source/mip-list-2026-1-17-1.xlsx
```

The spreadsheet does not include latitude/longitude, so the script uses `data/geocodes.json` plus coordinates preserved from the existing atlas data. If a school is missing coordinates, the script fetches them from Nominatim/OpenStreetMap by default.

To avoid network geocoding and only use cached/existing coordinates:

```bash
uv run ./scripts/ingest_spreadsheet.py data/source/mip-list-2026-1-17-1.xlsx --no-geocode-missing
```

Review new `data/geocodes.json` entries after geocoding; automated geocoding can return approximate or incorrect matches.

## Tests

```bash
uv run python -m unittest discover -s tests -v
node --test tests/test_atlas_map.cjs
```

The Node tests use mocked tiles and data responses. Before publishing, use a
networked browser to verify OpenStreetMap tiles and attribution, school filters,
and popups. Then block `tile.openstreetmap.org` and zoom to an uncached view:
the local outlines should remain visible beneath the school markers.

## Data source

See `data/source/SOURCES.txt`.
