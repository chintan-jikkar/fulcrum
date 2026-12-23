"""Stand-in app art (the real logo is still the owner's to choose): two equal bars on the
net worth colour from lib/theme.ts. Standard library only. Run: python3 scripts/make-icons.py"""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "assets" / "images"
BG = (0x5B, 0x67, 0xE0)  # `hero` in lib/theme.ts
# Each bar as (left, top, right, bottom) in a 1024 square; the ends are fully rounded.
BARS = [(248, 340, 776, 452), (248, 572, 776, 684)]


def coverage(x: float, y: float) -> float:
    """How much of the pixel centred at (x, y) a bar covers, 0..1 (soft edges)."""
    best = 0.0
    for left, top, right, bottom in BARS:
        r = (bottom - top) / 2
        nearest = min(max(x, left + r), right - r)
        dist = ((x - nearest) ** 2 + (y - (top + r)) ** 2) ** 0.5
        best = max(best, min(max(r - dist + 0.5, 0.0), 1.0))
    return best


def png(name: str, size: int, solid: bool) -> None:
    """`solid`: white bars on BG with no alpha channel. Otherwise white bars on transparency."""
    scale = 1024 / size
    rows = bytearray()
    for py in range(size):
        rows.append(0)  # PNG row filter: none
        for px in range(size):
            a = coverage((px + 0.5) * scale, (py + 0.5) * scale)
            if solid:
                rows.extend(round(c + (255 - c) * a) for c in BG)
            else:
                rows.extend((255, 255, 255, round(255 * a)))

    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    head = struct.pack(">IIBBBBB", size, size, 8, 2 if solid else 6, 0, 0, 0)
    (OUT / name).write_bytes(
        b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", head) + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b"")
    )


png("icon.png", 1024, solid=True)
png("splash-icon.png", 1024, solid=False)
png("android-icon-foreground.png", 1024, solid=False)
png("favicon.png", 48, solid=True)
