# Erzeugt eine STEP-Baugruppe (AP242) mit benannten Bauteilen und Mehrfachverwendung. Aufruf: mkstep.py <verschiedene> <verbaute> <datei>
import sys, math, random, time
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ColorType
from OCP.TDataStd import TDataStd_Name
from OCP.gp import gp_Trsf, gp_Vec, gp_Pnt, gp_Ax2, gp_Dir
from OCP.BRepPrimAPI import BRepPrimAPI_MakeBox, BRepPrimAPI_MakeCylinder
from OCP.BRepAlgoAPI import BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepFilletAPI import BRepFilletAPI_MakeFillet
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_EDGE
from OCP.TopoDS import TopoDS, TopoDS_Compound
from OCP.TopLoc import TopLoc_Location
from OCP.collections import List_TopoDS_Shape as TopTools_ListOfShape
from OCP.BRep import BRep_Builder
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_StepModelType
from OCP.Interface import Interface_Static
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
D, N, out = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]; random.seed(3); t0 = time.time()
def cut(a, tools):
    A, T = TopTools_ListOfShape(), TopTools_ListOfShape(); A.Append(a)
    for t in tools: T.Append(t)
    b = BRepAlgoAPI_Cut(); b.SetArguments(A); b.SetTools(T); b.Build(); return b.Shape()
def cyl(x, y, z, r, h, d=(0, 0, 1)): return BRepPrimAPI_MakeCylinder(gp_Ax2(gp_Pnt(x, y, z), gp_Dir(*d)), r, h).Shape()
def plate(i):
    l, w, t = 60 + i % 7 * 15, 40 + i % 5 * 10, 6 + i % 4 * 2; s = BRepPrimAPI_MakeBox(float(l), float(w), float(t)).Shape(); f = BRepFilletAPI_MakeFillet(s); e = TopExp_Explorer(s, TopAbs_EDGE); k = 0
    while e.More():
        if k in (0, 2, 4, 6): f.Add(3.0 + i % 3, TopoDS.Edge(e.Current()))
        k += 1; e.Next()
    try: s = f.Shape()
    except Exception: pass
    n = 2 + i % 5; return cut(s, [cyl(12 + j * (l - 24) / max(1, n - 1), y, -1, 2.5 + i % 3, t + 2) for j in range(n) for y in (10, w - 10)])
def shaft(i):
    s = cyl(0, 0, 0, 8 + i % 6, 40 + i % 9 * 5); s = BRepAlgoAPI_Fuse(s, cyl(0, 0, 20, 14 + i % 6, 12)).Shape(); return cut(s, [cyl(0, 0, -1, 3, 200), BRepPrimAPI_MakeBox(gp_Pnt(6, -2, 0), 10.0, 4.0, 18.0).Shape()])
def flange(i):
    r, n = 30 + i % 8 * 4, 4 + i % 4 * 2; s = BRepAlgoAPI_Fuse(cyl(0, 0, 0, r, 10), cyl(0, 0, 10, r * .5, 25)).Shape(); return cut(s, [cyl(0, 0, -1, r * .35, 60)] + [cyl(math.cos(a * 2 * math.pi / n) * r * .78, math.sin(a * 2 * math.pi / n) * r * .78, -1, 3.5, 14) for a in range(n)])
doc = TDocStd_Document(TCollection_ExtendedString("x")); st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()); ct = XCAFDoc_DocumentTool.ColorTool_s(doc.Main()); st.SetAutoNaming_s(False)
name = lambda l, s: TDataStd_Name.Set_s(l, TCollection_ExtendedString(s)); parts = []
for i in range(D):
    k = i % 3; l = st.AddShape([plate, shaft, flange][k](i), False); name(l, f"{['Platte', 'Welle', 'Flansch'][k]} {100000 + i}"); ct.SetColor(l, Quantity_Color(random.random(), random.random(), random.random(), Quantity_TOC_sRGB), XCAFDoc_ColorType.XCAFDoc_ColorSurf); parts.append(l)
root = st.NewShape(); name(root, "Testbaugruppe"); subs = []; G = max(1, N // 50); side = math.ceil(N ** (1 / 3))
for g in range(G): s = st.NewShape(); name(s, f"Untergruppe {g + 1}"); subs.append(s)
for i in range(N):
    t = gp_Trsf(); t.SetTranslation(gp_Vec(i % side * 130.0, i // side % side * 130.0, i // side // side * 90.0)); c = st.AddComponent(subs[i % G], parts[i % D], TopLoc_Location(t)); name(c, f"Pos {i + 1}")
for s in subs: st.AddComponent(root, s, TopLoc_Location())
st.UpdateAssemblies(); Interface_Static.SetCVal_s("write.step.schema", "AP242DIS"); w = STEPCAFControl_Writer(); w.SetNameMode(True); w.SetColorMode(True); w.Transfer(doc, STEPControl_StepModelType.STEPControl_AsIs); w.Write(out); import os
print(f"{D} verschiedene, {N} verbaut: {os.path.getsize(out) / 1e6:.1f} MB STEP, erzeugt in {time.time() - t0:.1f} s")
