# Neon Sign Generator

Design a 3D-printable LED "neon" sign in the browser: type text (or draw your own shapes), pick a
single-line font, and download print-ready STL files plus a 1:1 assembly map.

![Lit preview](docs/preview_lit.png)

## The casing

Each tube is two printed parts that snap together into a flat-backed "O":

- an opaque **U back** that sits on the wall and holds a flexible LED strip on its flat floor,
- a translucent **n lens** (dome) that clips on top.

![Cross-section](docs/cross_section.png)

Signs are cut into sections that fit the print bed. Lens cuts are offset from back cuts so every lens
bridges a seam. Where strokes meet or cross, a single **knee** piece holds short stubs of every tube that
meets there, and the plain runs (**bones**) butt square onto the stubs. Letters sit on one dark rail along
the baseline so the whole sign hangs as one piece; dark connectors are a U back with a flat opaque lid
(wires only).

![Print sections](docs/preview_print_sections.png)

## Run it

Plain HTML/JS, no build step:

```
python3 helpers/serve_nocache.py 8000 app
```

then open http://localhost:8000. Any static server works (the helper just disables caching).

The app has a Draw view (freehand / lines, move and rotate, zoom and pan), 28 built-in single-line fonts,
and lets you add your own single-line SVG font. See [app/README.md](app/README.md) for how the pipeline works.

## Tests (Node)

- `node helpers/test_build.mjs "Text" FontId`: builds a sign and checks every piece is manifold
  (`BIG=1` lists pieces too big for the bed, `MAP=map.svg` writes the assembly map; `\n` = new line).
- `node helpers/leak_check.mjs "Text" FontId`: light-leak test (voxel flood fill around every joint).
- `helpers/all_fonts.sh "Text" ...`: every font x both join modes in parallel.

## Licences

Fonts: Hershey (public domain, via hersheytext, MIT), EMS fonts and Relief SingleLine (SIL OFL); see
`app/fonts/CREDITS.md`. Libraries: three.js (MIT), manifold-3d (Apache-2.0); licence files are in `app/vendor/`.
