"""Generates the PNG app icons with the Python standard library only (no image dependencies).
Usage: python3 scripts/make-icons.py public/icons"""
import math, struct, sys, zlib, os

BG, RING, DOT = (0x1B, 0x1E, 0x24), (0x6B, 0x9C, 0xFF), (0xE8, 0xE8, 0xE6)

def pixel(x, y, n):
    c = (n - 1) / 2
    d = math.hypot(x - c, y - c) / n
    if abs(d - 0.293) < 0.027: return RING
    if d < 0.06: return DOT
    return BG

def png(n):
    rows = b''.join(b'\x00' + bytes(v for x in range(n) for v in pixel(x, y, n)) for y in range(n))
    def chunk(t, d): return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b'')

out = sys.argv[1]
for name, size in [('icon-192.png', 192), ('icon-512.png', 512), ('apple-touch-icon.png', 180)]:
    with open(os.path.join(out, name), 'wb') as f: f.write(png(size))
    print('wrote', name)
