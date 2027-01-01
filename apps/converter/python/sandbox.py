"""Startet ein Programm mit engen Grenzen: kein Netz, keine Fehlersuche an anderen Prozessen, Höchstwerte für Zeit, Speicher und Dateigröße.

Aufruf: sandbox.py <CPU-Sekunden> <Speicher in MB> <größte Datei in MB> <programm> [argumente …]
Der Filter gilt auch für alle Kindprozesse und lässt sich nicht wieder abschalten.
"""
import ctypes, os, platform, resource, struct, sys

cpu, memory, file = (int(v) for v in sys.argv[1:4])
def limit(kind, value):
    hard = resource.getrlimit(kind)[1]; value = value if hard == resource.RLIM_INFINITY else min(value, hard); resource.setrlimit(kind, (value, value))
limit(resource.RLIMIT_CPU, cpu); limit(resource.RLIMIT_DATA, memory << 20); limit(resource.RLIMIT_FSIZE, file << 20); limit(resource.RLIMIT_CORE, 0); limit(resource.RLIMIT_NOFILE, 512)

# Systemaufrufe je Rechnerart: socket, socketpair bleibt erlaubt, ptrace, process_vm_readv, process_vm_writev, io_uring_setup, bpf, unshare, setns, mount
CALLS = {'x86_64': (0xC000003E, 41, (101, 310, 311, 425, 321, 272, 308, 165)), 'aarch64': (0xC00000B7, 198, (117, 270, 271, 425, 280, 97, 268, 40))}
arch, socket, banned = CALLS[platform.machine()]
LOAD, EQUAL, GREATER, RETURN = 0x20, 0x15, 0x35, 0x06
ALLOW, DENY, KILL = 0x7FFF0000, 0x00050000 | 13, 0x80000000   # 13 = EACCES
rules = [(LOAD, 0, 0, 4), (EQUAL, 1, 0, arch), (RETURN, 0, 0, KILL), (LOAD, 0, 0, 0), (GREATER, 0, 1, 0x40000000), (RETURN, 0, 0, DENY)]
for call in banned: rules += [(EQUAL, 0, 1, call), (RETURN, 0, 0, DENY)]
# Nur Sockets innerhalb des Rechners (AF_UNIX = 1)
rules += [(EQUAL, 0, 3, socket), (LOAD, 0, 0, 16), (EQUAL, 1, 0, 1), (RETURN, 0, 0, DENY), (RETURN, 0, 0, ALLOW)]
code = ctypes.create_string_buffer(b''.join(struct.pack('HBBI', *r) for r in rules))
class Program(ctypes.Structure): _fields_ = [('len', ctypes.c_ushort), ('filter', ctypes.c_void_p)]
libc, program = ctypes.CDLL(None, use_errno=True), Program(len(rules), ctypes.addressof(code))
if libc.prctl(38, 1, 0, 0, 0) or libc.prctl(22, 2, ctypes.byref(program), 0, 0): sys.exit(f'Abschottung nicht möglich: {os.strerror(ctypes.get_errno())}')
os.execvp(sys.argv[4], sys.argv[4:])
