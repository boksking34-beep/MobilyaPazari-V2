import * as T from 'https://cdn.jsdelivr.net/npm/three@0.160.1/build/three.module.js';

const models = {
  rose(group) {
    tube(group, [0,-1.04,0], [.09,.40,0], .046, 0x278747);
    oval(group,-.28,-.57,.03,.36,.095,.17,0x4bc866,-.35);
    oval(group,.35,-.33,.03,.38,.10,.18,0x369d56,.5);
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i < 7; i++) {
        const angle = i * Math.PI * 2 / 7 + layer;
        const radius = layer ? .24 : .42;
        const petal = oval(group,Math.cos(angle)*radius,.35+layer*.25,Math.sin(angle)*radius,
          .28,.36,.17,layer ? 0xff3566 : 0xc90640);
        petal.rotation.set(.35,Math.PI/2-angle,-.32);
      }
    }
    oval(group,0,.65,0,.22,.26,.22,0xff6485);
  },
  heart(group) {
    const path = new T.Shape();
    path.moveTo(0,-.92); path.bezierCurveTo(-.25,-.66,-1.12,-.12,-1.05,.43);
    path.bezierCurveTo(-.99,1,-.30,1.04,0,.55);
    path.bezierCurveTo(.30,1.04,.99,1,1.05,.43);
    path.bezierCurveTo(1.12,-.12,.25,-.66,0,-.92);
    extrusion(group,path,.33,0xf50a48,.11);
  },
  diamond(group) {
    const points = [];
    for (const [radius,y] of [[.57,.58],[.97,.16]]) {
      for (let i=0;i<8;i++) {
        const angle=i*Math.PI/4; points.push([radius*Math.cos(angle),y,radius*Math.sin(angle)]);
      }
    }
    points.push([0,-.95,0],[0,.58,0]);
    const vertices=[], colors=[];
    const facet=(a,b,c,color)=>{
      const tint=new T.Color(color);
      for(const index of [a,b,c]){vertices.push(...points[index]);colors.push(tint.r,tint.g,tint.b);}
    };
    for(let i=0;i<8;i++){
      const j=(i+1)%8;
      facet(17,i,j,0xadefff);facet(i,8+i,j,i%2?0x289beb:0x76dfff);
      facet(j,8+i,8+j,0x136bbd);facet(8+i,16,8+j,i%2?0x075fc9:0x36c6ff);
    }
    const shape=new T.BufferGeometry();
    shape.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
    shape.setAttribute('color',new T.Float32BufferAttribute(colors,3));
    shape.computeVertexNormals();
    group.add(new T.Mesh(shape,new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.19,metalness:.25})));
  },
  money(group) {
    for(let i=0;i<4;i++) {
      const note=new T.Group(); group.add(note);
      note.position.set((i-1.5)*.31,(i-1.5)*.43,i*.14-.2);
      note.rotation.set(.16,i*.22-.3,.23-i*.17);
      box(note,0,0,0,1.24,.61,.055,0x278359);
      box(note,0,0,.035,1.12,.50,.02,0x72b96b);
      box(note,0,0,.052,1.02,.41,.02,0x278359);
      oval(note,0,0,.073,.16,.16,.035,0xffcf48);
    }
  },
  crown(group) {
    const shape = new T.Shape();
    for(const [i,p] of [[-.89,-.60],[.89,-.60],[1,.57],[.52,.24],[.31,.76],[0,.32],[-.31,.76],[-.52,.24],[-1,.57]].entries()){
      if(i===0)shape.moveTo(...p);else shape.lineTo(...p);
    }
    shape.closePath();extrusion(group,shape,.52,0xf7ae21,.055);
    box(group,0,-.43,.31,1.72,.17,.13,0xffcf47);
    [0xe83b67,0x793cfa,0x27b2f8].forEach((color,i)=>oval(group,(i-1)*.43,-.20,.33,.105,.14,.065,color));
  },
  rocket(group) {
    object(group,new T.CapsuleGeometry(.32,1.02,7,24),0,.18,0,0xf1f4ff);
    object(group,new T.ConeGeometry(.32,.49,24),0,1.03,0,0xe5395c);
    oval(group,0,.46,.309,.16,.16,.065,0x159bdd);
    for(let i=0;i<3;i++){
      const angle=i*Math.PI*2/3;const fin=box(group,Math.cos(angle)*.28,-.48,Math.sin(angle)*.28,.43,.35,.085,0xe93455);
      fin.rotation.set(0,-angle,-.47);
    }
    object(group,new T.ConeGeometry(.25,.56,20),0,-.82,0,0xff9412).rotation.z=Math.PI;
    object(group,new T.ConeGeometry(.13,.35,20),0,-.88,.10,0xffed76).rotation.z=Math.PI;
    group.rotation.z=-.25;
  },
  lion(group) {
    for(let i=0;i<12;i++){
      const angle=i*Math.PI/6;
      oval(group,.66*Math.cos(angle),.66*Math.sin(angle),0,.32,.32,.30, i%2?0xb35c15:0xd47c1d);
    }
    oval(group,0,.02,.20,.68,.65,.48,0xeaa63f);
    for(const x of [-.49,.49]){
      oval(group,x,.52,.36,.23,.24,.13,0xf3b14d);
      oval(group,x,.53,.46,.13,.15,.05,0xe08330);
    }
    for(const x of [-.24,.24]){
      oval(group,x,.14,.63,.073,.090,.025,0x37201c);
      oval(group,x*.67,-.24,.61,.25,.20,.17,0xffdf92);
    }
    oval(group,0,-.13,.78,.13,.089,.04,0x713626);
  },
  car(group) {
    box(group,0,-.12,0,1.75,.46,.86,0xeb153f);
    box(group,-.13,.23,0,.95,.34,.70,0xf34057);
    box(group,-.10,.27,.36,.67,.20,.025,0x78ccf4);
    box(group,-.10,.27,-.36,.67,.20,.025,0x78ccf4);
    box(group,.09,.28,0,.67,.21,.66,0x78ccf4);
    for(const x of [-.59,.57])for(const side of [-1,1]){
      object(group,new T.CylinderGeometry(.25,.25,.16,24),x,-.31,side*.43,0x161925).rotation.x=Math.PI/2;
      object(group,new T.CylinderGeometry(.13,.13,.025,18),x,-.31,side*.52,0xa9b7cf).rotation.x=Math.PI/2;
    }
    for(const z of [-.25,.25])box(group,.89,-.07,z,.035,.13,.23,0xfff1a4);
  },
  jet(group) {
    tube(group,[-.02,0,-.98],[.02,0,.93],.15,0xdbe6fe);
    const wing = new T.Shape();
    wing.moveTo(0,.56);wing.lineTo(1,.42);wing.lineTo(1,.14);wing.lineTo(0,-.46);
    wing.lineTo(-1,.14);wing.lineTo(-1,.42);wing.closePath();
    const wings=new T.Group();group.add(wings);extrusion(wings,wing,.075,0xbdcde8,.025);wings.rotation.x=-Math.PI/2;
    const tail = new T.Group();group.add(tail);box(tail,0,0,.76,.67,.07,.31,0x93afd6);
    box(tail,0,.18,.74,.065,.35,.31,0x93afd6);
    oval(group,0,.10,-.67,.12,.074,.21,0x183b70);
    group.rotation.set(-.8,.18,-.15);
  }
};

function object(group, geometry, x, y, z, color) {
  const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color, roughness: .34, metalness: .18 }));
  mesh.position.set(x,y,z);group.add(mesh);return mesh;
}
function oval(group,x,y,z,a,b,c,color,angle=0){
  const mesh=object(group,new T.SphereGeometry(1,20,14),x,y,z,color);
  mesh.scale.set(a,b,c);mesh.rotation.z=angle;return mesh;
}
function box(group,x,y,z,a,b,c,color){return object(group,new T.BoxGeometry(a,b,c),x,y,z,color);}
function tube(group,from,to,radius,color){
  const a=new T.Vector3(...from), b=new T.Vector3(...to);
  const midpoint=a.clone().add(b).multiplyScalar(.5);
  const mesh=object(group,new T.CylinderGeometry(radius,radius,a.distanceTo(b),18),...midpoint.toArray(),color);
  mesh.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),b.sub(a).normalize());
}
function extrusion(group,shape,depth,color,bevel){
  return object(group,new T.ExtrudeGeometry(shape,{depth,bevelThickness:bevel,bevelSize:bevel,bevelSegments:3}),
    0,0,-depth/2,color);
}

const scene = new T.Scene();
scene.add(new T.HemisphereLight(0xebf4ff,0x514160,2.2));
for(const [position,color,intensity] of [[[3,5,5],0xffe5bd,3],[[-3,1,-4],0x90bcff,3]]){
  const lamp=new T.DirectionalLight(color,intensity);lamp.position.set(...position);scene.add(lamp);
}
const camera=new T.PerspectiveCamera(37,1,.1,25);
camera.position.set(.12,.48,5.1);camera.lookAt(0,0,0);
const assets=new Map(), thumbnails=new Map();
let renderer, playing;
function frame(id,size,angle) {
  if(!renderer) {
    renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
    renderer.setClearColor(0,0);
    renderer.toneMapping=T.ACESFilmicToneMapping;
  }
  if(!assets.has(id)){
    const spin=new T.Group();const model=new T.Group();models[id](model);spin.add(model);assets.set(id,spin);
  }
  const asset=assets.get(id); asset.rotation.y=angle;
  if(renderer.domElement.width!==size)renderer.setSize(size,size,false);
  scene.add(asset);renderer.render(scene,camera);scene.remove(asset);
  return renderer.domElement;
}
export function thumbnail(id) {
  if(!thumbnails.has(id))thumbnails.set(id,frame(id,96,.40).toDataURL('image/png'));
  return thumbnails.get(id);
}
export function play(id, container, duration, still) {
  if(playing)cancelAnimationFrame(playing);
  const screen=document.createElement('canvas');
  const size=360;screen.width=size;screen.height=size;
  screen.style.width='min(72vw,330px)';
  screen.setAttribute('aria-hidden','true');
  const context=screen.getContext('2d');
  const draw=angle=>{context.clearRect(0,0,size,size);context.drawImage(frame(id,size,angle),0,0);};
  draw(.4);container.replaceChildren(screen);
  if(still)return;
  const start=performance.now();
  function animate(at){
    if(!screen.isConnected||at-start>=duration)return;
    draw(.4+(at-start)/duration*Math.PI*2);
    playing=requestAnimationFrame(animate);
  }
  playing=requestAnimationFrame(animate);
}
