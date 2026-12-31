# STEP lesen, vernetzen, GLB schreiben (natives OCCT 8.0.1). Aufruf: conv.py <step> <glb> [linAbw]
import sys, time, os
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString, TCollection_AsciiString
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.collections import Sequence_TDF_Label as TDF_LabelSequence, IndexedDataMap_TCollection_AsciiString_TCollection_AsciiString as TColStd_IndexedDataMapOfStringString
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.RWGltf import RWGltf_CafWriter
from OCP.Message import Message_ProgressRange
src, dst, lin = sys.argv[1], sys.argv[2], float(sys.argv[3]) if len(sys.argv) > 3 else .2
t = time.time(); d = TDocStd_Document(TCollection_ExtendedString("x")); r = STEPCAFControl_Reader(); r.SetNameMode(True); r.SetColorMode(True); r.ReadFile(src); t1 = time.time(); r.Transfer(d); t2 = time.time()
st = XCAFDoc_DocumentTool.ShapeTool_s(d.Main()); ls = TDF_LabelSequence(); st.GetShapes(ls); n = 0
for i in range(1, ls.Length() + 1):
    l = ls.Value(i)
    if st.IsSimpleShape_s(l): BRepMesh_IncrementalMesh(st.GetShape_s(l), lin, False, .35, True); n += 1
t3 = time.time(); w = RWGltf_CafWriter(TCollection_AsciiString(dst), True); w.Perform(d, TColStd_IndexedDataMapOfStringString(), Message_ProgressRange()); t4 = time.time()
print(f"{os.path.basename(src)}: Datei lesen {t1 - t:.2f} s, Geometrie aufbauen {t2 - t1:.2f} s, Vernetzen {t3 - t2:.2f} s ({n} Formen), GLB schreiben {t4 - t3:.2f} s, gesamt {t4 - t:.2f} s, GLB {os.path.getsize(dst) / 1e6:.1f} MB")
