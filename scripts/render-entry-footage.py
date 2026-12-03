#!/usr/bin/env python3
"""Cut actual moving camera footage for the five PartyGo entrances; add original visual effects."""
from concurrent.futures import ProcessPoolExecutor
from math import exp, pi, sin
from pathlib import Path
from random import Random
import argparse
import json
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

ROOT=Path(__file__).resolve().parents[1]
FPS=24
COUNT=240
TIMING=json.loads((ROOT/'entry-source'/'impact-timing.json').read_text())
# clip, source start, source length, subject centres through time, grade.
LOOKS={
 'spotlight':('realTiger.mp4',9.1,11.0,[.55,.56,.58,.61,.59],(.96,1.00,1.08)),
 'gold':('snake.webm',10.5,10.0,[.48,.49,.53,.54,.56],(1.10,1.01,.88)),
 'aurora':('scorpReal.mp4',9.1,12.0,[.51,.55,.56,.55,.55],(.92,1.02,1.12)),
 'eclipse':('warrior.mp4',5.7,11.1,[.69,.74,.77,.80,.79],(.92,1.04,1.10)),
 'management':('forestTiger.mp4',.06,10.05,[.603,.587,.565,.548,.55],(1.15,1.04,.89)),
}
R=Image.Resampling
def ease(t):
 t=min(1,max(0,t));return t*t*(3-2*t)
def position(points,t):
 return float(np.interp(t,np.linspace(0,1,len(points)),points))
def decode(path,begin,duration,zoom=1):
 # A camera frame is used for every rendered frame. No poster or freeze frame fills the ten seconds.
 cv='fps=24,scale=896:896:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1'
 if abs(duration-10)>.01:cv=f'setpts={10/duration}*(PTS-STARTPTS),'+cv
 sizes=subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height',
                                '-of','csv=p=0',str(path)],text=True).splitlines()[0].split(',')
 ow,oh=map(int,sizes[:2]);s=min(896/ow,896/oh);w=int(ow*s)//2*2;h=int(oh*s)//2*2
 # Explicit dimensions also handle transcodes that round an odd size differently.
 cv=cv.replace('scale=896:896:force_original_aspect_ratio=decrease:force_divisible_by=2',f'scale={w}:{h}')
 proc=subprocess.Popen(['ffmpeg','-v','error','-threads','2','-ss',str(begin),'-i',str(path),'-filter_threads','2',
                        '-an','-vf',cv,'-frames:v','240','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],stdout=subprocess.PIPE)
 return proc,w,h

def wings(sprite):
 img=Image.open(sprite).convert('RGBA')
 w,h=img.size
 left=img.crop((0,0,round(w*.36),round(h*.59)))
 right=img.crop((round(w*.64),0,w,round(h*.59)))
 return left.crop(left.getbbox(alpha_only=True)), right.crop(right.getbbox(alpha_only=True))
def render(job):
 theme,portrait,source_dir,out_dir=job
 name,begin,duration,anchors,colors=LOOKS[theme]
 W,H=(360,640) if portrait else (640,360)
 src,iw,ih=decode(source_dir/name,begin,duration)
 X,Y=np.meshgrid(np.linspace(-1,1,W),np.linspace(-1,1,H))
 falloff=np.clip(1-.22*(X*X+Y*Y),.61,1)
 admin=theme=='management'
 opening=ImageOps.fit(Image.open(ROOT/'entry-source'/'management.webp').convert('RGB'),(W,H),R.LANCZOS) if admin else None
 ls,rs=wings(ROOT/'entry-source'/'management-winged-tiger.webp') if admin else (None,None)
 seed=Random(theme)
 sparks=[(seed.random(),seed.random(),seed.random(),seed.random()) for _ in range(18 if admin else 7)]
 export=out_dir/(theme+('-portrait' if portrait else '')+'.mp4')
 enc=subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pixel_format','rgb24',
   '-video_size',f'{W}x{H}','-framerate','24','-i','pipe:0','-an','-c:v','libx264','-crf','27',
   '-maxrate','700k','-bufsize','220k','-preset','fast','-threads','2','-profile:v','main','-pix_fmt','yuv420p',
   '-movflags','+faststart',str(export)],stdin=subprocess.PIPE)
 try:
  ax=ay=None
  for f in range(COUNT):
   raw=src.stdout.read(iw*ih*3)
   if len(raw)!=iw*ih*3: raise RuntimeError(f'{theme}: incomplete filmed source at frame {f}')
   t=f/FPS
   n=f/(COUNT-1)
   sx=sy=0.
   for hit,weight in TIMING[theme]:
    d=t-hit
    if 0<=d<.55:
     sx+=W*.026*weight*sin(d*86)*exp(-d*10)
     sy+=H*.021*weight*sin(d*70+.84)*exp(-d*11)
   focus=position(anchors,n)
   vertical={'spotlight':.50,'gold':.48,'aurora':.48,'eclipse':.51,'management':.51}[theme]
   if theme=='aurora':
    # Track the fluorescent green-blue animal, not the violet rocks around it.
    pixels=np.frombuffer(raw,dtype=np.uint8).reshape(ih,iw,3)[::3,::3].astype(np.float32)
    rr,gg,bb=pixels.transpose(2,0,1)
    weight=np.maximum(0,gg-.56*bb-.21*rr-14)**2
    confidence=weight.sum()
    if confidence>1200:
     yy,xx=np.indices(weight.shape)
     nx=float((xx*weight).sum()/confidence)*3/iw
     ny=float((yy*weight).sum()/confidence)*3/ih
     ax=nx if ax is None else ax*.80+nx*.20
     ay=ny if ay is None else ay*.80+ny*.20
    if ax is not None:focus,vertical=ax,ay
   growth={
    'spotlight':1.11+.25*ease(n), 'gold':1.12+.12*ease(n),'aurora':1.45+.17*ease(n),
    'eclipse':1.10+.10*ease(n),'management':1.17+.45*ease((t-2.5)/2.3),
   }[theme]
   # A short lens move on the actual footage is synchronized to the scored impact.
   if admin:growth+=.14*exp(-((t-4.41)/.25)**2)
   width=int(min(iw,ih*W/H)/growth)
   height=int(width*H/W)
   center_x=iw*focus
   center_y=ih*vertical
   x=round(max(0,min(iw-width,center_x-width/2-sx*width/W)))
   y=round(max(0,min(ih-height,center_y-height/2-sy*height/H)))
   photo=Image.frombytes('RGB',(iw,ih),raw).crop((x,y,x+width,y+height)).resize((W,H),R.BICUBIC)
   rgb=np.asarray(photo).astype(np.float32)
   lum=rgb.mean(axis=2,keepdims=True)
   sat=.73 if admin else .82
   gain=.70+.30*ease(t/.65)
   fade=1-.52*ease((t-9.55)/.45)
   graded=np.clip(((rgb*sat+lum*(1-sat)-20)*1.13+15)*np.asarray(colors)*falloff[...,None]*gain*fade,0,255)
   img=Image.fromarray(graded.astype(np.uint8)).convert('RGBA')
   if admin:
    # The wings are an original keyed overlay. The tiger under and between them stays live footage.
    wing_vis=ease((t-1.25)/.70)*(1-ease((t-8.7)/1.28))
    width_px=round(W*(.29+.06*ease(t/6)+.025*sin(t*2.0)))
    neck_x=np.clip((center_x-x)*W/width,W*.38,W*.63)
    root_y=H*(.55-.030*ease(t/7))+3*sin(t*4.2)+sy
    for wing,direction in [(ls,-1),(rs,1)]:
     height_px=round(width_px*wing.height/wing.width*.92)
     wing=wing.resize((width_px,max(1,height_px)),R.LANCZOS)
     wing=wing.rotate(direction*(5.6*sin(t*2.8)+2.8),resample=R.BICUBIC,expand=True)
     wing.putalpha(wing.getchannel('A').point(lambda a:round(a*wing_vis*.88)))
     xx=round(neck_x+direction*W*.11-(wing.width if direction==-1 else 0))
     yy=round(root_y-wing.height*.67)
     img.alpha_composite(wing,(xx,yy))
    if t<1.86:
     # Retracting doorway panels reveal moving wildlife from the very first opening.
     delta=round(W*.59*ease((t+.13)/1.78))
     dl=opening.crop((0,0,W//2,H)).convert('RGBA')
     dr=opening.crop((W//2,0,W,H)).convert('RGBA')
     img.alpha_composite(dl,(-delta,0));img.alpha_composite(dr,(W//2+delta,0))
   glows=Image.new('RGBA',(W,H))
   ed=ImageDraw.Draw(glows)
   pressure=sum(weight*exp(-((t-hit-.08)/.15)**2) for hit,weight in TIMING[theme])
   if pressure>.015:
    color=(255,190,92) if admin else (135,185,245)
    for a,b,c,e in sparks:
     xx=(a+.028*n*(a-.5))*W;yy=(b+.080*sin(t*.67+c*3.3))*H
     r=.8+e*1.8
     ed.ellipse((xx-r,yy-r,xx+r,yy+r),fill=(*color,round(min(155,pressure*(40+85*c)))))
    img.alpha_composite(glows.filter(ImageFilter.GaussianBlur(3)));img.alpha_composite(glows)
   enc.stdin.write(img.convert('RGB').tobytes())
 finally:
  src.stdout.close()
  src.wait()
  enc.stdin.close()
  if enc.wait()!=0:raise RuntimeError(f'encode failed: {export}')
 print(export.name,export.stat().st_size,flush=True)

if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__)
 p.add_argument('source_dir',type=Path)
 p.add_argument('--out',type=Path,default=ROOT/'entry-videos')
 p.add_argument('--only',nargs='+',choices=tuple(LOOKS))
 p.add_argument('--portrait-only',action='store_true')
 args=p.parse_args()
 args.out.mkdir(parents=True,exist_ok=True)
 with ProcessPoolExecutor(max_workers=4) as pool:
  list(pool.map(render,((key,portrait,args.source_dir,args.out) for key in (args.only or LOOKS)
                        for portrait in ([True] if args.portrait_only else [False,True]))))
