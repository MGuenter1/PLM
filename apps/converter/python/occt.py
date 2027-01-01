"""Liest STEP und IGES mit OpenCASCADE: Aufbau, Namen, Farben, exakte Maße und Merkmale, vernetzte Formen in mm.

Aufruf: occt.py <datei> <zielordner> <step|iges> [Prozesse]
Ergebnis: <zielordner>/modell.json und netze.bin. Fortschritt und Fehler stehen als JSON-Zeilen auf der Standardausgabe.
Läuft abgeschottet über sandbox.py und kennt weder Datenbank noch Netz.
"""
import array, json, marshal, math, mmap, os, re, sys

def say(**values): sys.stdout.write(json.dumps(values, ensure_ascii=True) + '\n'); sys.stdout.flush()
class Unreadable(Exception): pass

# ---------- Kennungen aus dem Text der STEP-Datei ----------
def text_of(raw):
    """Löst die Schreibweisen für Sonderzeichen auf: '' \\X2\\00DF\\X0\\ \\X\\DF \\S\\_"""
    s = raw.decode('utf-8', 'replace').replace("''", "'")
    if '\\' not in s: return s.strip()
    s = re.sub(r'\\X4\\([0-9A-Fa-f]*)\\X0\\', lambda m: bytes.fromhex(m[1]).decode('utf-32-be', 'replace'), s)
    s = re.sub(r'\\X2\\([0-9A-Fa-f]*)\\X0\\', lambda m: bytes.fromhex(m[1]).decode('utf-16-be', 'replace'), s)
    s = re.sub(r'\\X\\([0-9A-Fa-f]{2})', lambda m: bytes.fromhex(m[1]).decode('latin-1'), s)
    return re.sub(r'\\S\\(.)', lambda m: chr(ord(m[1]) + 128), s).replace('\\\\', '\\').strip()

TEXT = rb"\s*(?:'((?:[^']|'')*)'|\$|\*)\s*"
def products(path):
    """Jedes Produkt mit Nummer und Name, dazu seine Einbauorte in der Reihenfolge der Datei. Bibliotheken geben die Nummern nicht weiter."""
    found, uses = {b'PRODUCT': {}, b'PRODUCT_DEFINITION_FORMATION': {}, b'PRODUCT_DEFINITION': {}}, {}
    with open(path, 'rb') as f, mmap.mmap(f.fileno(), 0, access=mmap.ACCESS_READ) as data:
        for m in re.finditer(rb"#(\d+)\s*=\s*(PRODUCT|PRODUCT_DEFINITION|PRODUCT_DEFINITION_FORMATION(?:_WITH_SPECIFIED_SOURCE)?)\s*\(" + TEXT + rb"," + TEXT + rb",\s*(?:#(\d+)|" + TEXT + rb")", data):
            kind = m[2].replace(b'_WITH_SPECIFIED_SOURCE', b'')
            found[kind][m[1]] = (m[3], m[4]) if kind == b'PRODUCT' else m[5]
        for m in re.finditer(rb"NEXT_ASSEMBLY_USAGE_OCCURRENCE\s*\(" + TEXT + rb"," + TEXT + rb"," + TEXT + rb",\s*#(\d+)\s*,\s*#(\d+)", data):
            uses.setdefault(m[4], []).append((text_of(m[1] or b''), text_of(m[2] or b''), m[5]))
    names = {}
    for definition, formation in found[b'PRODUCT_DEFINITION'].items():
        product = found[b'PRODUCT'].get(found[b'PRODUCT_DEFINITION_FORMATION'].get(formation), (b'', b''))
        names[definition] = (text_of(product[0] or b''), text_of(product[1] or b''))
    return names, uses

# ---------- Lesen ----------
def as_utf8(path, folder):
    """Ältere Programme schreiben Umlaute nach der Codepage von Windows statt nach der Norm. Dann liest OpenCASCADE eine umgeschriebene Kopie."""
    PIECE = 1 << 22
    try:
        with open(path, encoding='utf-8', newline='') as f:
            while f.read(PIECE): pass
        return path
    except UnicodeDecodeError: pass
    copy = f'{folder}/quelle.step'
    with open(path, encoding='cp1252', errors='replace', newline='') as f, open(copy, 'w', encoding='utf-8', newline='') as out:
        while piece := f.read(PIECE): out.write(piece)
    return copy

def read(path, kind):
    from OCP.IFSelect import IFSelect_ReturnStatus
    from OCP.Message import Message
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDocStd import TDocStd_Document
    from OCP.XCAFDoc import XCAFDoc_DocumentTool
    Message.DefaultMessenger_s().RemovePrinters(Message.DefaultMessenger_s().Printers().First().DynamicType()) if not Message.DefaultMessenger_s().Printers().IsEmpty() else None
    doc = TDocStd_Document(TCollection_ExtendedString('plm'))
    XCAFDoc_DocumentTool.SetLengthUnit_s(doc, .001)
    if kind == 'step':
        from OCP.STEPCAFControl import STEPCAFControl_Reader
        reader = STEPCAFControl_Reader()
    else:
        from OCP.IGESCAFControl import IGESCAFControl_Reader
        reader = IGESCAFControl_Reader()
    if kind == 'iges':
        # Jede Zeile trägt in Spalte 73 ihren Abschnitt, die erste ist der Vorspann
        with open(path, 'rb') as f: head = f.read(73)
        if len(head) < 73 or head[72:73] not in (b'S', b'C', b'B'): raise Unreadable('unreadable')
    reader.SetNameMode(True); reader.SetColorMode(True)
    if reader.ReadFile(path) != IFSelect_ReturnStatus.IFSelect_RetDone: raise Unreadable('unreadable')
    say(progress=.25, step='read')
    if not reader.Transfer(doc): raise Unreadable('empty')
    return doc

class Tree:
    """Aufbau als flache Listen: jedes Modell einmal, Einbauorte mit Lage."""
    def __init__(self, doc, path, kind, title):
        from OCP.TDF import TDF_Label
        from OCP.XCAFDoc import XCAFDoc_ColorType, XCAFDoc_DocumentTool
        from OCP.collections import Sequence_TDF_Label
        self.tool, self.colors, self.kinds = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()), XCAFDoc_DocumentTool.ColorTool_s(doc.Main()), (XCAFDoc_ColorType.XCAFDoc_ColorSurf, XCAFDoc_ColorType.XCAFDoc_ColorGen)
        self.Label, self.Sequence = TDF_Label, Sequence_TDF_Label
        self.names, self.uses = products(path) if kind == 'step' else ({}, {})
        self.models, self.shapes, self.known, self.loose = [], [], {}, kind == 'iges'
        free = Sequence_TDF_Label(); self.tool.GetFreeShapes(free); roots = [free.Value(i) for i in range(1, free.Length() + 1)]
        if not roots: raise Unreadable('empty')
        used = {c for list_ in self.uses.values() for _, _, c in list_}; tops = [d for d in self.names if d not in used]
        if len(roots) == 1: self.root = self.add(roots[0], self.pick(tops, self.name(roots[0])))
        else:
            children = [{'model': self.add(r, self.pick(tops, self.name(r))), 'name': '', 'id': '', 'transform': [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]} for r in roots]
            self.models.append({'name': title, 'id': '', 'shape': -1, 'children': children}); self.root = len(self.models) - 1
    def pick(self, definitions, name):
        hits = [d for d in definitions if name in self.names[d]]
        if hits: definitions.remove(hits[0]); return hits[0]
        return definitions.pop(0) if len(definitions) == 1 else None
    @staticmethod
    def name(label):
        from OCP.TDataStd import TDataStd_Name
        n = TDataStd_Name()
        return n.Get().ToExtString().strip() if label.FindAttribute(TDataStd_Name.GetID_s(), n) else ''
    def color(self, label, shape=None):
        from OCP.Quantity import Quantity_Color
        c = Quantity_Color()
        for kind in self.kinds:
            if self.colors.GetColor_s(label, kind, c) or (shape is not None and self.colors.GetColor(shape, kind, c)): return Quantity_Color.ColorToHex_s(c, True).ToCString()[:7].lower()
    def add(self, label, definition):
        """`definition` ist die Nummer des Produkts im Text der Datei, falls sie eindeutig bekannt ist."""
        key = self.entry(label)
        if key in self.known: return self.known[key]
        ident, title = self.names.get(definition, ('', ''))
        at = self.known[key] = len(self.models); model = {'name': self.name(label) or title or ident, 'id': ident, 'shape': -1, 'children': []}; self.models.append(model)
        if self.tool.IsAssembly_s(label):
            parts, open_uses = self.Sequence(), list(self.uses.get(definition, ())); self.tool.GetComponents_s(label, parts, False)
            for i in range(1, parts.Length() + 1):
                part, target = parts.Value(i), self.Label()
                if not self.tool.GetReferredShape_s(part, target): continue
                name, child, use = self.name(part), self.name(target), None
                # Erst Name und Produkt, dann nur das Produkt: die Reihenfolge in der Datei entscheidet zwischen gleichen
                for test in (lambda u: u[1] == name and child in self.names.get(u[2], ()), lambda u: child in self.names.get(u[2], ()), lambda u: u[1] == name):
                    use = next((u for u in open_uses if test(u)), None)
                    if use: open_uses.remove(use); break
                t = self.tool.GetLocation_s(part).Transformation(); place = [t.Value(r, c) for r in (1, 2, 3) for c in (1, 2, 3, 4)]
                entry = {'model': self.add(target, use[2] if use else None), 'name': name, 'id': use[0] if use else '', 'transform': [round(v, 9) + 0. for v in place]}
                color = self.color(part)
                if color: entry['color'] = color
                model['children'].append(entry)
        else:
            shape = self.tool.GetShape_s(label)
            pieces = bodies(shape) if self.loose and not shape.IsNull() else []
            if len(pieces) > 1:
                # IGES kennt meist nur Gruppen von Flächen. Jeder Körper wird ein eigenes Teil, Namen dafür stehen nicht in der Datei.
                color = self.color(label, shape)
                for n, piece in enumerate(pieces, 1):
                    title = f"{model['name']} Körper {n}"
                    model['children'].append({'model': len(self.models), 'name': title, 'id': '', 'transform': [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]})
                    part = {'name': title, 'id': '', 'shape': len(self.shapes), 'children': []}; self.models.append(part); self.shapes.append(piece)
                    shade = self.color(label, piece) or self.face_color(label, piece) or color
                    if shade: part['color'] = shade
            elif not shape.IsNull():
                model['shape'] = len(self.shapes); self.shapes.append(shape)
                color = self.color(label, shape) or self.face_color(label, shape)
                if color: model['color'] = color
        return at
    @staticmethod
    def entry(label):
        from OCP.TCollection import TCollection_AsciiString
        from OCP.TDF import TDF_Tool
        s = TCollection_AsciiString(); TDF_Tool.Entry_s(label, s); return s.ToCString()
    def face_color(self, label, shape):
        """Farbe der größten eingefärbten Fläche, wenn das Teil selbst keine hat"""
        from OCP.TopAbs import TopAbs_FACE, TopAbs_SOLID
        from OCP.TopExp import TopExp_Explorer
        from OCP.Quantity import Quantity_Color
        c, count = Quantity_Color(), {}
        for kind in (TopAbs_SOLID, TopAbs_FACE):
            e = TopExp_Explorer(shape, kind)
            while e.More():
                if any(self.colors.GetColor(e.Current(), k, c) for k in self.kinds): h = Quantity_Color.ColorToHex_s(c, True).ToCString()[:7].lower(); count[h] = count.get(h, 0) + 1
                e.Next()
            if count: return max(count, key=count.get)

# ---------- Eine Form: exakte Maße, Merkmale, Netz ----------
def bodies(shape):
    """Zerlegt eine Form aus IGES in ihre Körper: nach den Gruppen der Datei, sonst nach geschlossenen Hüllen"""
    from OCP.BRep import BRep_Tool
    from OCP.BRepBuilderAPI import BRepBuilderAPI_Sewing
    from OCP.TopAbs import TopAbs_COMPOUND, TopAbs_FACE, TopAbs_SHELL, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopoDS import TopoDS, TopoDS_Iterator
    if shape.ShapeType() != TopAbs_COMPOUND: return [shape]
    parts, it = [], TopoDS_Iterator(shape)
    while it.More():
        if TopExp_Explorer(it.Value(), TopAbs_FACE).More(): parts.append(it.Value())
        it.Next()
    if len(parts) == 1: return bodies(parts[0])
    if parts and all(p.ShapeType() in (TopAbs_COMPOUND, TopAbs_SOLID) for p in parts): return [b for p in parts for b in bodies(p)]
    sewing = BRepBuilderAPI_Sewing(1e-3); sewing.Add(shape); sewing.Perform(); shells, e = [], TopExp_Explorer(sewing.SewedShape(), TopAbs_SHELL)
    while e.More(): shells.append(TopoDS.Shell(e.Current())); e.Next()
    return shells if len(shells) > 1 and all(BRep_Tool.IsClosed_s(x) for x in shells) else [shape]
SMOOTH = math.cos(math.radians(15))
def finish(shape):
    """Lose Flächen, wie sie IGES liefert, zu einem Körper zusammennähen"""
    from OCP.BRep import BRep_Tool
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeSolid, BRepBuilderAPI_Sewing
    from OCP.BRepLib import BRepLib
    from OCP.TopAbs import TopAbs_FACE, TopAbs_SHELL, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopoDS import TopoDS
    if TopExp_Explorer(shape, TopAbs_SOLID).More() or not TopExp_Explorer(shape, TopAbs_FACE).More(): return shape
    sewing = BRepBuilderAPI_Sewing(1e-3); sewing.Add(shape); sewing.Perform(); sewn = sewing.SewedShape(); shells, e = [], TopExp_Explorer(sewn, TopAbs_SHELL)
    while e.More(): shells.append(TopoDS.Shell(e.Current())); e.Next()
    if len(shells) != 1 or not BRep_Tool.IsClosed_s(shells[0]): return sewn
    solid = BRepBuilderAPI_MakeSolid(shells[0]).Solid(); BRepLib.OrientClosedSolid_s(solid); return solid

def rounded(values, d): return [round(v, d) + 0. for v in values]
def geometry(shape):
    from OCP.BRep import BRep_Tool
    from OCP.BRepAdaptor import BRepAdaptor_Curve, BRepAdaptor_Surface
    from OCP.BRepGProp import BRepGProp
    from OCP.BRepMesh import BRepMesh_IncrementalMesh
    from OCP.GCPnts import GCPnts_AbscissaPoint
    from OCP.GProp import GProp_GProps
    from OCP.GeomAbs import GeomAbs_CurveType as Curve, GeomAbs_SurfaceType as Surface
    from OCP.StdPrs import StdPrs_ToolTriangulatedShape
    from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE, TopAbs_REVERSED, TopAbs_SOLID
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS
    shape = finish(shape); solid = TopExp_Explorer(shape, TopAbs_SOLID).More()
    S, V = GProp_GProps(), GProp_GProps(); BRepGProp.SurfaceProperties_s(shape, S); area = S.Mass()
    if not area > 0: return None
    if solid: BRepGProp.VolumeProperties_s(shape, V)
    solid = solid and V.Mass() > 0; body = V if solid else S; c = body.CentreOfMass(); size = max(1e-3, area ** .5 / 2)
    BRepMesh_IncrementalMesh(shape, min(.15, max(.004, size / 1500)), False, .3, False)

    P, N, I, faces, owners, sums = array.array('f'), array.array('f'), array.array('I'), [], {}, [0.] * 5
    kinds = {Surface.GeomAbs_Plane: 'plane', Surface.GeomAbs_Cylinder: 'cylinder', Surface.GeomAbs_Cone: 'cone', Surface.GeomAbs_Sphere: 'sphere', Surface.GeomAbs_Torus: 'torus'}
    e, count = TopExp_Explorer(shape, TopAbs_FACE), 0
    while e.More():
        face, loc = TopoDS.Face(e.Current()), TopLoc_Location(); e.Next(); tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is None: continue
        move, flip = loc.Transformation(), face.Orientation() == TopAbs_REVERSED; plain = loc.IsIdentity()
        StdPrs_ToolTriangulatedShape.ComputeNormals_s(face, tri); sign = -1. if flip else 1.; base, first = len(P) // 3, len(I) // 3
        for i in range(1, tri.NbNodes() + 1):
            q, n = tri.Node(i), tri.Normal(i)
            if not plain: q, n = q.Transformed(move), n.Transformed(move)
            P.extend((q.X(), q.Y(), q.Z())); N.extend((n.X() * sign, n.Y() * sign, n.Z() * sign))
        for i in range(1, tri.NbTriangles() + 1):
            a, b, c3 = tri.Triangle(i).Get(); I.extend((base + a - 1, base + c3 - 1, base + b - 1) if flip else (base + a - 1, base + b - 1, base + c3 - 1))
        g = GProp_GProps(); BRepGProp.SurfaceProperties_s(face, g); part, m = abs(g.Mass()), g.CentreOfMass(); x, y, z = m.X(), m.Y(), m.Z()
        for k, v in enumerate((part * part, part * x * y * z, part * x * x * y, part * y * y * z, part * z * z * x)): sums[k] += v
        surface = BRepAdaptor_Surface(face); kind = kinds.get(surface.GetType(), 'other'); f = {'kind': kind, 'triangles': [first, len(I) // 3 - first], 'area': round(part, 4)}
        point = lambda p: rounded((p.X(), p.Y(), p.Z()), 6)
        if kind == 'plane':
            pl = surface.Plane(); d = pl.Axis().Direction(); s = (-1 if flip else 1) * (1 if pl.Direct() else -1)
            f['origin'] = point(m); f['axis'] = rounded((d.X() * s, d.Y() * s, d.Z() * s), 9)
        elif kind in ('cylinder', 'cone', 'torus', 'sphere'):
            q = getattr(surface, kind.capitalize())(); f['origin'] = point(q.Location())
            if kind != 'sphere': f['axis'] = point(q.Axis().Direction())
            f['radius'] = round({'cone': lambda: q.RefRadius(), 'torus': lambda: q.MinorRadius()}.get(kind, lambda: q.Radius())(), 6)
        faces.append(f); count += 1
        k = TopExp_Explorer(face, TopAbs_EDGE)
        while k.More():
            edge = TopoDS.Edge(k.Current()); k.Next()
            poly = None if BRep_Tool.Degenerated_s(edge) else BRep_Tool.PolygonOnTriangulation_s(edge, tri, loc)
            if poly:
                nodes, group = [base + poly.Node(i) - 1 for i in range(1, poly.NbNodes() + 1)], owners.setdefault(hash(edge), [])
                known = next((o for o in group if o[0].IsSame(edge)), None)
                if known: known[1].append(nodes)
                else: group.append((edge, [nodes]))
    if not I: return None

    # Sichtbar sind Kanten zwischen zwei Flächen mit deutlichem Knick und offene Ränder, keine Nähte und keine weichen Übergänge
    lines, edges = array.array('I'), []
    for group in owners.values():
        for edge, sides in group:
            if len(sides) == 2:
                a, b = (s[len(s) // 2] * 3 for s in sides)
                if N[a] * N[b] + N[a + 1] * N[b + 1] + N[a + 2] * N[b + 2] >= SMOOTH: continue
            first = len(lines) // 2
            for i in range(1, len(sides[0])): lines.extend((sides[0][i - 1], sides[0][i]))
            curve = BRepAdaptor_Curve(edge); kind = {Curve.GeomAbs_Line: 'line', Curve.GeomAbs_Circle: 'circle'}.get(curve.GetType(), 'other')
            f = {'kind': kind, 'segments': [first, len(lines) // 2 - first], 'start': point(curve.Value(curve.FirstParameter())), 'end': point(curve.Value(curve.LastParameter())), 'length': round(GCPnts_AbscissaPoint.Length_s(curve), 6)}
            if kind == 'circle': f['center'] = point(curve.Circle().Location()); f['radius'] = round(curve.Circle().Radius(), 6)
            edges.append(f)
    J = body.MatrixOfInertia()
    lo, hi = [min(P[a::3]) for a in range(3)], [max(P[a::3]) for a in range(3)]
    print_ = {'faces': count, 'edges': sum(len(g) for g in owners.values()), 'inertia': [J.Value(*ij) for ij in ((1, 1), (2, 2), (3, 3), (1, 2), (1, 3), (2, 3))], 'sums': sums}
    head = {'volume': round(V.Mass(), 6) if solid else None, 'area': round(area, 6), 'centroid': rounded((c.X(), c.Y(), c.Z()), 6), 'bbox': rounded(lo + hi, 5), 'print': print_, 'features': {'faces': faces, 'edges': edges}}
    return head, P.tobytes(), N.tobytes(), I.tobytes(), lines.tobytes()

def weight(shape):
    from OCP.TopAbs import TopAbs_FACE
    from OCP.TopExp import TopExp_Explorer
    n, e = 1, TopExp_Explorer(shape, TopAbs_FACE)
    while e.More(): n += 1; e.Next()
    return n

def mesh_all(shapes, folder, workers):
    """Verteilt die Formen auf Prozesse, die sich den gelesenen Stand teilen. Jeder schreibt seine eigene Datei."""
    order = sorted(range(len(shapes)), key=lambda i: -weight(shapes[i])); workers = max(1, min(workers, len(shapes)))
    counter, children = mmap.mmap(-1, 4 * workers), []
    def work(k):
        with open(f'{folder}/teil{k}', 'wb') as out:
            for n, i in enumerate(order[k::workers]):
                try: result = geometry(shapes[i])
                except Exception: result = None   # Eine kaputte Fläche darf nicht die ganze Baugruppe kosten
                marshal.dump((i, result), out); counter[4 * k:4 * k + 4] = (n + 1).to_bytes(4, 'little')
    if workers == 1: work(0)
    else:
        for k in range(workers):
            pid = os.fork()
            if pid == 0:
                try: work(k); os._exit(0)
                except BaseException: os._exit(1)
            children.append(pid)
        failed = 0
        while children:
            pid, status = os.waitpid(-1, os.WNOHANG)
            if pid: children.remove(pid); failed += status != 0
            else:
                import time; time.sleep(.2)
                done = sum(int.from_bytes(counter[4 * k:4 * k + 4], 'little') for k in range(workers)); say(progress=round(.5 + .5 * done / len(shapes), 3), step='mesh')
        if failed: raise MemoryError
    results = [None] * len(shapes)
    for k in range(workers):
        with open(f'{folder}/teil{k}', 'rb') as f:
            for _ in order[k::workers]: i, r = marshal.load(f); results[i] = r
        os.unlink(f'{folder}/teil{k}')
    return results

def main(path, folder, kind, workers='4'):
    title = 'Baugruppe'
    if kind == 'step': path = as_utf8(path, folder)
    doc = read(path, kind); tree = Tree(doc, path, kind, title); say(progress=.5, step='mesh')
    shapes, offset = [], 0
    with open(f'{folder}/netze.bin', 'wb') as out:
        for r in mesh_all(tree.shapes, folder, int(workers)) if tree.shapes else []:
            if r is None: shapes.append(None); continue
            head, *blocks = r; head['at'] = []
            for b in blocks: head['at'].append([offset, len(b) // 4]); out.write(b); offset += len(b)
            shapes.append(head)
    if not any(shapes): raise Unreadable('empty')
    with open(f'{folder}/modell.json', 'w') as f: json.dump({'root': tree.root, 'models': tree.models, 'shapes': shapes}, f)
    say(progress=1, step='done')

if __name__ == '__main__':
    try: main(*sys.argv[1:5])
    except Unreadable as error: say(error=str(error)); sys.exit(3)
    except MemoryError: say(error='memory'); sys.exit(3)
