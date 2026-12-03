#!/usr/bin/env python3
"""Build silent mobile clips from the PartyGo cinematic atlas and management artwork."""
import argparse
import json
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
 'spotlight':(0,(90,195,255),240),
 'gold':(1,(255,184,70),240),
 'aurora':(2,(89,225,176),240),
 'eclipse':(3,(255,171,61),240),
 'management':(None,(255,170,67),240),
}
BASE_LOOKS=tuple(LOOKS)
LOOKS.update({key+'-portrait':LOOKS[key] for key in BASE_LOOKS})
IMPACTS=json.loads((ROOT/'entry-source'/'impact-timing.json').read_text())
def ease(x):
 x=max(0,min(x,1))
 return x*x*(3-2*x)
def render(job):
 key,atlas,admin,nasa,dragon_path,creatures,winged=job
 base_key=key.removesuffix('-portrait')
 management=base_key=='management'
 W,H=(360,640) if key.endswith('-portrait') else (640,360)
 Y,X=np.ogrid[-1:1:complex(0,H),-1:1:complex(0,W)]
 vignette=np.clip(1-.32*(X**2+Y**2),.46,1)
 index,color,count=LOOKS[key]
 def cutout(path,cell=None):
  if not path:return None
  asset=Image.open(path).convert('RGBA')
  if cell is not None:
   x,y=cell%2,cell//2
   asset=asset.crop((asset.width*x//2,asset.height*y//2,asset.width*(x+1)//2,asset.height*(y+1)//2))
  asset=asset.crop(asset.getbbox(alpha_only=True))
  asset.thumbnail((int(W*(.96 if W<H else .82)),int(H*.74)),Image.Resampling.LANCZOS)
  return asset
 dragon=cutout(dragon_path) if management else None
 creature=cutout(winged if management else creatures,None if management else index)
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
 if base_key in ('aurora','eclipse') and nasa and (nasa/f'{base_key}.webm').exists():
  seek='9' if base_key=='aurora' else '2'
  raw=subprocess.check_output(['ffmpeg','-v','error','-ss',seek,'-i',str(nasa/f'{base_key}.webm'),
    '-an','-t','4','-vf',f'fps={FPS},scale={W}:{H}', '-f','rawvideo','-pix_fmt','rgb24','pipe:1'])
  if len(raw)>=W*H*3:
   film=np.frombuffer(raw,dtype=np.uint8).reshape(-1,H,W,3)
 rng=Random(key)
 dust=[tuple(rng.random() for _ in range(6)) for _ in range(95 if management else 62)]
 dst=ROOT/'entry-videos'/f'{key}.mp4'
 p=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24',
    '-video_size',f'{W}x{H}','-framerate',str(FPS),'-i','pipe:0','-an','-c:v','libx264','-crf','27' if management else '24',
    '-preset','fast','-threads','2','-profile:v','main','-pix_fmt','yuv420p','-movflags','+faststart',str(dst)],stdin=subprocess.PIPE)
 try:
  for frame in range(count):
   t=frame/(count-1)
   opening=ease((t-.16)/.55)
   reveal=ease(t/.22)
   fade=1-.75*ease((t-.79)/.21)
   inset=round((.06+.44*ease(t))*120)
   pan=round((sin(pi*t)-.3)*(12 if base_key=='aurora' else 5))
   img=src.crop((inset+pan,inset//2,W+120-inset+pan,H+68-inset//2)).resize((W,H),Image.Resampling.BICUBIC)
   base=np.asarray(img).astype(np.float32)
   if film is not None:
    # Real NASA motion composited as a soft light layer on the original artwork.
    layer=film[min(frame,len(film)-1)].astype(np.float32)
    base=np.maximum(base,layer*(.78 if base_key=='aurora' else .69))
   if management:
    shift=round(43*opening)
    if shift:
     left=base[:,:W//2].copy();right=base[:,W//2:].copy()
     base[:,:W//2-shift]=left[:,shift:]
     base[:,W//2+shift:]=right[:,:W//2-shift]
     base[:,W//2-shift:W//2+shift]*=.32
    slit=np.exp(-(X/(.016+.16*opening))**2-(Y*.63)**2)
    glow=slit*(.25+.58*opening)+np.exp(-((X*2.2)**2+(Y+.23)**2)*2)*opening*.22
   elif base_key in ('spotlight','gold'):
    mid=.52-.39*opening
    left=np.exp(-((X+mid+.20*Y)/(.04+.08*opening))**2)
    right=np.exp(-((X-mid-.20*Y)/(.04+.08*opening))**2)
    glow=(left+right)*np.exp(-((Y+.36)*1.18)**2)*(.15 if base_key=='spotlight' else .24)
   elif base_key=='aurora':
    ribbon=.06*np.sin(4*X-pi*t)+.11*np.cos(5.8*X+pi*t)-.24
    glow=np.exp(-((Y-ribbon)**2)*38)*(.29+.16*opening)
   else:
    ring=np.sqrt((1.77*X)**2+(Y+.06)**2)
    glow=np.exp(-((ring-.42-.14*opening)**2)*295)*(.22+.20*opening)
   img=Image.fromarray(np.uint8(np.clip((base+glow[...,None]*np.asarray(color))*
       vignette[...,None]*(.24+.76*reveal)*fade,0,255))).convert('RGBA')
   seconds=t*10
   if dragon:
    emerges=ease((seconds-.50)/1.40)
    seen=.78*ease((seconds-.55)/.65)*(1-ease((seconds-2.18)/1.14))
    wingbeat=sin((t-.22)*pi*5.3)*.045*emerges
    zoom=.24+.64*emerges
    dw=max(1,round(dragon.width*zoom*(1+wingbeat)))
    dh=max(1,round(dragon.height*zoom*(1-wingbeat*.5)))
    sprite=dragon.resize((dw,dh),Image.Resampling.LANCZOS)
    sprite=sprite.rotate(8*sin(t*pi*1.8)*(1-emerges)-2.4*sin(t*pi*3)*emerges,
                         resample=Image.Resampling.BICUBIC,expand=True)
    alpha=sprite.getchannel('A')
    point=(round(W*.5-sprite.width*.5+sin(pi*t)*W*.024),
           round(H*(.41+.050*emerges)-sprite.height*.5-sin(pi*emerges)*H*.070))
    aura=Image.new('RGBA',sprite.size,(255,142,38))
    aura.putalpha(alpha.point(lambda x:round(x*seen*.48)))
    halo=Image.new('RGBA',(W,H))
    halo.alpha_composite(aura,point)
    img.alpha_composite(halo.filter(ImageFilter.GaussianBlur(11)))
    sprite.putalpha(alpha.point(lambda x:round(x*seen)))
    img.alpha_composite(sprite,point)
   if creature:
    impact=IMPACTS[base_key][0][0]
    main_jump=base_key in ('spotlight','management')
    windup=ease((seconds-(2.60 if management else 1.50))/(impact-(2.60 if management else 1.50)))
    present=ease((seconds-(2.55 if management else 1.28))/.95)*(1-ease((seconds-8.72)/1.20))
    strike=max(0,1-abs(seconds-impact)/(.40 if base_key in ('gold','aurora') else .68))
    step=sum(amp*exp(-((seconds-start)/.20)**2) for start,amp in IMPACTS[base_key])
    arc=sin(pi*windup) if main_jump and seconds<impact else 0
    zoom=.24+.72*windup+.10*strike+.025*step
    yaw=sin((seconds-impact)*3.2)*(.05 if base_key=='gold' else .026)
    wing=sin(seconds*3.7)*.044 if management else 0
    cw=max(1,round(creature.width*zoom*(1+yaw+wing)))
    ch=max(1,round(creature.height*zoom*(1-yaw*.52-wing*.43)))
    sprite=creature.resize((cw,ch),Image.Resampling.LANCZOS)
    rot=(3 if base_key=='aurora' else 1.8)*sin(seconds*(4.5 if step>.3 else 1.1))*(.4+.6*windup)
    sprite=sprite.rotate(rot,Image.Resampling.BICUBIC,expand=True)
    alpha=sprite.getchannel('A')
    x=W*.50+(.035 if base_key=='gold' else .018)*W*sin(seconds*1.9)
    y=H*(.55-.155*arc-.05*strike+.012*step)
    point=(round(x-sprite.width*.5),round(y-sprite.height*.5))
    aura=Image.new('RGBA',sprite.size,color)
    aura.putalpha(alpha.point(lambda p:round(p*present*(.26+.18*step))))
    fog=Image.new('RGBA',(W,H))
    fog.alpha_composite(aura,point)
    img.alpha_composite(fog.filter(ImageFilter.GaussianBlur(13)))
    sprite.putalpha(alpha.point(lambda p:round(p*present)))
    img.alpha_composite(sprite,point)
   particles=Image.new('RGBA',(W,H))
   d=ImageDraw.Draw(particles)
   for a,b,c,q,e,f in dust:
    z=(t*1.12+b)%1
    px=(a*W+(a-.5)*opening*(85 if management else 45)+sin(t*7+e*12)*10)
    py=c*H-(17+100*q)*z
    r=.7+e*2.7
    alpha=int(max(0,sin(pi*z))*reveal*fade*(36+110*f))
    d.ellipse((px-r,py-r,px+r,py+r),fill=(*color,alpha))
   img.alpha_composite(particles.filter(ImageFilter.GaussianBlur(3)))
   img.alpha_composite(particles)
   # Compact camera impulses occur on the same exact seconds as the audio hits.
   sx=sy=0.
   for hit,amp in IMPACTS[base_key]:
    d=seconds-hit
    if 0<=d<.55:
     sx+=W*.028*amp*sin(d*92)*exp(-d*10)
     sy+=H*.025*amp*sin(d*74+pi/3)*exp(-d*10)
   if sx or sy:
    ox,oy=round(sx),round(sy)
    blown=img.resize((W+36,H+40),Image.Resampling.BICUBIC)
    img=blown.crop((18-ox,20-oy,18-ox+W,20-oy+H))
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
 parser.add_argument('--dragon',type=Path)
 parser.add_argument('--creatures',type=Path)
 parser.add_argument('--winged',type=Path)
 parser.add_argument('--only',nargs='+',choices=tuple(LOOKS))
 args=parser.parse_args()
 (ROOT/'entry-videos').mkdir(exist_ok=True)
 with ProcessPoolExecutor(max_workers=5) as pool:
  list(pool.map(render,((key,args.atlas,args.management,args.nasa,args.dragon,args.creatures,args.winged) for key in (args.only or LOOKS))))
