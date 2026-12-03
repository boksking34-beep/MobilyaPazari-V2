#!/usr/bin/env python3
"""Render the PartyGo gift clips. Requires Pillow, NumPy and ffmpeg/libx264."""
from concurrent.futures import ProcessPoolExecutor
import argparse
import json
from math import sin, cos, tau, pi
from pathlib import Path
import random
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
SIZE, FPS, FRAMES = 480, 24, 90
# Entrance offset, entrance/hero angle, bounce, particle style and field style.
LOOKS = {
    "float":    ((-25, 125), -14,  7, "confetti", "bokeh"),
    "toast":    (( 95,  95),  24, 10, "fizz", "bokeh"),
    "unveil":   ((  0,  85), -21,  7, "confetti", "halo"),
    "candle":   ((  0, 120),  -2,  2, "ember", "bokeh"),
    "mist":     ((  0,  90),  15,  4, "mist", "beam"),
    "curtain":  ((-145, 40),  26,  7, "gem", "beam"),
    "project":  (( 95, 110), -24,  4, "gem", "beam"),
    "record":   ((-70,  70), -23,  9, "notes", "ring"),
    "lift":     ((-65, 155),  13,  5, "gem", "bokeh"),
    "steam":    ((-180, 49),  11,  3, "mist", "speed"),
    "wake":     ((-188, 62),  19,  7, "water", "speed"),
    "road":     ((-188, 42),  12,  5, "ember", "speed"),
    "splash":   ((-142, 70), -20,  8, "water", "ring"),
    "flutter":  ((-100, 89),  32, 12, "gem", "halo"),
    "fan":      ((   0, 85), -28,  5, "gem", "halo"),
    "ripple":   ((  55, 91),  40, 12, "water", "ring"),
    "soar":     ((-100, 94),  35, 10, "ember", "halo"),
    "sand":     ((   0, 95), 160,  7, "sand", "ring"),
    "lunar":    (( 120, 91), -36,  3, "stars", "halo"),
    "orbit":    (( -70, 65),  65,  9, "stars", "ring"),
}
RESAMP = Image.Resampling
QY, QX = np.ogrid[-1:1:complex(0, SIZE), -1:1:complex(0, SIZE)]
RADIAL = np.sqrt(QX * QX + QY * QY)

def ease(t):
    t = min(1, max(0, t))
    return t * t * (3 - 2 * t)

def tint(hexcode):
    return tuple(int(hexcode[i:i+2], 16) for i in (1, 3, 5))

def rgba(color, a):
    return (*color, max(0, min(255, int(a))))

def circle(draw, x, y, r, color):
    draw.ellipse((x-r, y-r, x+r, y+r), fill=color)

def background(accent, f, mode):
    intensity = .74 + .26 * sin(pi * f) ** 2
    halo = np.exp(-((QX + .1 * sin(tau*f)) ** 2 * 3.5 + (QY + .08) ** 2 * 5.2))
    beam = np.exp(-((QX*.54 + QY*.35 - .32*sin(pi*f)) ** 2 * 18 + QY**2*1.4))
    radiance = halo * intensity * .29 + beam * (.12 if mode == "beam" else .06)
    vignette = np.clip(1.22 - RADIAL, 0, 1)
    img = np.uint8(np.asarray((7,8,15)) + radiance[...,None] * vignette[...,None] * np.asarray(accent))
    return Image.fromarray(img).convert("RGBA")

def render(item):
    ident, g = item
    atlas = Image.open(ROOT / g["asset"].lstrip("/")).convert("RGBA")
    s = atlas.width // 2
    col, row = g["tile"] % 2, g["tile"] // 2
    art = atlas.crop((col*s,row*s,(col+1)*s,(row+1)*s))
    box = art.getbbox(alpha_only=True)
    if not box or box[2] <= box[0] or box[3] <= box[1]:
        raise ValueError(f"empty gift: {ident}")
    art = art.crop(box)
    art.thumbnail((360, 360), RESAMP.LANCZOS)
    accent = tint(g["color"])
    (dx,dy), tilt, buoyancy, particle, field = LOOKS[g["motion"]]
    rng = random.Random(ident)
    particles = [tuple(rng.random() for _ in range(5)) for _ in range(68)]
    out = ROOT / "gift-videos" / f"{ident}.mp4"
    # Fast start and broadly supported profile make the short, silent clip suitable for mobile rooms.
    cmd = ["ffmpeg","-hide_banner","-loglevel","error","-y","-f","rawvideo","-pix_fmt","rgb24",
           "-video_size",f"{SIZE}x{SIZE}","-framerate",str(FPS),"-i","pipe:0","-an",
           "-c:v","libx264","-preset","fast","-threads","2","-crf","23","-pix_fmt","yuv420p",
           "-profile:v","main","-movflags","+faststart",str(out)]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    try:
        for frame in range(FRAMES):
            f = frame / (FRAMES - 1)
            enter = ease((f-.015)/.27)
            depart = ease((f-.76)/.24)
            visibility = ease(f/.12) * (1-ease((f-.88)/.12))
            wobble = sin((f-.27)*tau*(2.5 if g["motion"]=="flutter" else 1.2))
            cx = SIZE/2 + dx*(1-enter) - dx*.47*depart + 5*wobble*enter
            cy = SIZE/2 - 12 + dy*(1-enter) - 72*depart + buoyancy*wobble*enter
            scale = .54 + .45*enter + .045*sin(pi*ease((f-.22)/.20)) + depart*.08
            roll = tilt*(1-enter) - tilt*.19*depart + buoyancy/2*wobble*enter
            if g["motion"]=="sand":
                roll += 180*ease((f-.43)/.28) - 180*ease((f-.68)/.22)
            frame_img = background(accent, f, field)
            back = Image.new("RGBA", (SIZE,SIZE))
            draw = ImageDraw.Draw(back)
            strength = visibility * enter
            for a in range(3):
                p = (f * (1.4 + a*.16) + .29*a) % 1
                intensity = sin(pi*p)*strength
                color = rgba(accent, 145*intensity)
                ry = 35 + p * (77 if field in ("ring","halo") else 26)
                rx = 90 + 95*p
                yy = (cy+85) if field in ("ring","speed") else (cy+8)
                if field in ("ring","halo"):
                    draw.arc((cx-rx,yy-ry,cx+rx,yy+ry), 4 + a*95+f*150, 159 + a*95+f*150,
                             fill=color, width=1+a)
                if field == "speed":
                    for j in range(6):
                        x = (j*79 + 620*f*(1+a*.4)) % 620 - 120
                        y = yy - j*28 + a*5
                        draw.line((x,y,x+45+90*p,y-8),rgba(accent,90*intensity),width=a+1)
                if field == "bokeh":
                    circle(draw, cx+(a-1)*102, cy-85+65*p, 8+28*p, rgba(accent,44*intensity))
                if field == "beam":
                    top = cx + 170*sin(tau*(f+a*.12))
                    draw.polygon(((cx,cy+15), (top-26,18), (top+36,18)), fill=rgba(accent,42*intensity))
            frame_img.alpha_composite(back.filter(ImageFilter.GaussianBlur(10)))
            frame_img.alpha_composite(back)
            sprite = art.resize((max(1,round(art.width*scale)),max(1,round(art.height*scale))),RESAMP.LANCZOS)
            sprite = sprite.rotate(roll, RESAMP.BICUBIC, expand=True)
            alpha = sprite.getchannel("A").point(lambda p: round(p*visibility))
            sprite.putalpha(alpha)
            xy = (round(cx-sprite.width/2), round(cy-sprite.height/2))
            shadow = Image.new("RGBA",(SIZE,SIZE))
            halo = Image.new("RGBA",sprite.size,accent)
            halo.putalpha(alpha.point(lambda p: p//3))
            shadow.alpha_composite(halo,xy)
            frame_img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(12)))
            frame_img.alpha_composite(sprite,xy)
            front = Image.new("RGBA", (SIZE,SIZE))
            draw = ImageDraw.Draw(front)
            for j,(a,b,c,d,e) in enumerate(particles):
                birth = .13 + .52*b
                age = (f-birth)/(.29+.25*c)
                if not 0<age<1:
                    continue
                ang = tau*(a+age*.10)
                reach = (72+143*d)*ease(age)
                x, y = cx+cos(ang)*reach, cy+sin(ang)*reach
                if particle in ("ember","fizz","mist","sand"):
                    y -= age*(52+65*e) if particle!="sand" else -age*(42+60*e)
                if particle == "water":
                    y += 46*age**2
                bright = ((1-age)**.8)*ease(age/.18)*visibility
                color = accent if j%3 else (255,244,214)
                ink = rgba(color, (95 if particle=="mist" else 219)*bright)
                size = (2 + e*4)*(1.05-age*.43)
                if particle == "confetti":
                    r = size
                    draw.polygon(((x-r,y-r*.3),(x+r*.3,y-r),(x+r,y+r*.3),(x-r*.3,y+r)),fill=ink)
                elif particle in ("stars","gem"):
                    draw.line((x-size*1.6,y,x+size*1.6,y),ink,width=1)
                    draw.line((x,y-size*1.6,x,y+size*1.6),ink,width=1)
                    circle(draw,x,y,1.3,ink)
                elif particle=="notes":
                    draw.line((x+2,y,x+2,y-10,x+7,y-8),ink,width=2)
                    circle(draw,x,y,2.6,ink)
                elif particle=="water":
                    draw.line((x,y,x+size*cos(ang),y+size*1.9),ink,width=2)
                    circle(draw,x,y,1.5,ink)
                else:
                    circle(draw,x,y,size*(1.8 if particle=="mist" else .65),ink)
            frame_img.alpha_composite(front.filter(ImageFilter.GaussianBlur(5 if particle=="mist" else 2)))
            if particle!="mist":
                frame_img.alpha_composite(front)
            proc.stdin.write(frame_img.convert("RGB").tobytes())
    finally:
        proc.stdin.close()
        if proc.wait():
            raise RuntimeError(f"ffmpeg failed for {ident}")
    print(f"{ident}: {out.stat().st_size:,} bytes",flush=True)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gift_ids", nargs="*")
    parser.add_argument("--jobs", type=int, default=4)
    args=parser.parse_args()
    catalog=json.loads(subprocess.check_output(["node","-p","JSON.stringify(require('./gift-catalog.js'))"],cwd=ROOT))
    gifts={k:v for k,v in catalog.items() if v["active"]}
    if set(args.gift_ids)-gifts.keys():
        parser.error("unknown or retired gift")
    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        list(pool.map(render, ((k,v) for k,v in gifts.items() if not args.gift_ids or k in args.gift_ids)))

if __name__=="__main__":
    main()
