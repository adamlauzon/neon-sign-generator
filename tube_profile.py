"""Neon-sign tube cross-section (mm). x = across the tube, y = away from the wall.

Two parts that clip together into an "O" with a flat back:
  BACK  (the "U", opaque)      - flat on the wall, LED strip on its floor
  LENS  (the "n", translucent) - half-round dome with a snap skirt that
                                 drops inside the U walls
All numbers live here so the drawing, the 3D sweep and the test STLs agree.
"""
import math

W = 26.0          # outer width of the tube
R = W / 2         # outer radius of the dome
JOINT_Y = 13.0    # height of the U/n split line (= dome centre)
WALL = 2.0        # U side wall
FLOOR = 2.4       # U floor (against the wall)
CORNER = 3.0      # outer radius of the U's bottom corners
LENS_T = 1.8      # dome wall (4 perimeters at 0.45 mm)
SKIRT_T = 1.2     # snap skirt thickness
CLEAR = 0.15      # skirt-to-wall clearance per side
SKIRT_BOTTOM = 7.5
CHANNEL = 8.4     # LED channel between the two rails (fits 6 mm S-bend or 8 mm strip)
RAIL_W, RAIL_H = 0.8, 1.0
# snap bead (on the skirt) / groove (in the U wall)
GROOVE_DEPTH = 0.5
BEAD = 0.35       # how far the bead sticks past the skirt into the wall groove

INNER_X = R - WALL                     # 11.0 inside face of U wall
SKIRT_OUT = INNER_X - CLEAR            # 10.85
SKIRT_IN = SKIRT_OUT - SKIRT_T         # 9.65
LENS_IN_R = R - LENS_T                 # 11.2


def _arc(cx, cy, r, a0, a1, n):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def back_profile():
    gx = INNER_X + GROOVE_DEPTH
    rx = CHANNEL / 2
    # (no LED guide rails: they left slivers wherever channels merge; the strip's adhesive holds it)
    half = [(0.0, FLOOR),
            (INNER_X, FLOOR),
            # inner wall up to the groove (lower face = gentle ramp, upper = catch)
            (INNER_X, 8.4), (gx, 9.4), (gx, 10.0), (INNER_X, 10.2),
            (INNER_X, 12.6), (INNER_X + 0.4, JOINT_Y),         # small lead-in chamfer
            (R, JOINT_Y),
            (R, CORNER)]
    half += _arc(R - CORNER, CORNER, CORNER, 0, -90, 6)[1:]
    half += [(0.0, 0.0)]
    return _mirror_loop(half)


def _mirror_loop(half):
    """half starts at (0, y_a) and ends at (0, y_b); mirror gives the full loop."""
    left = [(-x, y) for x, y in reversed(half[1:-1])]
    poly = half + left
    area = sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1]
               for i in range(len(poly)))
    return poly if area > 0 else poly[::-1]


def lens_profile():
    bead_x = SKIRT_OUT + BEAD
    half = _arc(0, JOINT_Y, R, 90, 0, 24)                   # outer dome, top -> right
    half += [(SKIRT_OUT, JOINT_Y),                          # ledge sits on the U wall top
             (SKIRT_OUT, 10.15), (bead_x, 10.0), (bead_x, 9.5),  # bead: flat catch on top
             (SKIRT_OUT, 8.6),                              # ramp (lead-in) below
             (SKIRT_OUT, SKIRT_BOTTOM + 0.5), (SKIRT_OUT - 0.5, SKIRT_BOTTOM),
             (SKIRT_IN, SKIRT_BOTTOM)]
    a_in = math.degrees(math.acos(SKIRT_IN / LENS_IN_R))
    half += [(SKIRT_IN, JOINT_Y + LENS_IN_R * math.sin(math.radians(a_in)))]
    half += _arc(0, JOINT_Y, LENS_IN_R, a_in, 90, 20)[1:]   # inner dome back to top
    return _mirror_loop(half)


if __name__ == "__main__":
    b, l = back_profile(), lens_profile()
    print("back pts", len(b), "lens pts", len(l))
    print("height", max(y for _, y in l), "width", max(x for x, _ in b) * 2)


def back_cap_profile():
    """Solid end wall of the U: its outer outline up to the split line."""
    half = [(0.0, JOINT_Y), (R, JOINT_Y)] + _arc(R - CORNER, CORNER, CORNER, 0, -90, 6) + [(0.0, 0.0)]
    return _mirror_loop(half)


def lens_cap_profile():
    """Solid end of the dome: a half disc above the split line."""
    return _mirror_loop(_arc(0, JOINT_Y, R, 90, 0, 24) + [(0.0, JOINT_Y)])
