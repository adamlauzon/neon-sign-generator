# Neon Sign Maker

Static web app (plain HTML/JS, no build step). Type text and/or draw your own tubes, pick a single-line font,
preview the sign in 3D, download a zip of print-ready STL sections plus a 1:1 assembly map.

Run: `python3 ../helpers/serve_nocache.py 8000 .` (any static server works) and open http://localhost:8000.

## Pipeline (js/)
- `font.js`: single-line SVG fonts (28 built in: Hershey, EMS, Relief; credits in fonts/CREDITS.md) and the
  user's own (**Add your own font…**: any single-line SVG font, kept in localStorage, outline fonts refused).
  `parseSVGFont` needs no DOM (page, worker and Node helpers share it) and reads M L H V C S Q T Z, absolute
  and relative, curves flattened. `splitRetraces` splits strokes that run back over themselves (Osmotron's
  H and h: down a stem and back up it), which a tube can't do: that dropped letters. `missingChars` warns.
- `build.js` turns a closed loop smaller than the tube (a font's i-dot circle) into a short capped dash (`dotToDash`): swept as a ring it left a hole through the floor.
- `paths.js`: joins touching strokes, rounds sharp corners, Catmull-Rom spline, resample (2 mm),
  smoothing, cuts gaps where tubes would cross or touch, flags bends that are too tight.
- `profile.js`: the U-back / n-lens / flat-lid cross-sections, with tube width and snap clearance as settings.
  No LED guide rails any more (they left slivers where channels merge); the strip sticks to the flat floor.
- `connect.js`: joins every lit tube into one continuous channel. Dark connectors are more U back with a flat
  opaque lid (wires only). They leave a tube end along its own direction and enter another tube end the same way
  (Dubins arc-straight-arc paths, turn radius at least 0.8 x tube width), stay a tube width clear of everything,
  and may shorten a lit end a little to get room to turn. Loops are opened near their neighbour. The plan is
  Kruskal with one connector per tube end, rerun 300 times with jittered costs (fewest parts, then cheapest).
- `junctions.js`: the other join modes, with connectors that branch off the SIDE of a tube (T or Y):
  'nearest' joins neighbouring tubes at spread-out meeting points; 'bottom' adds a dark rail under each text
  line and drops every tube into it (straight run when aligned). Kruskal over end and side attachments
  (one connector per end, side junctions 2.5 widths apart). Scraps under 3 widths left loose are dropped.
- `solid.js`: carves junctions with manifold-3d (vendor/manifold, Apache-2.0):
  back = (host back - branch hollow) U (branch back - host hollow), fused into one piece if it fits the bed,
  otherwise the branch is trimmed to butt against the host; host lens/lid loses its skirt in the opening;
  branch lid is trimmed by the host's outside.
- `nodes.js`: **whole letters** (the default), built like a skeleton. Every place where channels meet (T, X,
  a letter standing on the rail) becomes one **knee** piece: the joint plus a stub (1 tube width past the
  contact zone) of every tube that meets there, merged with manifold-3d (each stub minus the hollows of the
  others, then united) so light and wires pass straight through. The runs between knees are plain **bones**
  that butt square onto the stub ends. The knee's lens/lid reaches 30 mm further than its back, so the top
  bridges the knee-to-bone seam; bone tops are cut as few times as possible: up to the section length, each cut at least 25 mm from every back seam (so each top still bridges the seams under it). Knees closer than one width
  merge; a knee too big for the bed is sliced SQUARE ACROSS ONE OF ITS TUBES (like a bone joint), at the spot
  that crosses the fewest other channels and leaves the fewest bits; tops sliced 30 mm off the back's plane.
  Every other stub cuts each stub, including another stretch of the same stroke (an a's bowl meeting its stem).
  Tube ends: every end gets its end wall (back) and cap (lens/lid); where it sits inside another channel, that
  channel's hollow carves it away exactly where the insides overlap. The BACK closes each end itself: a full end wall up to the wall tops (J), one sample beyond the lens end (`extendCap`); the lens caps only its dome, the lid's flat end needs none (no flared end rings: they showed as a stepped lip, 2026-12-17). Lids crossing a lens are trimmed by `lensRoom` (dome above J + channel inside).
  Tubes meeting end to end (`extendMeetingEnds` in network.js): the host runs on W/2, the guest starts inside it. Bends tighter than W/2 + 2 mm are eased first (`relaxTightBends` in paths.js).
  Names: J03-B / J03-L / J03-C = knee 3 back / lens / lid (J03a, J03b when sliced).
- `network.js`: path prep for whole letters: `snapEnds` (stroke ends that stop near another stroke are
  extended onto it), `baselineRails` (a dark rail 0.4 W below each line's baseline, i.e. the median of the
  letters' lowest points, running half a width past the outer letters; stroke *groups* that miss it get a
  drop; strokes wholly below it get a riser up; risers and drops skip any stretch that would run INSIDE a
  lit stroke (`trimCoaxial`), lines are counted down from the text's cap height so a drawing can't regroup them), `dropSpecks` (weld at 1 um, drop loose bits under 40 mm3).
- `geometry.js`: back cuts every L mm and lens cuts offset by L/2; splits any piece that won't fit the bed;
  sweeps each piece into one watertight shell, with solid end walls at tube ends.
- `export.js`: binary STL (each piece laid flat and centred), zip writer, assembly map SVG.
- `draw.js`: the **Draw** view: a 2D canvas in sign millimetres (grid 50 mm) where strokes are drawn at the real
  tube width over the text (grey guide). Freehand (simplified with Ramer-Douglas-Peucker), Lines (tap points;
  finish with the button, a double tap or the first point = closed), Erase, Undo, Clear, Fit; **Move**: tap strokes to select (Shift adds, All = every
  drawn stroke), drag to move, drag the round handle to rotate about the selection's centre (Shift: 15 deg steps),
  Delete removes, Undo covers it all. Scroll zooms
  around the cursor, right- or middle-drag pans, two fingers pinch and pan; the grid steps 10/50/250/1000 mm with zoom. Loops close when
  the end comes back within 1.2 W, ends snap onto other ends within 0.6 W. Strokes travel as `settings.drawing`
  and `buildSign` adds them to the text's strokes, so they get the same rails, knees and bones.
- `main.js`: UI and the three.js preview (Draw / Lit / Print sections / Daylight). The build runs in `worker.js`;
  a failed build replaces the worker (after a wasm abort every later call in that worker fails).

`../helpers/leak_check.mjs "Text" FontId` is the real light-leak test (voxel flood fill of the assembled pieces
around every knee; prints where light escapes). `../helpers/gap_check.mjs "Text" FontId back|top` builds the ideal merged network around every knee and diffs it
against the exported pieces laid back in place: any missing material is a gap (light leak). Use `\n` for a new line.
`../helpers/test_build.mjs "Text" FontId` runs the same pipeline in Node and checks every piece is manifold
(env T = tube, H = height, ZIP = write the zip, NC = no connectors, DRAW = strokes.json).
`../helpers/all_fonts.sh "Text"` builds it in every font and both join modes in parallel, one line each. `../helpers/plot_connect.mjs` plots a connection plan.

Fonts: see fonts/CREDITS.md (Hershey via hersheytext, MIT; EMS and Relief fonts, SIL OFL).
