"""Sweep the tube profile along single-stroke letter paths, cut into printable
sections with the lens cuts offset half a section from the back cuts.

blender -b -P build_sign.py -- <mode> <out>
  mode: glow | exploded | stl
Units: mm in the math, scene built at 1 unit = 1 mm * 0.001 (metres).
"""
import bpy, bmesh, math, sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import tube_profile as P

for _o in list(bpy.data.objects):
    bpy.data.objects.remove(_o)

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else ["glow", "outputs/sign_glow.png"]
MODE, OUT = argv[0], argv[1]
MAX_SECTION = 180.0      # mm of path per printed section (fits a 256 mm bed)
STEP = 2.0               # sampling along the path
FILLET = 22.0            # centreline corner radius (> tube half-width 13)
M = 0.001                # mm -> m

# ---------------------------------------------------------------- paths
def fillet_poly(pts, r=FILLET, n=10):
    out = [pts[0]]
    for i in range(1, len(pts) - 1):
        p0, p1, p2 = pts[i - 1], pts[i], pts[i + 1]
        a = (p0[0] - p1[0], p0[1] - p1[1]); b = (p2[0] - p1[0], p2[1] - p1[1])
        la, lb = math.hypot(*a), math.hypot(*b)
        a = (a[0] / la, a[1] / la); b = (b[0] / lb, b[1] / lb)
        ang = math.acos(max(-1, min(1, a[0] * b[0] + a[1] * b[1])))
        d = r / math.tan(ang / 2)
        d = min(d, la * 0.45, lb * 0.45)
        rr = d * math.tan(ang / 2)
        t0 = (p1[0] + a[0] * d, p1[1] + a[1] * d)
        t1 = (p1[0] + b[0] * d, p1[1] + b[1] * d)
        bis = (a[0] + b[0], a[1] + b[1]); lbis = math.hypot(*bis)
        c = (p1[0] + bis[0] / lbis * rr / math.sin(ang / 2), p1[1] + bis[1] / lbis * rr / math.sin(ang / 2))
        a0 = math.atan2(t0[1] - c[1], t0[0] - c[0]); a1 = math.atan2(t1[1] - c[1], t1[0] - c[0])
        da = (a1 - a0 + math.pi) % (2 * math.pi) - math.pi
        out += [(c[0] + rr * math.cos(a0 + da * k / n), c[1] + rr * math.sin(a0 + da * k / n)) for k in range(n + 1)]
    out.append(pts[-1])
    return out


def resample(pts, cyclic):
    if cyclic:
        pts = pts + [pts[0]]
    seg = [math.dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
    total = sum(seg)
    n = max(2, round(total / STEP))
    out, i, acc = [], 0, 0.0
    for k in range(n + (0 if cyclic else 1)):
        s = total * k / n
        while i < len(seg) - 1 and acc + seg[i] < s:
            acc += seg[i]; i += 1
        t = (s - acc) / seg[i] if seg[i] else 0
        out.append((pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t))
    return out, total


def ellipse(cx, cy, rx, ry, n=200):
    return [(cx + rx * math.cos(2 * math.pi * k / n), cy + ry * math.sin(2 * math.pi * k / n)) for k in range(n)]


def arc(cx, cy, r, a0, a1, n=30):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * k / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * k / n))) for k in range(n + 1)]


H = 300.0
strokes = [  # (name, points, cyclic, already smooth)
    ("O", ellipse(100, 150, 85, 137), True, True),
    ("P", fillet_poly([(250, 13), (250, 287), (320, 287)])[:-1] + arc(320, 222, 65, 90, -90)
          + fillet_poly([(320, 157), (268, 157)])[1:], False, True),
    ("E", fillet_poly([(545, 287), (440, 287), (440, 13), (545, 13)]), False, True),
    ("E-bar", [(458, 150), (525, 150)], False, True),
    ("N", fillet_poly([(625, 13), (625, 287), (745, 13), (745, 287)], r=18), False, True),
]

# ---------------------------------------------------------------- sweep
BACK, LENS = P.back_profile(), P.lens_profile()
BACK_CAP, LENS_CAP = P.back_cap_profile(), P.lens_cap_profile()


def frames(pts, cyclic):
    fr = []
    for i, p in enumerate(pts):
        a = pts[(i - 1) % len(pts)] if (cyclic or i > 0) else p
        b = pts[(i + 1) % len(pts)] if (cyclic or i < len(pts) - 1) else p
        tx, ty = b[0] - a[0], b[1] - a[1]; l = math.hypot(tx, ty)
        fr.append((p, (-ty / l, tx / l)))
    return fr


def sweep(name, fr, prof, extra=()):
    """One closed solid per (frames, profile); extra adds more solids to the same object."""
    bm = bmesh.new()
    for fr_i, prof_i in [(fr, prof)] + list(extra):
        rings = []
        for (p, nside) in fr_i:
            rings.append([bm.verts.new(((p[0] + nside[0] * x) * M, (p[1] + nside[1] * x) * M, y * M))
                          for x, y in prof_i])
        n = len(prof_i)
        for r0, r1 in zip(rings, rings[1:]):
            for j in range(n):
                bm.faces.new((r0[j], r0[(j + 1) % n], r1[(j + 1) % n], r1[j]))
        bm.faces.new(rings[0]); bm.faces.new(list(reversed(rings[-1])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
    return ob


def pieces(pts, total, cyclic, offset_frac):
    """Index ranges for sections. offset_frac=0.5 shifts the cuts half a section."""
    nsec = max(1, math.ceil(total / MAX_SECTION))
    N = len(pts)
    per = N / nsec
    cuts = [round((k + offset_frac) * per) for k in range(nsec + (0 if cyclic else 1))]
    if cyclic:
        out = []
        for k in range(nsec):
            a, b = cuts[k], cuts[(k + 1) % nsec] + (N if k == nsec - 1 else 0)
            out.append([pts[i % N] for i in range(a, b + 1)])
        return out
    cuts = sorted(set([0] + [c for c in cuts if 0 < c < N - 1] + [N - 1]))
    return [pts[a:b + 1] for a, b in zip(cuts, cuts[1:])]


GAP = 0.4  # mm visual seam between sections


built = []
for name, pts, cyclic, _ in strokes:
    pts, total = resample(pts, cyclic)
    for part, prof, cap, off in (("Back", BACK, BACK_CAP, 0.0), ("Lens", LENS, LENS_CAP, 0.5)):
        if name == "E-bar":
            off = 0.0
        segs = pieces(pts, total, cyclic, off)
        for k, seg in enumerate(segs):
            fr = frames(seg, False)
            extra = []
            if not cyclic and k == 0:              # closed end wall at the start of the stroke
                extra.append((fr[0:2], cap)); fr = fr[1:]
            if not cyclic and k == len(segs) - 1:  # and at its end
                extra.append((fr[-2:], cap)); fr = fr[:-1]
            # pull ends in a hair to show the seam
            (p0, n0), (p1, n1) = fr[0], fr[1]
            fr[0] = ((p0[0] + (p1[0] - p0[0]) * GAP / STEP / 2, p0[1] + (p1[1] - p0[1]) * GAP / STEP / 2), n0)
            (q0, m0), (q1, m1) = fr[-1], fr[-2]
            fr[-1] = ((q0[0] + (q1[0] - q0[0]) * GAP / STEP / 2, q0[1] + (q1[1] - q0[1]) * GAP / STEP / 2), m0)
            ob = sweep(f"{part}_{name}_{k}", fr, prof, extra)
            ob["part"], ob["k"], ob["letter"] = part, k, name
            built.append(ob)
    # LED strip on the floor
    fr = frames(pts, cyclic) if not cyclic else frames(pts + [pts[0]], False)
    strip = [(-4, P.FLOOR), (4, P.FLOOR), (4, P.FLOOR + 0.8), (1.6, P.FLOOR + 0.8), (1.6, P.FLOOR + 1.6),
             (-1.6, P.FLOOR + 1.6), (-1.6, P.FLOOR + 0.8), (-4, P.FLOOR + 0.8)]
    ob = sweep(f"LED_{name}", fr[2:-2] if not cyclic else fr[1:-1], strip); ob["part"] = "LED"; built.append(ob)

# ---------------------------------------------------------------- STL test pieces
if MODE == "stl":
    for o in built:
        bpy.data.objects.remove(o)
    line, _ = resample([(0, 0), (100, 0)], False)
    for part, prof in (("back", BACK), ("lens", LENS)):
        ob = sweep(f"test_{part}", frames(line, False), prof)
        for o in bpy.context.scene.objects: o.select_set(False)
        ob.select_set(True); bpy.context.view_layer.objects.active = ob
        bpy.ops.wm.stl_export(filepath=os.path.join(OUT, f"test_piece_{part}_100mm.stl"),
                              export_selected_objects=True, global_scale=1000.0, apply_modifiers=True)
    sys.exit(0)

# ---------------------------------------------------------------- materials
def mat(name, color, rough=0.5, emit=None, strength=0.0, translucent=False, alpha=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1); b.inputs["Roughness"].default_value = rough
    if translucent:
        out = nt.nodes["Material Output"]
        tr = nt.nodes.new("ShaderNodeBsdfTranslucent"); tr.inputs["Color"].default_value = (*color, 1)
        em = nt.nodes.new("ShaderNodeEmission"); em.inputs["Color"].default_value = (*emit, 1)
        em.inputs["Strength"].default_value = strength
        mx1 = nt.nodes.new("ShaderNodeMixShader"); mx1.inputs[0].default_value = 0.45
        nt.links.new(b.outputs[0], mx1.inputs[1]); nt.links.new(tr.outputs[0], mx1.inputs[2])
        add = nt.nodes.new("ShaderNodeAddShader")
        nt.links.new(mx1.outputs[0], add.inputs[0]); nt.links.new(em.outputs[0], add.inputs[1])
        nt.links.new(add.outputs[0], out.inputs["Surface"])
    elif emit:
        b.inputs["Emission Color"].default_value = (*emit, 1); b.inputs["Emission Strength"].default_value = strength
    return m


PINK = (1.0, 0.12, 0.42)
glow = MODE == "glow"
mats = {
    "Back0": mat("BackA", (0.06, 0.065, 0.07) if glow else (0.035, 0.04, 0.045), 0.55),
    "Back1": mat("BackB", (0.06, 0.065, 0.07) if glow else (0.25, 0.27, 0.3), 0.55),
    "Lens0": mat("LensA", (1.0, 0.5, 0.7) if glow else (0.95, 0.45, 0.62), 0.5, emit=PINK, strength=2.2 if glow else 0.0, translucent=True),
    "Lens1": mat("LensB", (1.0, 0.5, 0.7) if glow else (0.95, 0.85, 0.88), 0.5, emit=PINK,
                 strength=2.2 if glow else 0.0, translucent=True),
    "LED": mat("LED", (0.95, 0.92, 0.8), 0.4, emit=PINK, strength=30.0 if glow else 1.5),
}
for o in built:
    key = "LED" if o["part"] == "LED" else f'{o["part"]}{o["k"] % 2}'
    o.data.materials.clear(); o.data.materials.append(mats[key])
    for poly in o.data.polygons: poly.use_smooth = False

# ---------------------------------------------------------------- stand the sign on a wall
root = bpy.data.objects.new("Sign", None); bpy.context.collection.objects.link(root)
for o in built:
    o.parent = root
root.rotation_euler = (math.radians(90), 0, 0)   # sign plane -> XZ, tubes stick out toward -Y
root.location = (-0.3925, 0.0, 0.25)

if MODE == "exploded":
    for o in built:
        if o["part"] == "Lens":
            o.location.z = 0.05  # in sign space: straight out from the wall

wall = bpy.data.meshes.new("Wall")
bm = bmesh.new()
for v in [(-1.6, 0.001, -0.8), (1.6, 0.001, -0.8), (1.6, 0.001, 1.6), (-1.6, 0.001, 1.6)]:
    bm.verts.new(v)
bm.faces.new(bm.verts); bm.to_mesh(wall); bm.free()
wo = bpy.data.objects.new("Wall", wall); bpy.context.collection.objects.link(wo)
wo.data.materials.append(mat("WallMat", (0.14, 0.13, 0.13) if glow else (0.45, 0.43, 0.4), 0.85))
# ---------------------------------------------------------------- camera / light
scn = bpy.context.scene
cam = bpy.data.objects.new("Cam", bpy.data.cameras.new("Cam")); scn.collection.objects.link(cam)
scn.camera = cam
target = bpy.data.objects.new("Target", None); scn.collection.objects.link(target)
if MODE == "glow":
    cam.location = (0.35, -1.75, 0.15); target.location = (0.0, 0, 0.4); cam.data.lens = 50
else:
    cam.location = (0.50, -0.95, 0.68); target.location = (0.02, -0.03, 0.40); cam.data.lens = 50
c = cam.constraints.new("TRACK_TO"); c.target = target; c.track_axis = "TRACK_NEGATIVE_Z"; c.up_axis = "UP_Y"

world = bpy.data.worlds.new("W"); scn.world = world; world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.01, 0.01, 0.012, 1) if glow else (0.6, 0.6, 0.62, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.3 if glow else 0.25
if not glow:
    for nm, loc, e, s in (("Key", (1.0, -1.2, 1.4), 70, 1.2), ("Fill", (-1.3, -1.0, 0.6), 20, 1.5)):
        L = bpy.data.objects.new(nm, bpy.data.lights.new(nm, "AREA")); scn.collection.objects.link(L)
        L.location = loc; L.data.energy = e; L.data.size = s
        t = L.constraints.new("TRACK_TO"); t.target = target; t.track_axis = "TRACK_NEGATIVE_Z"; t.up_axis = "UP_Y"

scn.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "OPTIX"; prefs.get_devices()
for d in prefs.devices: d.use = True
scn.cycles.device = "GPU"; scn.cycles.samples = 256; scn.cycles.use_denoising = True
scn.view_settings.view_transform = "AgX"
scn.view_settings.look = "AgX - Punchy" if glow else "None"
scn.render.resolution_x, scn.render.resolution_y = (1920, 1080)
scn.render.filepath = os.path.abspath(OUT)
if MODE == "glow":
    scn.render.film_transparent = False
bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(OUT.replace(".png", ".blend")))
bpy.ops.render.render(write_still=True)
