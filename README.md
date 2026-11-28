# Chinese Immersion Atlas

An interactive web map of Chinese immersion programs.

## Files

- `index.html` — interactive atlas page and GitHub Pages entrypoint.
- `Chinese-Immersion-Atlas.html` — legacy redirect to `index.html`.
- `data/schools.json` — generated school data loaded by the atlas.
- `data/labels.json` — generated map label data loaded by the atlas.
- `data/geocodes.json` — geocode cache used during spreadsheet ingestion.
- `data/source/mip-list-oct-1-2026.xlsx` — source spreadsheet downloaded from the Mandarin Immersion Parents Council.
- `data/source/SOURCES.txt` — source URLs.

## Run locally

Serve the folder locally:

```bash
python3 -m http.server 8000
```

Then visit <http://localhost:8000/>.

## School levels

The level filter uses the directory's listed grades: elementary is K–5,
middle is 6–8, and high is 9–12. A school spanning multiple levels appears
under each matching filter. Schools without a known grade range appear under
All levels.

## Ingest a new spreadsheet

The atlas loads generated school data from `data/schools.json` and label data from `data/labels.json`. To refresh them from a newer MIP spreadsheet:

```bash
uv run ./scripts/ingest_spreadsheet.py data/source/mip-list-oct-1-2026.xlsx --allow-missing-geo
```

The spreadsheet does not contain coordinates. Ingestion reuses cached points
for exact campus keys and explicitly reviewed same-address renames. It does
not geocode online or generate fallback coordinates. `--allow-missing-geo`
keeps unresolved schools searchable without map markers; without that flag,
ingestion lists them and stops without writing. Add new cache entries only
after confirming the physical campus and recording the coordinate source.
Inherited cache points, including those marked approximate, are not newly
verified by an ingestion run.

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
