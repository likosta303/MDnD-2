// Original polyhedral meshes, quaternion rotations and deterministic animation math.
export type Sides = 4|6|8|10|12|20;
export type V = [number,number,number];
export type Q = [number,number,number,number];
export type Face = { indices:number[]; normal:V; center:V; right:V; up:V; value:number; radius:number };
export type Solid = { vertices:V[]; faces:Face[] };
export const add=(a:V,b:V):V=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
export const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
export const mul=(a:V,n:number):V=>[a[0]*n,a[1]*n,a[2]*n];
export const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const norm=(a:V)=>Math.hypot(...a);
export const unit=(a:V):V=>mul(a,1/(norm(a)||1));
const mean=(a:V[]):V=>mul(a.reduce(add,[0,0,0]),1/a.length);

// Enumerate coplanar convex faces and order vertices around each outward normal.
export function hull(vertices:V[]):Face[] {
  const faces:Face[]=[];const seen=new Set<string>();const eps=1e-6;
  for(let i=0;i<vertices.length-2;i++)for(let j=i+1;j<vertices.length-1;j++)for(let k=j+1;k<vertices.length;k++){
    let n=cross(sub(vertices[j],vertices[i]),sub(vertices[k],vertices[i]));
    if(norm(n)<eps)continue;n=unit(n);
    const distances=vertices.map(v=>dot(n,sub(v,vertices[i])));
    if(distances.some(d=>d>eps)&&distances.some(d=>d< -eps))continue;
    if(distances.some(d=>d>eps))n=mul(n,-1);
    const indices=distances.map((d,index)=>Math.abs(d)<eps?index:-1).filter(index=>index>=0);
    const key=indices.join(',');if(seen.has(key))continue;seen.add(key);
    const center=mean(indices.map(index=>vertices[index]));
    const u=unit(sub(vertices[indices[0]],center));const v=cross(n,u);
    indices.sort((a,b)=>Math.atan2(dot(sub(vertices[a],center),v),dot(sub(vertices[a],center),u))-Math.atan2(dot(sub(vertices[b],center),v),dot(sub(vertices[b],center),u)));
    const edge=sub(vertices[indices[1]],vertices[indices[0]]);
    const right=unit(edge),up=cross(n,right);
    // Inscribed face radius: choose text size that fits triangular and kite faces.
    let radius=Infinity;
    for(let a=0;a<indices.length;a++){
      const p=vertices[indices[a]],q=vertices[indices[(a+1)%indices.length]];
      radius=Math.min(radius,norm(cross(sub(center,p),sub(q,p)))/norm(sub(q,p)));
    }
    faces.push({indices,normal:n,center,right,up,value:faces.length+1,radius});
  }
  return faces;
}

function raw(sides:Sides):V[]{
  const s=[-1,1],f=(1+Math.sqrt(5))/2;
  if(sides===4)return [[1,1,1],[-1,-1,1],[-1,1,-1],[1,-1,-1]];
  if(sides===6)return s.flatMap(x=>s.flatMap(y=>s.map(z=>[x,y,z] as V)));
  if(sides===8)return [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
  if(sides===20)return s.flatMap(a=>s.flatMap(b=>[[0,a,b*f],[a,b*f,0],[b*f,0,a]] as V[]));
  if(sides===12)return [...raw(6),...s.flatMap(a=>s.flatMap(b=>[[0,a/f,b*f],[a/f,b*f,0],[b*f,0,a/f]] as V[]))];
  // Dual of a pentagonal antiprism = a true ten-faced pentagonal trapezohedron.
  const h=Math.sqrt((2*Math.sin(Math.PI/5))**2-(2*Math.sin(Math.PI/10))**2)/2;
  const ring:V[]=[];
  for(let i=0;i<5;i++){
    const a=2*Math.PI*i/5,b=a+Math.PI/5;
    ring.push([Math.cos(a),Math.sin(a),h],[Math.cos(b),Math.sin(b),-h]);
  }
  return hull(ring).map(face => {
  const p = mul(face.normal, 1 / dot(face.normal, face.center));
  return [p[0], p[1], p[2] * 0.65] as V;
});
}

const cache=new Map<Sides,Solid>();
export function mesh(sides:Sides):Solid{
  const old=cache.get(sides);if(old)return old;
  const points=raw(sides),scale=Math.max(...points.map(norm));
  const vertices=points.map(v=>mul(v,1/scale)),faces=hull(vertices);
  if(sides!==4){
    const assigned=new Set<Face>();let value=1;
    for(const face of faces){
      if(assigned.has(face))continue;
      const opposite=faces.find(f=>f!==face&&dot(f.normal,face.normal)<-.99999);
      if(!opposite)continue;
      face.value=value;opposite.value=sides+1-value;assigned.add(face);assigned.add(opposite);value++;
    }
  }
  if(faces.length!==sides)throw new Error('Неверное число граней d'+sides);
  const result={vertices,faces};cache.set(sides,result);return result;
}

const qnorm=(q:Q):Q=>{const n=Math.hypot(...q)||1;return q.map(v=>v/n) as Q;};
export const qmul=(a:Q,b:Q):Q=>[
  a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],
  a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
  a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],
  a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]
];
export function axisAngle(axis:V,angle:number):Q{
  const u=unit(axis),s=Math.sin(angle/2);return [u[0]*s,u[1]*s,u[2]*s,Math.cos(angle/2)];
}
export function rotate(v:V,q:Q):V{
  const a:V=[q[0],q[1],q[2]];const t=mul(cross(a,v),2);
  return add(v,add(mul(t,q[3]),cross(a,t)));
}
export function fromTo(from:V,to:V):Q{
  const a=unit(from),b=unit(to),d=dot(a,b);
  if(d < -0.999999)return axisAngle(Math.abs(a[0])<.8?cross(a,[1,0,0]):cross(a,[0,1,0]),Math.PI);
  const c=cross(a,b);return qnorm([c[0],c[1],c[2],1+d]);
}
export function slerp(a:Q,b:Q,t:number):Q{
  let d=a.reduce((sum,v,i)=>sum+v*b[i],0);
  if(d<0){b=b.map(v=>-v) as Q;d=-d;}
  if(d>.9995)return qnorm(a.map((v,i)=>v+(b[i]-v)*t) as Q);
  const theta=Math.acos(Math.max(-1,Math.min(1,d))),s=Math.sin(theta);
  return qnorm(a.map((v,i)=>(v*Math.sin((1-t)*theta)+b[i]*Math.sin(t*theta))/s) as Q);
}
export function landing(sides:Sides,value:number,spin:number):Q{
  const face=mesh(sides).faces.find(f=>f.value===value);
  if(!face)throw new Error('Нет грани '+value);
  // d4 is read on the supporting (downward) face; others on the upper face.
  const base=fromTo(face.normal,[0,0,sides===4?-1:1]);
  const right=rotate(face.right,base);
  const yaw=sides===4?spin:-Math.atan2(right[1],right[0])+spin*.07;
  return qmul(axisAngle([0,0,1],yaw),base);
}
export function seeded(text:string){
  let state=2166136261;for(const c of text)state=Math.imul(state^c.charCodeAt(0),16777619);
  return ()=>{state+=0x6D2B79F5;let t=state;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};
}
export function bounce(t:number){
  // Successively shorter ballistic arcs, then rest on the supporting vertices.
  const arcs=[{start:0,end:.50,height:2.2},{start:.50,end:.73,height:.75},{start:.73,end:.86,height:.22}];
  for(const a of arcs)if(t>=a.start&&t<a.end){const u=(t-a.start)/(a.end-a.start);return 4*a.height*u*(1-u);}
  return 0;
}
