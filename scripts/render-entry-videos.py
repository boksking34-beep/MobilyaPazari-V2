#!/usr/bin/env python3
"""Build silent mobile clips from the PartyGo cinematic atlas and management artwork."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from math import cos, exp, pi, sin
from pathlib import Path
from random import Random
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

W,H,FPS=640,360,24
ROOT=Path(__file__).resolve().parents[1]
LOOKS={
 'spotlight':(0,(90,195,255),75),
 'gold':(1,(255,184,70),75),
 'aurora':(2,(89,225,176),75),
 'eclipse':(3,(255,171,61),75),
 'management':(None,(255,170,67),96),
}
Y,X=np.ogrid[-1:1:complex(0,H),-1:1:complex(0,W)]
VIGNETTE=np.clip(1-.32*(X**2+Y**2),.46,1)
def ease(x):
 x=max(0,min(x,1))
 return x*x*(3-2*x)
def render(job):
 key,atlas,admin,nasa=job
 index,color,count=LOOKS[key]
 if index is None:
  src=Image.open(admin).convert('RGB')
 else:
  src=Image.open(atlas).convert('RGB')
  x,y=index%2,index//2
  x0,x1=src.width*x//2,src.width*(x+1)//2
  y0,y1=src.height*y//2,src.height*(y+1)//2
  src=src.crop((x0+4,y0+4,x1-4,y1-4))
 src=ImageOps.fit(src,(W+120,H+68),Image.Resampling.LANCZOS,centering=(.5,.48))
 film=None
 if key in ('aurora','eclipse') and nasa and (nasa/f'{key}.webm').exists():
  seek='9' if key=='aurora' else '2'
  raw=subprocess.check_output(['ffmpeg','-v','error','-ss',seek,'-i',str(nasa/f'{key}.webm'),
    '-an','-t','4','-vf',f'fps={FPS},scale={W}:{H}', '-f','rawvideo','-pix_fmt','rgb24','pipe:1'])
  if len(raw)>=W*H*3:
   film=np.frombuffer(raw,dtype=np.uint8).reshape(-1,H,W,3)
 rng=Random(key)
 dust=[tuple(rng.random() for _ in range(6)) for _ in range(95 if key=='management' else 62)]
 dst=ROOT/'entry-videos'/f'{key}.mp4'
 p=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24',
    '-video_size',f'{W}x{H}','-framerate',str(FPS),'-i','pipe:0','-an','-c:v','libx264','-crf','24',
    '-preset','fast','-threads','2','-profile:v','main','-pix_fmt','yuv420p','-movflags','+faststart',str(dst)],stdin=subprocess.PIPE)
 try:
  for frame in range(count):
   t=frame/(count-1)
   opening=ease((t-.16)/.55)
   reveal=ease(t/.22)
   fade=1-.75*ease((t-.79)/.21)
   inset=round((.06+.44*ease(t))*120)
   pan=round((sin(pi*t)-.3)*(12 if key=='aurora' else 5))
   img=src.crop((inset+pan,inset//2,W+120-inset+pan,H+68-inset//2)).resize((W,H),Image.Resampling.BICUBIC)
   base=np.asarray(img).astype(np.float32)
   if film is not None:
    # Real NASA motion composited as a soft light layer on the original artwork.
    layer=film[min(frame,len(film)-1)].astype(np.float32)
    base=np.maximum(base,layer*(.78 if key=='aurora' else .69))
   if key=='management':
    shift=round(43*opening)
    if shift:
     left=base[:,:W//2].copy();right=base[:,W//2:].copy()
     base[:,:W//2-shift]=left[:,shift:]
     base[:,W//2+shift:]=right[:,:W//2-shift]
     base[:,W//2-shift:W//2+shift]*=.32
    slit=np.exp(-(X/(.016+.16*opening))**2-(Y*.63)**2)
    glow=slit*(.25+.58*opening)+np.exp(-((X*2.2)**2+(Y+.23)**2)*2)*opening*.22
   elif key in ('spotlight','gold'):
    mid=.52-.39*opening
    left=np.exp(-((X+mid+.20*Y)/(.04+.08*opening))**2)
    right=np.exp(-((X-mid-.20*Y)/(.04+.08*opening))**2)
    glow=(left+right)*np.exp(-((Y+.36)*1.18)**2)*(.15 if key=='spotlight' else .24)
   elif key=='aurora':
    ribbon=.06*np.sin(4*X-pi*t)+.11*np.cos(5.8*X+pi*t)-.24
    glow=np.exp(-((Y-ribbon)**2)*38)*(.29+.16*opening)
   else:
    ring=np.sqrt((1.77*X)**2+(Y+.06)**2)
    glow=np.exp(-((ring-.42-.14*opening)**2)*295)*(.22+.20*opening)
   img=Image.fromarray(np.uint8(np.clip((base+glow[...,None]*np.asarray(color))*
       VIGNETTE[...,None]*(.24+.76*reveal)*fade,0,255))).convert('RGBA')
   particles=Image.new('RGBA',(W,H))
   d=ImageDraw.Draw(particles)
   for a,b,c,q,e,f in dust:
    z=(t*1.12+b)%1
    px=(a*W+(a-.5)*opening*(85 if key=='management' else 45)+sin(t*7+e*12)*10)
    py=c*H-(17+100*q)*z
    r=.7+e*2.7
    alpha=int(max(0,sin(pi*z))*reveal*fade*(36+110*f))
    d.ellipse((px-r,py-r,px+r,py+r),fill=(*color,alpha))
   img.alpha_composite(particles.filter(ImageFilter.GaussianBlur(3)))
   img.alpha_composite(particles)
   p.stdin.write(img.convert('RGB').tobytes())
 finally:
  p.stdin.close()
  if p.wait():raise RuntimeError(f'ffmpeg failed for {key}')
 print(key,dst.stat().st_size,flush=True)

if __name__=='__main__':
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('atlas',type=Path)
 parser.add_argument('management',type=Path)
 parser.add_argument('--nasa',type=Path)
 args=parser.parse_args()
 (ROOT/'entry-videos').mkdir(exist_ok=True)
 with ProcessPoolExecutor(max_workers=5) as pool:
  list(pool.map(render,((key,args.atlas,args.management,args.nasa) for key in LOOKS)))
