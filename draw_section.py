"""Dimensioned cross-section drawing -> outputs/cross_section.svg"""
import tube_profile as P

S = 14.0  # px per mm


def path(poly, ox, oy):
    d = " ".join(f"{'M' if i == 0 else 'L'}{ox + x * S:.1f},{oy - y * S:.1f}" for i, (x, y) in enumerate(poly))
    return d + " Z"


def dim_h(x0, x1, y, label, ox, oy, above=True):
    X0, X1, Y = ox + x0 * S, ox + x1 * S, oy - y * S
    t = Y - 8 if above else Y + 20
    return (f'<line x1="{X0}" y1="{Y}" x2="{X1}" y2="{Y}" class="dim" marker-start="url(#a)" marker-end="url(#a)"/>'
            f'<text x="{(X0 + X1) / 2}" y="{t}" class="dt" text-anchor="middle">{label}</text>')


def dim_v(x, y0, y1, label, ox, oy, left=False):
    X, Y0, Y1 = ox + x * S, oy - y0 * S, oy - y1 * S
    tx = X - 10 if left else X + 10
    anc = "end" if left else "start"
    return (f'<line x1="{X}" y1="{Y0}" x2="{X}" y2="{Y1}" class="dim" marker-start="url(#a)" marker-end="url(#a)"/>'
            f'<text x="{tx}" y="{(Y0 + Y1) / 2 + 6}" class="dt" text-anchor="{anc}">{label}</text>')


def section(ox, oy, gap=0.0, dims=False):
    b, l = P.back_profile(), P.lens_profile()
    out = [f'<path d="{path(b, ox, oy)}" class="back"/>',
           f'<path d="{path(l, ox, oy - gap * S)}" class="lens"/>',
           # LED strip stuck to the floor
           f'<rect x="{ox - 4.0 * S}" y="{oy - (P.FLOOR + 0.8) * S}" width="{8.0 * S}" height="{0.8 * S}" class="strip"/>',
           f'<rect x="{ox - 1.6 * S}" y="{oy - (P.FLOOR + 1.6) * S}" width="{3.2 * S}" height="{0.8 * S}" class="led"/>']
    if dims:
        out += [dim_h(-P.R, P.R, -1.5, "26", ox, oy, above=False),
                dim_v(P.R + 2.5, 0, P.JOINT_Y + P.R, "26", ox, oy),
                dim_v(-P.R - 2.5, 0, P.JOINT_Y, "13", ox, oy, left=True),
                ]
    return "\n".join(out)


def callout(x1, y1, x2, y2, text, anchor="start"):
    return (f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" class="lead"/>'
            f'<circle cx="{x1}" cy="{y1}" r="3" fill="#333"/>'
            f'<text x="{x2 + (6 if anchor == "start" else -6)}" y="{y2 + 5}" class="ct" text-anchor="{anchor}">{text}</text>')


W, H = 1720, 800
# assembled (left) and exploded (right)
AX, AY = 360, 560
EX, EY = 1180, 600
svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">',
       '<defs><marker id="a" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
       '<path d="M0,2 L10,5 L0,8 z" fill="#555"/></marker>'
       '<pattern id="hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
       '<rect width="8" height="8" fill="#5b6470"/><line x1="0" y1="0" x2="0" y2="8" stroke="#48505a" stroke-width="3"/></pattern></defs>',
       '<style>'
       '.back{fill:url(#hatch);stroke:#1f2328;stroke-width:2}'
       '.lens{fill:#f3e9f3;fill-opacity:.9;stroke:#9a6b96;stroke-width:2}'
       '.strip{fill:#e8e2c8;stroke:#8d8560;stroke-width:1}.led{fill:#ff4fa8}'
       '.dim{stroke:#555;stroke-width:1.4}.dt{font:600 19px sans-serif;fill:#333}'
       '.lead{stroke:#333;stroke-width:1.2}.ct{font:17px sans-serif;fill:#222}'
       '.h{font:700 26px sans-serif;fill:#111}.s{font:17px sans-serif;fill:#555}'
       '</style>',
       f'<rect width="{W}" height="{H}" fill="#fbfaf7"/>',
       '<text x="40" y="52" class="h">Neon tube casing: cross-section (mm)</text>',
       '<text x="40" y="80" class="s">Back "U" (opaque, against the wall) + lens "n" (translucent) snap together into an "O" with a flat back.</text>',
       f'<text x="{AX}" y="140" class="h" text-anchor="middle" style="font-size:21px">Assembled</text>',
       f'<text x="{EX}" y="140" class="h" text-anchor="middle" style="font-size:21px">Pulled apart</text>',
       # wall line
       f'<rect x="{AX - 260}" y="{AY}" width="520" height="14" fill="#c9c2b6"/>',
       f'<text x="{AX - 255}" y="{AY + 36}" class="s">wall</text>',
       section(AX, AY, dims=True),
       section(EX, EY, gap=6.0)]

# callouts on the exploded view
def pt(x, y, gap=0.0):
    return EX + x * S, EY - (y + gap) * S

bx, by = pt(P.SKIRT_OUT + P.BEAD, 9.75, 6)
svg.append(callout(bx, by, bx + 90, by - 70, "snap bead on lens skirt"))
gx, gy = pt(P.INNER_X + 0.5, 9.7)
svg.append(callout(gx, gy, gx + 90, gy + 10, "matching groove in U wall"))
sx, sy = pt(-P.SKIRT_IN - 0.6, 9.5, 6)
svg.append(callout(sx, sy, sx - 110, sy - 50, "skirt drops inside U", "end"))
dx, dy = pt(-7, 22.5, 6)
svg.append(callout(dx, dy, dx - 120, dy - 40, "1.8 dome, print translucent", "end"))
lx, ly = pt(0, P.FLOOR + 1.2)
svg.append(callout(lx, ly, lx - 150, ly + 95, "LED strip, stuck to the floor", "end"))
fx, fy = pt(5, 0.3)
svg.append(callout(fx, fy, fx + 60, fy + 95, "2.4 flat floor, prints flat on the bed"))

# notes
notes = ["Wall 2.0, skirt 1.2, 0.15 clearance per side, bead 0.35 into a 0.5 groove.",
         "Split line at 13: lens ledge sits on the U wall top, outside is flush.",
         "Every number is one setting in tube_profile.py; print the 100 mm test pieces first to tune the snap."]
for i, n in enumerate(notes):
    svg.append(f'<text x="40" y="{H - 80 + i * 24}" class="s">{n}</text>')
svg.append("</svg>")
open("outputs/cross_section.svg", "w").write("\n".join(svg))
print("ok")
