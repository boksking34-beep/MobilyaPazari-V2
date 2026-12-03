#!/usr/bin/env python3
"""Synthesize the original PartyGo entrance sound effects and synchronized impact cues."""
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy.signal import butter,sosfilt,sawtooth

ROOT=Path(__file__).resolve().parents[1]
RATE=32000
SECONDS=10
timing=json.loads((ROOT/'entry-source'/'impact-timing.json').read_text())
out=ROOT/'entry-audio'
out.mkdir(exist_ok=True)

def band(signal,lo,hi):
 return sosfilt(butter(2,[lo,hi],fs=RATE,btype='bandpass',output='sos'),signal)

def vector(secs):
 return np.arange(round(secs*RATE))/RATE

def shape(t,attack,hold,tail):
 return np.minimum(1,t/attack)*np.exp(-np.maximum(0,t-hold)/tail)

def make(key,impacts):
 rng=np.random.default_rng(131+list(timing).index(key))
 mix=np.zeros(RATE*SECONDS)
 def add(when,clip,volume=1):
  a=round(when*RATE);clip=clip[:len(mix)-a];mix[a:a+len(clip)]+=clip*volume
 t=vector(8.8)
 air=band(rng.normal(0,1,len(t)),55,470)
 add(.2,air*shape(t,1.45,5.2,1.0)*(.53+.47*np.sin(t*np.pi*.45)**2),.113)
 for n,(impact,amp) in enumerate(impacts):
  p=vector(.49)
  f=(76-11*n)*p-30*p*p
  raw=rng.normal(0,1,len(p))
  low=(np.sin(2*np.pi*f)+.33*np.sin(2*np.pi*(154*p-70*p*p)))*np.exp(-p*16)
  gravel=(band(raw,120,720)*.75+band(raw,750,2400)*.21)*np.exp(-p*24)
  add(impact,(low*.7+gravel)*shape(p,.010,.05,.16),amp*.52)
 if key in ('spotlight','management'):
  for offset,length,weight in ((4.95 if key=='management' else 4.64,1.7,1),(6.78,1.1,.47)):
   t=vector(length)
   noise=rng.normal(0,1,len(t))
   frequency=(68 if key=='management' else 79)-19*t+4.0*np.sin(t*18)
   phase=np.cumsum(frequency)/RATE
   voiced=sawtooth(2*np.pi*phase,width=.30)
   chorus=(band(voiced+noise*.24,120,410)*.7+band(voiced+noise*.67,450,1150)*.65+
      band(noise,1300,2700)*.48)
   pulse=.59+.41*np.sin((2*np.pi)*(11.8*t-1.8*t*t))**2
   add(offset,(chorus+.20*np.sin(2*np.pi*phase))*pulse*shape(t,.17,.49,.32),weight*.51)
 elif key=='gold':
  t=vector(2.75)
  hiss=band(rng.normal(0,1,len(t)),1850,8000)
  add(3.49,hiss*shape(t,.32,1.21,.43)*(.62+.38*np.sin(18*t)**2),.33)
 elif key=='aurora':
  for when,amp in impacts:
   t=vector(.38)
   crack=band(rng.normal(0,1,len(t)),1100,5600)*np.exp(-t*30)
   click=np.sin(2*np.pi*183*t)*np.exp(-27*t)
   add(when,shape(t,.004,.03,.09)*(.75*crack+click*.32),amp*.52)
 elif key=='eclipse':
  for when,amp in impacts:
   t=vector(.57)
   metal=sum(np.sin(2*np.pi*f*t)*np.exp(-t*d) for f,d in [(271,10),(437,12),(682,15),(961,22)])
   clank=band(rng.normal(0,1,len(t)),310,2400)*np.exp(-t*27)
   add(when+.025,shape(t,.012,.07,.12)*(.38*metal+.28*clank),amp*.46)
 mix[-16000:]*=np.linspace(1,0,16000)
 peak=max(1e-6,np.max(np.abs(mix)))
 mix*=min(1,.53/peak)
 result=(mix*32767).astype('<i2')
 subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y','-f','s16le','-ar',str(RATE),'-ac','1','-i','pipe:0',
  '-c:a','libmp3lame','-b:a','80k',str(out/f'{key}.mp3')],input=result.tobytes(),check=True)
 print(key,round(20*np.log10(max(1e-6,np.max(np.abs(mix)))),1),'dBFS')

if __name__=='__main__':
 for name,schedule in timing.items():
  make(name,schedule)
