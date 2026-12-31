"""Baut das Beispielgetriebe SG-200 mit OpenCASCADE: exakte Körper, STEP-Baugruppe und vernetzte Formen.

Aufruf über sg200-assets.ts. Maße in mm, Wellenachse X, Z nach oben. Alles ist frei erfunden.
Eingabe: <plan.json> mit Gruppen und Einbauorten aus sg200-data.ts. Ausgabe: <step-datei> und <netze.json>.
"""
import json, math, sys
from OCP.BRep import BRep_Builder, BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Surface
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeEdge, BRepBuilderAPI_MakeFace, BRepBuilderAPI_MakeWire, BRepBuilderAPI_Transform
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepFilletAPI import BRepFilletAPI_MakeFillet
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder, BRepPrimAPI_MakePrism, BRepPrimAPI_MakeRevol, BRepPrimAPI_MakeSphere, BRepPrimAPI_MakeTorus
from OCP.GC import GC_MakeArcOfCircle
from OCP.GProp import GProp_GProps
from OCP.Interface import Interface_Static
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_Controller, STEPControl_StepModelType
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp, TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Compound
from OCP.XCAFDoc import XCAFDoc_ColorType, XCAFDoc_DocumentTool
from OCP.collections import List_TopoDS_Shape as ShapeList
from OCP.gp import gp_Ax1, gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec

PI = math.pi
X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)

# ---------- Grundkörper ----------
def cylinder(at, axis, radius, length): return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(*at), gp_Dir(*axis)), float(radius), float(length)).Shape()
def box(x0, y0, z0, x1, y1, z1): return BRepPrimAPI_MakeBox(gp_Pnt(x0, y0, z0), gp_Pnt(x1, y1, z1)).Shape()
def joined(kind, shape, tools):
    a, b = ShapeList(), ShapeList(); a.Append(shape)
    for t in tools: b.Append(t)
    op = kind(); op.SetArguments(a); op.SetTools(b); op.Build()
    clean = ShapeUpgrade_UnifySameDomain(op.Shape(), True, True, False); clean.Build()
    return clean.Shape()
def cut(shape, *tools): return joined(BRepAlgoAPI_Cut, shape, tools)
def fuse(shape, *tools): return joined(BRepAlgoAPI_Fuse, shape, tools)
def compound(*shapes):
    out, b = TopoDS_Compound(), BRep_Builder(); b.MakeCompound(out)
    for s in shapes: b.Add(out, s)
    return out
def turned(shape, degrees, axis=X, at=(0, 0, 0)):
    t = gp_Trsf(); t.SetRotation(gp_Ax1(gp_Pnt(*at), gp_Dir(*axis)), math.radians(degrees)); return BRepBuilderAPI_Transform(shape, t, True).Shape()

def outline(points, place):
    """Geschlossener Linienzug. Punkt = (u, v) oder (u, v, r) mit gerundeter Ecke. `place` setzt (u, v) in den Raum."""
    wire, n, ends = BRepBuilderAPI_MakeWire(), len(points), []
    for i, p in enumerate(points):
        if len(p) < 3: ends.append((p, None, p)); continue
        a, b = points[i - 1], points[(i + 1) % n]
        ua, ub = [math.atan2(q[1] - p[1], q[0] - p[0]) for q in (a, b)]
        half = abs((ua - ub + PI) % (2 * PI) - PI) / 2
        far, mid = p[2] / math.tan(half), p[2] / math.sin(half) - p[2]
        um = math.atan2(math.sin(ua) + math.sin(ub), math.cos(ua) + math.cos(ub))
        at = lambda u, d: (p[0] + math.cos(u) * d, p[1] + math.sin(u) * d)
        ends.append((at(ua, far), at(um, mid), at(ub, far)))
    pnt = lambda q: gp_Pnt(*place(q[0], q[1]))
    for i, (first, middle, last) in enumerate(ends):
        if middle: wire.Add(BRepBuilderAPI_MakeEdge(GC_MakeArcOfCircle(pnt(first), pnt(middle), pnt(last)).Value()).Edge())
        after = ends[(i + 1) % n][0]
        if math.dist(last, after) > 1e-7: wire.Add(BRepBuilderAPI_MakeEdge(pnt(last), pnt(after)).Edge())
    return BRepBuilderAPI_MakeFace(wire.Wire(), True).Face()
def prism(points, x0, x1):
    """Querschnitt in der YZ-Ebene, entlang X gezogen"""
    return BRepPrimAPI_MakePrism(outline(points, lambda y, z: (x0, y, z)), gp_Vec(x1 - x0, 0, 0)).Shape()
def plate(points, z0, z1): return BRepPrimAPI_MakePrism(outline(points, lambda x, y: (x, y, z0)), gp_Vec(0, 0, z1 - z0)).Shape()
def lathe(points, axis=X):
    """Drehteil aus [Länge, Radius]. Der Umriss wird über die Achse geschlossen, wenn er dort beginnt und endet."""
    place = (lambda a, r: (a, 0, r)) if axis == X else (lambda a, r: (r, 0, a)) if axis == Z else (lambda a, r: (0, a, r))
    return BRepPrimAPI_MakeRevol(outline(points, place), gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(*axis))).Shape()
def rounded(shape, radius, keep):
    f, seen = BRepFilletAPI_MakeFillet(shape), []
    e = TopExp_Explorer(shape, TopAbs_EDGE)
    while e.More():
        edge = TopoDS.Edge(e.Current())
        if keep(edge) and not any(edge.IsSame(s) for s in seen): seen.append(edge); f.Add(float(radius), edge)
        e.Next()
    f.Build(); return f.Shape()
def ends(edge): return [BRep_Tool.Pnt_s(v) for v in (TopExp.FirstVertex_s(edge), TopExp.LastVertex_s(edge))]

# ---------- Maschinenteile ----------
def around(n, radius, start=0.0): return [(math.cos(start + i * 2 * PI / n) * radius, math.sin(start + i * 2 * PI / n) * radius) for i in range(n)]
def teeth(z, r, width, middle=0.0):
    m, points = 2 * r / z, []
    for i in range(z):
        for part, q in ((-.29, r - 1.15 * m), (-.215, r - .55 * m), (-.12, r + .95 * m), (.12, r + .95 * m), (.215, r - .55 * m), (.29, r - 1.15 * m)):
            a = (i + part) * 2 * PI / z; points.append((math.cos(a) * q, math.sin(a) * q))
    return prism(points, middle - width / 2, middle + width / 2)
def gear(z, r, width, bore, key=None):
    w = width / 2
    tools = [cylinder((-w - 1, 0, 0), X, bore, width + 2)]
    if r > 50: tools += [cylinder((-w - 1, y, zz), X, r * .15, width + 2) for y, zz in around(6, r * .6)]
    # Die Nut gleicht die halbe Zahnteilung aus, um die das Rad gedreht eingebaut ist
    if key: tools.append(turned(box(-w - 1, -key[0] / 2, 0, w + 1, key[0] / 2, key[1]), -180 / z))
    body = teeth(z, r, width)
    if r > 50:
        side = lambda s: lathe([[s * (w - 3), r * .36], [s * (w - 3), r * .84], [s * (w + 1), r * .86], [s * (w + 1), r * .34]])
        tools += [side(-1), side(1)]
    return cut(body, *tools)
def bearing(ri, ro, width):
    ring, middle, ball, w, c = (ro - ri) * .28, (ri + ro) / 2, (ro - ri) * .24, width / 2, .6
    race = BRepPrimAPI_MakeTorus(gp_Ax2(gp_Pnt(0, 0, 0), gp_Dir(1, 0, 0)), middle, ball * 1.03).Shape()
    inner = cut(lathe([[-w, ri + c], [-w, ri + ring], [w, ri + ring], [w, ri + c], [w - c, ri], [-w + c, ri]]), race)
    outer = cut(lathe([[-w, ro - ring], [-w, ro - c], [-w + c, ro], [w - c, ro], [w, ro - c], [w, ro - ring]]), race)
    return compound(inner, outer, *[BRepPrimAPI_MakeSphere(gp_Pnt(0, y, z), ball).Shape() for y, z in around(9, middle)])
def socket(width, depth, top): return plate(around(6, width / math.sqrt(3), PI / 6), top - depth, top + 1)
def screw(d, length, head, wrench):
    """Innensechskantschraube, Auflage bei Z = 0, Schaft nach unten"""
    c, r = d * .12, d / 2
    return cut(lathe([[-length, 0], [-length, r - c], [-length + c, r], [0, r], [0, head / 2], [d - c, head / 2], [d, head / 2 - c], [d, 0]], Z), socket(wrench, d * .5, d))
def key(length, width, height, at=(0, 0, 0)):
    x, y, z = at; l, w = length / 2, width / 2
    return fuse(box(x - l + w, y - w, z - height / 2, x + l - w, y + w, z + height / 2), cylinder((x - l + w, y, z - height / 2), Z, w, height), cylinder((x + l - w, y, z - height / 2), Z, w, height))
def cover(bore, radius, hole=None, seal=None, inside=1, pocket=None):
    profile = [[-4, hole or 0], [-4, radius - 1], [-3, radius], [3, radius], [4, radius - 1], [4, hole or 0]]
    tools = [cylinder((-5, y, z), X, 2.75, 10) for y, z in around(4, bore + 3, PI / 4)]
    if seal: tools.append(cylinder((-2.5 if inside > 0 else 2.5, 0, 0), (inside, 0, 0), seal, 10))
    if pocket: tools += [cylinder((1.5, 0, 0), X, pocket, 5), cylinder((-1.5, 0, 0), (-1, 0, 0), pocket, 5)]
    return cut(lathe(profile), *tools)

BORES = [(90, 26), (10, 36), (-90, 45)]
def housing(upper):
    s = 1 if upper else -1
    outside = [(140, 0), (140, 60, 38), (105, 66, 30), (-60, 95, 60), (-185, 95, 40), (-185, 0)] if upper else [(140, 0), (140, -100, 40), (-185, -100, 40), (-185, 0)]
    inside = [(130, 0), (130, 51, 28), (104, 56, 22), (-60, 85, 60), (-175, 85, 30), (-175, 0)] if upper else [(130, 0), (130, -90, 30), (-175, -90, 30), (-175, 0)]
    body = rounded(prism(outside, -75, 75), 5, lambda e: all(abs(abs(p.X()) - 75) < 1e-6 for p in ends(e)) and any(abs(p.Z()) > 1 for p in ends(e)))
    low, high = (0, 12) if upper else (-30, 0)
    flange = [rounded(box(-75, a, low, 75, b, high), 8, lambda e, o=o: all(abs(p.Y() - o) < 1e-6 for p in ends(e)) and abs(ends(e)[0].Z() - ends(e)[1].Z()) > 1) for a, b, o in ((132, 165, 165), (-210, -178, -210))]
    parts = [*flange, *[cylinder((x, y, 0), X, r + 9, 16) for y, r in BORES for x in (-75, 59)]]
    if not upper: parts += [rounded(box(-93, y - 30, -114, 93, y + 30, -98), 8, lambda e: abs(ends(e)[0].Z() - ends(e)[1].Z()) > 1) for y in (105, -150)]
    body = fuse(body, *parts)
    hollow = [prism(inside, -63, 63), *[cylinder((-80, y, 0), X, r, 160) for y, r in BORES], box(-200, -300, -s * 200, 200, 300, 0) if upper else box(-200, -300, 0, 200, 300, 200)]
    screws = [(x, y) for y in (153, -198) for x in (-57, -19, 19, 57)]
    pins = [(38, 153), (-38, -198)]
    if upper:
        hollow += [cylinder((x, y, -1), Z, 5.5, 14) for x, y in screws] + [cylinder((x, y, -1), Z, 4, 14) for x, y in pins]
        hollow += [box(-30, -130, 80, 30, -74, 100), *[cylinder((x, y, 84), Z, 2.5, 12) for x in (-38, 0, 38) for y in (-66, -138)]]
        hollow += [cylinder((0, -38, 91), Z, 13, 20), cylinder((0, -38, 70), Z, 5, 30)]
    else:
        hollow += [cylinder((x, y, -28), Z, 5, 30) for x, y in screws] + [cylinder((x, y, -15), Z, 4, 16) for x, y in pins]
        hollow += [cylinder((30, -186, -80), Y, 8.3, 20), *[cylinder((x, y, -120), Z, 7, 30) for x in (-80, 80) for y in (105, -150)]]
    # Gewinde für die Deckelschrauben
    hollow += [cylinder((side * 66 if side > 0 else -76, y + math.cos(a) * (r + 3), math.sin(a) * (r + 3)), X, 2.5, 10) for y, r in BORES for side in (-1, 1) for a in [PI / 4 + i * PI / 2 for i in range(4)] if (math.sin(a) > 0) == upper]
    return cut(body, *hollow)

pinion_shaft = lambda: cut(fuse(lathe([[-150, 0], [-150, 9], [-149, 10], [-96, 10], [-96, 12.5], [-52, 12.5], [-52, 15], [48, 15], [48, 12.5], [75, 12.5], [76, 11.5], [76, 0]]), teeth(18, 20, 34, -30)), key(32, 6, 8, (-124, 0, 10)))
middle_shaft = lambda: cut(lathe([[-76, 0], [-76, 14], [-75, 15], [-54, 15], [-54, 18], [54, 18], [54, 15], [75, 15], [76, 14], [76, 0]]), key(32, 6, 8, (-30, 0, 18)))
output_shaft = lambda: cut(lathe([[-76, 0], [-76, 19], [-75, 20], [-54, 20], [-54, 24], [54, 24], [54, 20], [96, 20], [96, 17], [167, 17], [168, 16], [168, 0]]), key(50, 10, 10, (132, 0, 16)), key(50, 10, 10, (24, 0, 24)))
seal = lambda ri, ro: lathe([[-3.5, ri + 1.5], [-3.5, ro], [3.5, ro], [3.5, ro - 2], [-1.5, ro - 2], [-1.5, ri + 3], [1.5, ri + 1.5], [.5, ri], [-1, ri + 1]])
SHAPES = {
    '100210': lambda: housing(False), '100211': lambda: housing(True), '100212': lambda: screw(10, 40, 16, 8),
    '100213': lambda: lathe([[-15, 0], [-15, 3.2], [-14, 4], [14, 4], [15, 3.2], [15, 0]], Z),
    '100214': lambda: cut(plate([(-45, -42, 8), (45, -42, 8), (45, 42, 8), (-45, 42, 8)], 0, 6), *[cylinder((x, y, -1), Z, 2.75, 8) for x in (-38, 0, 38) for y in (-36, 36)]),
    '100215': lambda: screw(5, 16, 8.5, 4),
    '100216': lambda: cut(lathe([[-6, 0], [-6, 10], [-5, 11], [2, 11], [2, 8.3], [13, 8.3], [14, 7.3], [14, 0]], Y), turned(socket(8, 6, 6), 90, X)),
    '100217': lambda: fuse(BRepPrimAPI_MakeTorus(gp_Ax2(gp_Pnt(0, 0, 21), gp_Dir(0, 1, 0)), 12.5, 4.5).Shape(), lathe([[-17, 0], [-17, 4.2], [-16, 5], [0, 5], [0, 10], [5, 10], [9, 5], [9, 0]], Z)),
    '100310': pinion_shaft, '100311': lambda: bearing(12.5, 26, 15), '100312': lambda: seal(12.5, 20),
    '100313': lambda: cover(26, 34, 14, 20, 1), '100314': lambda: cover(26, 34, pocket=20), '100315': lambda: key(32, 6, 6),
    '100410': middle_shaft, '100411': lambda: gear(54, 60, 30, 18, (6, 20.2)), '100411-28': lambda: gear(54, 60, 28, 18, (6, 20.2)), '100412': lambda: gear(20, 26, 42, 18),
    '100413': lambda: bearing(15, 36, 19), '100414': lambda: cover(36, 44, pocket=28),
    '100510': output_shaft, '100511': lambda: gear(57, 74, 38, 24, (10, 27.3)), '100512': lambda: bearing(20, 45, 23), '100513': lambda: seal(20, 31),
    '100514': lambda: cover(45, 53, 22, 31, -1), '100515': lambda: cover(45, 53, pocket=36), '100516': lambda: key(50, 10, 8),
    '100901': lambda: fuse(cylinder((-60, 0, 0), X, 62, 120), cylinder((53, 0, 0), X, 78, 14)),
}

# ---------- Vernetzen ----------
COARSE = {'100210', '100211', '100217', '100311', '100413', '100512'}   # viele Rundungen und Kugeln
def normal_at(surface, uv):
    p, du, dv = gp_Pnt(), gp_Vec(), gp_Vec(); surface.D1(uv.X(), uv.Y(), p, du, dv); n = du.Crossed(dv)
    return (n.X() / n.Magnitude(), n.Y() / n.Magnitude(), n.Z() / n.Magnitude()) if n.Magnitude() > 1e-9 else None
def mesh(shape, size, angle):
    BRepMesh_IncrementalMesh(shape, min(.15, max(.01, size / 2000)), False, angle, False)
    P, N, I, lines, owners = [], [], [], [], {}
    e = TopExp_Explorer(shape, TopAbs_FACE)
    while e.More():
        face, loc = TopoDS.Face(e.Current()), TopLoc_Location(); tri = BRep_Tool.Triangulation_s(face, loc); move = loc.Transformation(); surface = BRepAdaptor_Surface(face)
        base, flip = len(P), face.Orientation() == TopAbs_REVERSED
        for i in range(1, tri.NbNodes() + 1):
            q = tri.Node(i).Transformed(move); P.append((q.X(), q.Y(), q.Z()))
            n = normal_at(surface, tri.UVNode(i)); N.append(tuple(-v for v in n) if n and flip else n)
        for i in range(1, tri.NbTriangles() + 1):
            a, b, c = tri.Triangle(i).Get(); a, b, c = (a, c, b) if flip else (a, b, c); I += [base + a - 1, base + b - 1, base + c - 1]
        k = TopExp_Explorer(face, TopAbs_EDGE)
        while k.More():
            edge = TopoDS.Edge(k.Current()); poly = None if BRep_Tool.Degenerated_s(edge) else BRep_Tool.PolygonOnTriangulation_s(edge, tri, loc)
            if poly:
                nodes = [base + poly.Node(i) - 1 for i in range(1, poly.NbNodes() + 1)]
                known = next((o for o in owners.setdefault(hash(edge), []) if o[0].IsSame(edge)), None)
                if known: known[1].append(nodes)
                else: owners[hash(edge)].append((edge, [nodes]))
            k.Next()
        e.Next()
    # An Polen einer Kugel gibt es keine Flächenrichtung: dort gilt der Mittelwert der Dreiecke
    fill = {}
    for t in range(0, len(I), 3):
        a, b, c = (P[v] for v in I[t:t + 3]); u, w = [b[i] - a[i] for i in range(3)], [c[i] - a[i] for i in range(3)]
        n = (u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0])
        for v in I[t:t + 3]:
            if N[v] is None: fill[v] = [x + y for x, y in zip(fill.get(v, (0, 0, 0)), n)]
    for v, n in fill.items(): l = math.hypot(*n) or 1; N[v] = tuple(x / l for x in n)
    # Sichtbar sind Kanten zwischen zwei Flächen mit deutlichem Knick, keine Nähte und keine weichen Übergänge
    for group in owners.values():
        for edge, sides in group:
            if len(sides) != 2: continue
            m = [N[s[len(s) // 2]] for s in sides]
            if sum(a * b for a, b in zip(*m)) < math.cos(math.radians(15)): lines.append(sides[0])
    r = lambda rows, d: [round(v, d) for row in rows for v in row]
    return {'positions': r(P, 5), 'normals': r(N, 5), 'indices': I, 'lines': lines}

def main(plan_file, step_file, mesh_file):
    plan, shapes, out = json.load(open(plan_file)), {}, {}
    for name, build in SHAPES.items():
        s = shapes[name] = build()
        if not BRepCheck_Analyzer(s).IsValid(): raise SystemExit(f'Form {name} ist fehlerhaft')
        v, a = GProp_GProps(), GProp_GProps(); BRepGProp.VolumeProperties_s(s, v); BRepGProp.SurfaceProperties_s(s, a); c = v.CentreOfMass()
        if v.Mass() <= 0: raise SystemExit(f'Form {name} hat kein Volumen')
        out[name] = {'volume': round(v.Mass(), 3), 'area': round(a.Mass(), 3), 'centroid': [round(c.X(), 4) + 0., round(c.Y(), 4) + 0., round(c.Z(), 4) + 0.], **mesh(s, max(1, a.Mass() ** .5 / 2), .45 if name in COARSE else .28)}
    json.dump(out, open(mesh_file, 'w'))

    doc = TDocStd_Document(TCollection_ExtendedString('sg200')); tool, colors = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()), XCAFDoc_DocumentTool.ColorTool_s(doc.Main()); tool.SetAutoNaming_s(False)
    named = lambda label, text: TDataStd_Name.Set_s(label, TCollection_ExtendedString(text, True))
    parts, groups = {}, {}
    for p in plan['parts']:
        label = parts[p['nr']] = tool.AddShape(shapes[p['nr']], False); named(label, p['name'])
        colors.SetColor(label, Quantity_Color(*[int(p['color'][i:i + 2], 16) / 255 for i in (1, 3, 5)], Quantity_TOC_sRGB), XCAFDoc_ColorType.XCAFDoc_ColorSurf)
    for g in plan['groups']: groups[g['key']] = tool.NewShape(); named(groups[g['key']], g['name'])
    for c in plan['components']:
        t, m = gp_Trsf(), c['matrix']; t.SetValues(*[float(v) for v in m]); named(tool.AddComponent(groups[c['parent']], groups.get(c['child']) or parts[c['child']], TopLoc_Location(t)), c['name'])
    tool.UpdateAssemblies()
    # Erst danach nimmt OpenCASCADE Einstellungen an. Ohne Kurven auf den Flächen ist die Datei halb so groß.
    STEPControl_Controller.Init_s()
    for key_, value in (('write.step.schema', 'AP242DIS'), ('write.step.product.name', 'sg200')): Interface_Static.SetCVal_s(key_, value)
    Interface_Static.SetIVal_s('write.surfacecurve.mode', 0)
    w = STEPCAFControl_Writer(); w.SetNameMode(True); w.SetColorMode(True); w.Transfer(doc, STEPControl_StepModelType.STEPControl_AsIs); w.Write(step_file)

main(*sys.argv[1:4])
