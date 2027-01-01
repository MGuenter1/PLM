"""Erzeugt die Beispieldateien der Tests: zwei kleine Baugruppen in allen Formaten, dazu die genauen Volumen aus OpenCASCADE.
Aufruf: python beispiele.py <ordner>"""
import json, sys, zipfile
from OCP.BRep import BRep_Tool, BRep_Builder
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.BRepGProp import BRepGProp
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.GProp import GProp_GProps
from OCP.IGESCAFControl import IGESCAFControl_Writer
from OCP.Message import Message_ProgressRange
from OCP.RWGltf import RWGltf_CafWriter
from OCP.RWMesh import RWMesh_CoordinateSystem
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_StepModelType
from OCP.StlAPI import StlAPI_Writer
from OCP.TCollection import TCollection_AsciiString, TCollection_ExtendedString
from OCP.collections import IndexedDataMap_TCollection_AsciiString_TCollection_AsciiString as Info
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS, TopoDS_Compound
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec

out = sys.argv[1]
box = lambda x, y, z, at=(0, 0, 0): BRepPrimAPI_MakeBox(gp_Pnt(*at), x, y, z).Shape()
rod = lambda r, h, at=(0, 0, 0): BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(*at), gp_Dir(0, 0, 1)), r, h).Shape()
cut = lambda a, b: BRepAlgoAPI_Cut(a, b).Shape()
fuse = lambda a, b: BRepAlgoAPI_Fuse(a, b).Shape()
plate = cut(cut(box(80, 50, 10), rod(6, 10, (15, 25, 0))), rod(6, 10, (65, 25, 0)))
MODELS = {
    'halter': ({'Grundplatte': plate, 'Bolzen Ø12': fuse(rod(6, 30), rod(10, 5, (0, 0, 30)))}, [('Grundplatte', (0, 0, 0)), ('Bolzen Ø12', (15, 25, -20)), ('Bolzen Ø12', (65, 25, -20))]),
    'rolle': ({'Achse': rod(8, 90), 'Rad': cut(rod(40, 20), rod(8, 20)), 'Scheibe': cut(rod(14, 3), rod(8, 3))}, [('Achse', (0, 0, -35)), ('Rad', (0, 0, 0)), ('Scheibe', (0, 0, 21)), ('Scheibe', (0, 0, -4))]),
}
def volume(shape): p = GProp_GProps(); BRepGProp.VolumeProperties_s(shape, p); return p.Mass()
def mesh(shape):
    points, faces, spots, e = [], [], {}, TopExp_Explorer(shape, TopAbs_FACE)
    while e.More():
        f, loc = TopoDS.Face(e.Current()), TopLoc_Location(); t = BRep_Tool.Triangulation_s(f, loc); ids = [0]
        for i in range(1, t.NbNodes() + 1):
            p = t.Node(i).Transformed(loc.Transformation()); k = tuple(round(v, 5) + 0. for v in (p.X(), p.Y(), p.Z()))
            if k not in spots: spots[k] = len(points); points.append(k)
            ids.append(spots[k])
        for i in range(1, t.NbTriangles() + 1):
            a, b, c = t.Triangle(i).Get(); faces.append((ids[a], ids[c], ids[b]) if f.Orientation() == TopAbs_REVERSED else (ids[a], ids[b], ids[c]))
        e.Next()
    return points, faces

expected = {}
for name, (parts, places) in MODELS.items():
    doc = TDocStd_Document(TCollection_ExtendedString(name)); tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()); tool.SetAutoNaming_s(False)
    def named(label, text): TDataStd_Name.Set_s(label, TCollection_ExtendedString(text, True)); return label
    top = named(tool.NewShape(), name.capitalize()); labels, count, whole, b = {}, {}, TopoDS_Compound(), BRep_Builder(); b.MakeCompound(whole)
    for key, shape in parts.items(): BRepMesh_IncrementalMesh(shape, .02, False, .15); labels[key] = named(tool.AddShape(shape, False), key)
    for key, at in places:
        t = gp_Trsf(); t.SetTranslation(gp_Vec(*at)); count[key] = count.get(key, 0) + 1
        named(tool.AddComponent(top, labels[key], TopLoc_Location(t)), f'{key}:{count[key]}'); b.Add(whole, parts[key].Moved(TopLoc_Location(t)))
    tool.UpdateAssemblies()
    w = STEPCAFControl_Writer(); w.SetNameMode(True); w.Transfer(doc, STEPControl_StepModelType.STEPControl_AsIs); w.Write(f'{out}/{name}.step')
    # Die eine IGES-Datei enthält eine Gruppe je Körper ohne Namen, die andere einzeln benannte Teile
    if name == 'rolle':
        flat = TDocStd_Document(TCollection_ExtendedString('flach')); free = XCAFDoc_DocumentTool.ShapeTool_s(flat.Main()); free.SetAutoNaming_s(False); nr = {}
        for key, at in places:
            t = gp_Trsf(); t.SetTranslation(gp_Vec(*at)); nr[key] = nr.get(key, 0) + 1; named(free.AddShape(BRepBuilderAPI_Transform(parts[key], t, True).Shape(), False), f'{key} {nr[key]}')
    w = IGESCAFControl_Writer(); w.SetNameMode(True); w.Transfer(flat if name == 'rolle' else doc); w.Write(f'{out}/{name}.iges')
    w = RWGltf_CafWriter(TCollection_AsciiString(f'{out}/{name}.glb'), True); w.ChangeCoordinateSystemConverter().SetInputLengthUnit(.001); w.ChangeCoordinateSystemConverter().SetInputCoordinateSystem(RWMesh_CoordinateSystem.RWMesh_CoordinateSystem_Zup); w.Perform(doc, Info(), Message_ProgressRange())
    w = StlAPI_Writer(); w.ASCIIMode = name == 'halter'; w.Write(whole, f'{out}/{name}.stl')
    ids = {k: i + 1 for i, k in enumerate(parts)}; objects = ''
    for key, shape in parts.items():
        v, f = mesh(shape); objects += f'<object id="{ids[key]}" type="model" name="{key}"><mesh><vertices>' + ''.join('<vertex x="%g" y="%g" z="%g"/>' % p for p in v) + '</vertices><triangles>' + ''.join('<triangle v1="%d" v2="%d" v3="%d"/>' % t for t in f) + '</triangles></mesh></object>'
    objects += f'<object id="99" type="model" name="{name.capitalize()}"><components>' + ''.join('<component objectid="%d" transform="1 0 0 0 1 0 0 0 1 %g %g %g"/>' % (ids[k], *at) for k, at in places) + '</components></object>'
    with zipfile.ZipFile(f'{out}/{name}.3mf', 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        z.writestr('3D/3dmodel.model', f'<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>{objects}</resources><build><item objectid="99"/></build></model>')
    expected[name] = {'name': name.capitalize(), 'volumes': {k: round(volume(s), 4) for k, s in parts.items()}, 'places': [[k, *at] for k, at in places]}
json.dump(expected, open(f'{out}/soll.json', 'w'), ensure_ascii=False, indent=1)
