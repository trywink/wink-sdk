"""Regenerate the embedded Slate brushes from Wink's shared vector paths (maintainers only)."""
import base64
import json
from math import ceil, floor
from pathlib import Path
import zlib

ROOT = Path(__file__).resolve().parents[1]
SPEC = json.loads((ROOT.parent / 'ui/icons.json').read_text())
MARK = SPEC['mark']
INK, PAPER, PINK, MUTED = '16161D', 'FFF6EF', 'FF3D8B', '77736E'
SAMPLES = 4


def paths(tokens):
    args = iter(tokens.split())
    line = []
    for op in args:
        point = lambda: (float(next(args)), float(next(args)))
        if op == 'M':
            if line:
                yield line
            line = [point()]
        elif op == 'L':
            line.append(point())
        elif op == 'Z':
            line.append(line[0])
        elif op == 'C':
            curve = line[-1], point(), point(), point()
            for step in range(1, 17):
                t = step / 16
                u = 1 - t
                line.append(tuple(u**3*a + 3*u*u*t*b + 3*u*t*t*c + t**3*d for a,b,c,d in zip(*curve)))
        else:
            raise ValueError(op)
    yield line


def render(size, box, layers, mirror=False):
    n = size * SAMPLES
    scale = n / box
    canvas = [None] * (n * n)
    for path, width, colour, flip in layers:
        rgb = bytes.fromhex(colour[:6])[::-1] + bytes.fromhex(colour[6:] or 'FF')
        for points in paths(path):
            points = [((box-x if flip and mirror else x)*scale, y*scale) for x,y in points]
            if width == 0:
                for j in range(n):
                    y = j + 0.5
                    hits = sorted(x+(y-v)*(a-x)/(b-v) for (x,v),(a,b) in zip(points,points[1:]) if (v>y)!=(b>y))
                    for lo,hi in zip(hits[::2],hits[1::2]):
                        for i in range(ceil(lo-0.5),ceil(hi-0.5)):
                            canvas[j*n+i] = rgb
            else:
                r = width * scale / 2
                for (x,y),(a,b) in zip(points,points[1:]):
                    dx,dy = a-x,b-y
                    for j in range(max(0,floor(min(y,b)-r)),min(n,ceil(max(y,b)+r))):
                        for i in range(max(0,floor(min(x,a)-r)),min(n,ceil(max(x,a)+r))):
                            u,v = i+0.5-x,j+0.5-y
                            t = min(1,max(0,(u*dx+v*dy)/(dx*dx+dy*dy or 1)))
                            if (u-t*dx)**2 + (v-t*dy)**2 <= r*r:
                                canvas[j*n+i] = rgb
    pixels = bytearray()
    for y in range(0,n,SAMPLES):
        for x in range(0,n,SAMPLES):
            samples = [canvas[j*n+i] for j in range(y,y+SAMPLES) for i in range(x,x+SAMPLES) if canvas[j*n+i]]
            alpha = sum(c[3] for c in samples)
            pixels.extend([round(sum(c[i]*c[3] for c in samples)/alpha) for i in range(3)] if alpha else [0]*3)
            pixels.append(round(alpha/(SAMPLES*SAMPLES)))
    return base64.b64encode(zlib.compress(pixels,9)).decode()


def brushes():
    # White masks are tinted by the local connection state.
    for name,layers in {
        "Tablet": [("M 6 3 L 18 3 C 19 3 19 4 19 5 L 19 19 C 19 21 18 21 17 21 L 7 21 C 5 21 5 20 5 19 L 5 5 C 5 4 5 3 6 3 Z M 10 18 L 14 18", 1.8)],
        "Cloud": [("M 6 19 C 0 19 0 11 5 10 C 6 2 17 2 18 10 C 25 10 25 19 19 19 Z", 0)],
        "Monitor": [("M 2 4 L 22 4 L 22 17 L 2 17 Z M 12 17 L 12 21 M 8 21 L 16 21 M 3 15 L 21 15",1.9)],
        "Spark": [("M 14 5 C 15 13 16 14 23 14 C 16 15 15 16 14 23 C 13 16 12 15 5 14 C 12 13 13 12 14 5 Z M 6 1 L 7 5 L 11 6 L 7 7 L 6 11 L 5 7 L 1 6 L 5 5 Z",0)],
        "Duplex": [("M 3 12 L 21 12 M 9 6 L 3 12 L 9 18 M 15 6 L 21 12 L 15 18",1.7)],
    }.items():
        mask = [(path,width,'FFFFFF',False) for path,width in layers]
        # The screen shares the connection tint, with a translucent interior.
        if name in ('Tablet', 'Monitor'):
            screen = layers[0][0].split(' Z')[0] + ' Z'
            mask.insert(0, (screen, 0, 'FFFFFF40', False))
        yield name,render(42 if name == 'Duplex' else 60,24,mask)
    dot = MARK['dot']
    x,y = dot['cx'],dot['cy']
    for side in ['Right','Left']:
        for close in [False,True]:
            layers = [(MARK['square'],0,PINK if close else INK,True)]
            if close:
                layers.append((MARK['x'],MARK['xStroke'],INK,False))
            else:
                layers.extend([(MARK['w'],MARK['wStroke'],PAPER,False),
                               (f'M {x} {y} L {x} {y}',dot['r']*2,PINK,False)])
            yield ('Close' if close else 'Mark')+side,render(168 if close else 192,100,layers,side=='Left')
    for key in ['capture','record','draw','erase','chat','queue','close','voice','send','check','alert','chevron-left','chevron-right','copy','play']:
        path = SPEC['icons']['shapes'][key]['d']
        layers = [(path,2.2 if key == 'copy' else 2,MUTED if key in ['queue','send','check','alert'] else INK,False)]
        if key == 'record':
            layers.append(('M 12 12 L 12 12',8,PINK,False))
        # Even 4x sampling keeps diagonal edges between texels at both 1x and 2x.
        yield key.title().replace('-', ''),render(80 if key == 'close' else 72,24,layers)
        if key in ["capture", "chat", "queue", "record", "voice", "copy", "check"]:
            yield key.title()+"Accent",render(72,24,[(path,2,PINK,False)])
        if key == 'send':
            yield 'SendActive',render(72,24,[(path,2.2,INK,False)])
        if key == 'alert':
            yield 'Offline',render(72,24,[(path,2,'DC2626',False)])
        if key == 'check':
            yield 'TickIcon',render(72,24,[(path,3,'FFFFFF',False)])
            yield 'CheckLight',render(72,24,[(path,2.5,PAPER,False)])
        if key == 'draw':
            yield 'Drawing',render(72,24,[(path,2,PAPER,False)])


if __name__ == '__main__':
    target = ROOT/'Wink/Source/Wink/Private/WinkIcons.h'
    with target.open('w') as out:
        print('// Generated by unreal/Design/icons.py from ui/icons.json. BGRA at 3x or higher, compressed with zlib.\n#pragma once\n#if WINK_DEVELOPMENT\nnamespace WinkIcons\n{',file=out)
        for name,data in brushes():
            print(f'    constexpr const char* {name} =',file=out)
            for i in range(0,len(data),100):
                print(f'        "{data[i:i+100]}"'+(';' if i+100>=len(data) else ''),file=out)
        print('}\n#endif',file=out)
