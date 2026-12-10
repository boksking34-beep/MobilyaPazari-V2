'use strict';
// Renders two lightweight motion studies of the fictional project portrait.
const {execFileSync,spawn}=require('node:child_process');
const {once}=require('node:events');
const W=720,H=480,F=24, N=72;
const input=execFileSync('ffmpeg',['-v','error','-i','tombala-defne.webp','-vf','scale=720:480','-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{maxBuffer:4*1024*1024});
const sin=Math.sin, PI=Math.PI, exp=Math.exp, smooth=x=>{x=Math.max(0,Math.min(1,x));return x*x*(3-2*x)};
const pulse=(t,a,w)=>exp(-0.5*((t-a)/w)**2);
const dims=Array.from({length:W*H},(_,i)=>i%W);
function spot(x,y,a,b,w,h){return exp(-.5*(((x-a)/w)**2+((y-b)/h)**2))}
async function render(mode) {
 const out='defne-'+mode+'.mp4';
 const p=spawn('ffmpeg',['-v','error','-y','-f','rawvideo','-pixel_format','rgb24','-video_size',W+'x'+H,'-framerate',String(F),'-i','pipe:0','-an','-c:v','libx264','-preset','medium','-crf','27','-pix_fmt','yuv420p','-movflags','+faststart',out],{stdio:['pipe','ignore','inherit']});
 const ended=once(p,'exit');
 for(let i=0;i<N;i++){
  const t=i/N, k=2*PI*t;
  const headX=2.8*sin(k),headY=2.1*sin(k+1.05);
  const handX=4.5*sin(k+.8),handY=4.2*sin(k+1.5);
  const blink=.72*(pulse(t,.31,.020)+pulse(t,.81,.026));
  const syllables=mode==='talk'?(0.20+0.80*Math.abs(sin(k*6+0.65))) * smooth(t/.10)*smooth((1-t)/.10):0;
  const zoom=1.019+.008*(1-Math.cos(k));
  const frame=Buffer.allocUnsafe(input.length);
  for(let j=0;j<W*H;j++){
   const x=dims[j], y=(j/W)|0;
   const h=spot(x,y,404,176,112,129),a=spot(x,y,152,235,59,70);
   const eyeL=spot(x,y,370,153,20,11),eyeR=spot(x,y,449,136,18,10);
   const mouth=spot(x,y,435,229,30,17),jaw=spot(x,y,437,254,42,27);
   let xx=(x-W/2)/zoom+W/2-headX*h-handX*a;
   let yy=(y-H/2)/zoom+H/2-headY*h-handY*a;
   yy+=blink*((y-153)*eyeL+(y-136)*eyeR);
   yy-=syllables*(5.5*smooth((y-220)/22)*mouth+2.0*jaw);
   xx+=1.6*syllables*Math.tanh((x-435)/18)*mouth;
   xx=Math.max(0,Math.min(W-1.001,xx));yy=Math.max(0,Math.min(H-1.001,yy));
   const X=xx|0,Y=yy|0, dx=xx-X,dy=yy-Y,m=(Y*W+X)*3,n=m+W*3,d=j*3;
   for(let c=0;c<3;c++)frame[d+c]=(input[m+c]*(1-dx)+input[m+c+3]*dx)*(1-dy)+(input[n+c]*(1-dx)+input[n+c+3]*dx)*dy;
  }
  if(!p.stdin.write(frame))await once(p.stdin,'drain');
 }
 p.stdin.end();
 const [code]=await ended;if(code!==0)throw Error('FFmpeg failed');
}
(async()=>{await render('idle');await render('talk')})().catch(e=>{console.error(e);process.exitCode=1});
