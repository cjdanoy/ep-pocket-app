/* Hoptics: 90 retro filters and the engine that draws them. render(source, w, h, filter, outW, outH, {seed, t, rot, mirror, key}) */
/* ---------------- palettes ---------------- */
const PALS = {
  gb:    {lum:1, c:['#0f380f','#306230','#8bac0f','#9bbc0f']},
  gbp:   {lum:1, c:['#081820','#346856','#88c070','#e0f8d0']},
  bit1:  {lum:1, c:['#000000','#f4f4ec']},
  amber: {lum:1, c:['#120800','#3a1f00','#7a4300','#c46e00','#ffb000','#ffd98a']},
  green: {lum:1, c:['#001100','#003b00','#007a1a','#00c43a','#5cff7a','#c8ffd0']},
  vb:    {lum:1, c:['#000000','#550000','#aa0000','#ff1a1a']},
  cga1:  {lum:0, c:['#000000','#55ffff','#ff55ff','#ffffff']},
  cga2:  {lum:0, c:['#000000','#55ff55','#ff5555','#ffff55']},
  c64:   {lum:0, c:['#000000','#ffffff','#880000','#aaffee','#cc44cc','#00cc55','#0000aa','#eeee77','#dd8855','#664400','#ff7777','#333333','#777777','#aaff66','#0088ff','#bbbbbb']},
  pico:  {lum:0, c:['#000000','#1d2b53','#7e2553','#008751','#ab5236','#5f574f','#c2c3c7','#fff1e8','#ff004d','#ffa300','#ffec27','#00e436','#29adff','#83769c','#ff77a8','#ffccaa']},
  zx:    {lum:0, c:['#000000','#0000d7','#d70000','#d700d7','#00d700','#00d7d7','#d7d700','#d7d7d7','#0000ff','#ff0000','#ff00ff','#00ff00','#00ffff','#ffff00','#ffffff']},
  tele:  {lum:0, c:['#000000','#ff0000','#00ff00','#ffff00','#0000ff','#ff00ff','#00ffff','#ffffff']},
  nesish:{lum:0, c:['#000000','#fcfcfc','#7c7c7c','#bcbcbc','#a80020','#f83800','#fca044','#f8b800','#00a800','#58d854','#0058f8','#3cbcfc','#6844fc','#d800cc','#f878f8','#503000','#ac7c00','#00787c']}
};

/* ---------------- filters ---------------- */
// sat con bri gam fade | tint/sh/hi [r,g,b] | sepia mat grad pal dither post | grain vig chroma jit px glow scan leak dust | date osd frame half ascii
const RAW = [
 ['Original','Basic',{}],
 ['Punch','Basic',{sat:1.3,con:1.15}],
 ['Soft Matte','Basic',{fade:.1,con:.92,sat:.9}],

 ['Chrome 64','Film',{sat:1.25,con:1.18,tint:[1.04,1,.92],sh:[0,0,.04],grain:.15,vig:.3}],
 ['Portrait 400','Film',{sat:.9,fade:.04,tint:[1.05,1,.95],hi:[.02,.01,0],grain:.12,vig:.2}],
 ['Gold 200','Film',{sat:1.1,con:1.08,tint:[1.08,1.02,.86],fade:.05,grain:.18,vig:.25}],
 ['Velvet 50','Film',{sat:1.55,con:1.2,grain:.08,vig:.3}],
 ['Cine 800T','Film',{tint:[.92,1,1.12],sh:[0,.02,.06],hi:[.06,.02,0],con:1.1,sat:1.05,grain:.25,glow:.4}],
 ['Super 8','Film',{sat:1.15,con:1.2,tint:[1.1,1,.82],fade:.06,grain:.45,vig:.6,leak:'warm',glow:.2,dust:.4}],
 ['Expired','Film',{sat:.8,con:.9,fade:.12,tint:[1,.95,1.08],sh:[.05,0,.06],grain:.35,vig:.3,leak:'red'}],
 ['Faded 70s','Film',{sat:.7,fade:.15,tint:[1.08,1,.85],con:.9,grain:.2,vig:.35}],
 ['Overexposed','Film',{bri:.12,con:.85,sat:.85,fade:.05,grain:.15,leak:'warm'}],
 ['Push 1600','Film',{con:1.35,sat:.9,grain:.6,vig:.3}],
 ['Bleach Bypass','Film',{sat:.45,con:1.35,grain:.2,vig:.3}],
 ['Teal & Orange','Film',{sh:[-.03,.02,.07],hi:[.08,.03,-.04],sat:1.1,con:1.1}],
 ['Film Strip','Film',{sat:1.15,con:1.12,tint:[1.04,1,.94],grain:.2,vig:.25,frame:'film'}],

 ['Instant','Instant',{sat:.85,con:.95,fade:.08,tint:[1.02,1,.92],sh:[0,.03,.04],vig:.35,grain:.1,frame:'polaroid'}],
 ['Instant Cool','Instant',{tint:[.95,1,1.08],fade:.1,sat:.8,vig:.3,frame:'polaroid'}],
 ['Mini','Instant',{sat:1.1,con:1.05,bri:.04,fade:.05,frame:'instax'}],
 ['Peel-Apart','Instant',{sat:.7,fade:.14,tint:[1.04,.98,.9],sh:[.05,.02,0],grain:.2,vig:.45,frame:'polaroid'}],
 ['Instant B&W','Instant',{sat:0,con:1.1,fade:.08,grain:.2,frame:'polaroid'}],
 ['Postcard','Instant',{sat:1.3,con:1.1,tint:[1.05,1,.9],fade:.06,frame:'border'}],

 ['Cross Process','Chrome',{sh:[0,.04,.12],hi:[.08,.06,-.12],con:1.3,sat:1.3}],
 ['X-Pro Green','Chrome',{sh:[0,.08,.02],hi:[.06,.08,-.1],con:1.25,sat:1.2,vig:.4}],
 ['Slide Film','Chrome',{sat:1.4,con:1.3,vig:.3,frame:'slide'}],
 ['Redscale','Chrome',{sat:.9,tint:[1.3,.75,.3],fade:.03,con:1.15,grain:.25,vig:.4}],
 ['Lomo','Chrome',{sat:1.4,con:1.35,vig:1,grain:.15}],
 ['Infrared','Chrome',{mat:[0,1,0, 1,0,0, 0,0,1],sat:1.2,con:1.1}],
 ['Synthwave','Chrome',{grad:['#1b0b3a','#7b2cbf','#ff6ec7','#7ef9ff'],con:1.1,scan:.25,glow:.35}],
 ['Duotone Pop','Chrome',{grad:['#2b0a5c','#ff4f8b','#ffe66d'],con:1.2}],
 ['Thermal','Chrome',{grad:['#000010','#200060','#7000a0','#c00070','#ff3000','#ff9000','#ffe040','#ffffff'],con:1.1}],

 ['Silver','B&W',{sat:0,con:1.15,grain:.2,vig:.3}],
 ['Noir','B&W',{sat:0,con:1.6,bri:-.05,grain:.3,vig:.7}],
 ['Tri 400','B&W',{sat:0,con:1.25,grain:.45,vig:.25}],
 ['Platinum','B&W',{sat:0,tint:[1,.98,.94],fade:.1,con:.95,grain:.1}],
 ['Cyanotype','B&W',{grad:['#0b1e4a','#1d4f8f','#7fb0d6','#eef6fb'],con:1.15,grain:.15}],
 ['Selenium','B&W',{grad:['#1c1020','#5a4a52','#c8bfb8','#f4efe8'],con:1.1,grain:.15}],
 ['Daguerreotype','B&W',{grad:['#1a1812','#5c584a','#b9b4a0','#e6e2d2'],con:1.1,vig:.8,grain:.35,dust:.4}],
 ['Tintype','B&W',{grad:['#120f0b','#4a4033','#a89a80','#d8ccb0'],con:1.3,vig:.7,grain:.3,dust:.3}],
 ['Sepia','B&W',{sepia:1,fade:.05,vig:.4,grain:.2}],
 ['1920s','B&W',{sepia:.9,fade:.1,con:1.1,grain:.5,vig:.8,dust:.8}],

 ['Antique','Vintage',{sepia:.5,sat:.6,fade:.1,vig:.6,dust:.5,grain:.2}],
 ['Sunday 62','Vintage',{sat:.9,tint:[1.08,1.02,.88],sh:[0,.04,.05],fade:.1,grain:.2,vig:.3}],
 ['Dusty Rose','Vintage',{tint:[1.08,.96,1],hi:[.04,0,.02],fade:.1,sat:.8}],
 ['Hazy Summer','Vintage',{bri:.06,fade:.12,tint:[1.08,1.03,.88],glow:.4,leak:'warm'}],
 ['Mid-Century','Vintage',{sat:.75,con:1.05,tint:[1.05,1,.92],sh:[0,.05,.06],fade:.08,grain:.15}],
 ['Autumn 79','Vintage',{tint:[1.1,.98,.78],fade:.08,con:1.05,vig:.3,grain:.2}],
 ['Drugstore Yellow','Vintage',{tint:[1.1,1.05,.75],sat:1.1,fade:.06,grain:.15,vig:.2}],
 ['Magazine 58','Vintage',{sat:1.25,tint:[1.06,1,.9],fade:.05,half:'color',paper:'#f3ead6'}],

 ['DMG Green','Retro Tech',{pal:'gb',px:2,con:1.1}],
 ['Pocket','Retro Tech',{pal:'gbp',px:2,con:1.1}],
 ['1-Bit Mac','Retro Tech',{pal:'bit1',px:1,con:1.15}],
 ['CGA Cyan','Retro Tech',{pal:'cga1',px:2,sat:1.3}],
 ['CGA Red','Retro Tech',{pal:'cga2',px:2,sat:1.3}],
 ['C64','Retro Tech',{pal:'c64',px:2,sat:1.2}],
 ['Fami 8-Bit','Retro Tech',{pal:'nesish',px:3,sat:1.2,con:1.1}],
 ['PICO','Retro Tech',{pal:'pico',px:2,sat:1.2}],
 ['Speccy','Retro Tech',{pal:'zx',px:2,sat:1.4}],
 ['Teletext','Retro Tech',{pal:'tele',px:3,sat:1.5}],
 ['Amber CRT','Retro Tech',{pal:'amber',dither:.6,scan:.5,glow:.4}],
 ['Green Phosphor','Retro Tech',{pal:'green',dither:.6,scan:.5,glow:.5}],
 ['Virtual Red','Retro Tech',{pal:'vb',px:2,scan:.3,glow:.3}],
 ['8-Bit','Retro Tech',{post:4,px:4,sat:1.3}],
 ['16-Bit','Retro Tech',{post:8,px:2,sat:1.2}],
 ['Terminal','Retro Tech',{ascii:'term',con:1.2,glow:.35,scan:.3}],
 ['ASCII Paper','Retro Tech',{ascii:'paper',con:1.25}],

 ['Newsprint','Print',{sat:0,con:1.2,half:'mono',paper:'#ece4d0',ink:'#1a1814'}],
 ['Comic Dots','Print',{sat:1.5,con:1.2,half:'color',paper:'#fffaf0'}],
 ['Riso Pink','Print',{grad:['#e0306e','#f2a0b8','#fbf1e4'],post:4,grain:.3}],
 ['Riso Blue','Print',{grad:['#2340a8','#8fa6e0','#f6efe2'],post:4,grain:.3}],
 ['Xerox','Print',{sat:0,con:2.2,grain:.6,post:2}],
 ['Pop Art','Print',{post:3,sat:2,con:1.3}],
 ['Blueprint','Print',{grad:['#0d2a66','#1f4fa0','#8fb4e8','#e6f0ff'],con:1.4}],

 ['VHS','VHS & TV',{chroma:2,jit:.4,scan:.3,sat:1.2,fade:.05,grain:.25,glow:.2,osd:'play',date:'vhs'}],
 ['Camcorder 94','VHS & TV',{chroma:1.5,sat:1.1,con:1.05,scan:.2,grain:.2,osd:'rec',date:'vhs'}],
 ['Tracking Error','VHS & TV',{chroma:4,jit:1,scan:.4,grain:.3,sat:1.3}],
 ['CRT TV','VHS & TV',{scan:.55,glow:.3,chroma:1,vig:.5,frame:'tv'}],
 ['Broadcast 82','VHS & TV',{sat:.8,tint:[1.02,1,1.05],chroma:1.5,scan:.4,fade:.08,frame:'tv'}],
 ['Security Cam','VHS & TV',{sat:0,con:1.2,grain:.4,scan:.3,vig:.3,osd:'cam',date:'vhs'}],
 ['Night Vision','VHS & TV',{grad:['#000800','#0a3a08','#3fae2a','#b8ff9a'],bri:.1,grain:.6,vig:.9,scan:.3,glow:.3}],

 ['Toy Camera','Lo-Fi',{sat:1.3,con:1.3,vig:1,glow:.3,chroma:1}],
 ['Disposable','Lo-Fi',{sat:1.15,con:1.1,bri:.03,grain:.3,vig:.2,glow:.1,date:'film'}],
 ['Date Stamp 98','Lo-Fi',{sat:1.1,tint:[1.04,1,.94],grain:.2,date:'film'}],
 ['Pinhole','Lo-Fi',{sepia:.3,vig:1.3,glow:.4,grain:.3}],
 ['Webcam 03','Lo-Fi',{px:2,sat:.8,con:1.1,post:16,tint:[1,1.02,1.08],grain:.3,chroma:.5}],
 ['Flip Phone','Lo-Fi',{px:3,sat:1.1,glow:.2,tint:[1.05,1,.95],post:12,grain:.2}],

 ['Leak Warm','Light Leak',{sat:1.1,fade:.05,grain:.15,leak:'warm'}],
 ['Leak Red','Light Leak',{sat:1.05,fade:.06,grain:.2,leak:'red',vig:.3}],
 ['Leak Blue','Light Leak',{sat:.95,fade:.08,tint:[.96,1,1.06],leak:'blue'}],
 ['Leak Rainbow','Light Leak',{sat:1.1,fade:.05,leak:'rainbow',grain:.1}]
];
const DEF = {sat:1,con:1,bri:0,gam:1,fade:0,tint:[1,1,1],sh:[0,0,0],hi:[0,0,0],sepia:0,mat:null,grad:null,pal:null,dither:1,post:0,grain:0,vig:0,chroma:0,jit:0,px:0,glow:0,scan:0,leak:null,dust:0,date:null,osd:null,frame:null,half:null,ascii:null,paper:'#f0e8d4',ink:'#1a1814'};
const FL = RAW.map(([name,cat,o]) => Object.assign({name,cat}, DEF, o));
const N = FL.length;
const idxOf = name => { const i = FL.findIndex(f => f.name === name); return i < 0 ? 0 : i; };

/* ---------------- render engine ---------------- */
const _cv = {};
function cv(key,w,h){ let c=_cv[key]; if(!c){ c=_cv[key]=document.createElement('canvas'); } if(c.width!==w) c.width=w; if(c.height!==h) c.height=h; return c; }
function g2(c){ return c._x || (c._x = c.getContext('2d', {willReadFrequently:true})); }
function rng(seed){ let s=(seed|0)||0x9e3779b9; return () => { s^=s<<13; s^=s>>>17; s^=s<<5; return (s>>>0)/4294967296; }; }
const BAY = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5].map(v => v/16 - 0.47);
const hex = h => [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];

function prep(F){
  if (F._p) return F._p;
  const P = {};
  const mk = c => { const a = new Uint8Array(256);
    for (let i=0;i<256;i++){ let v=i/255+F.bri; v=(v-.5)*F.con+.5; v=v<0?0:v>1?1:v;
      if (F.gam!==1) v=Math.pow(v,F.gam);
      v = F.fade + v*(1-F.fade*1.4);
      v += F.sh[c]*(1-v)*(1-v) + F.hi[c]*v*v;
      v *= F.tint[c];
      a[i] = Math.round((v<0?0:v>1?1:v)*255); }
    return a; };
  P.lr=mk(0); P.lg=mk(1); P.lb=mk(2);
  if (F.grad){ const st=F.grad.map(hex), n=st.length, g=new Uint8Array(768);
    for (let l=0;l<256;l++){ const t=l/255*(n-1); let k=Math.floor(t); if(k>n-2) k=n-2; const f=t-k;
      for (let c=0;c<3;c++) g[l*3+c]=Math.round(st[k][c]+(st[k+1][c]-st[k][c])*f); }
    P.gr=g; }
  if (F.pal){ const p=PALS[F.pal]; P.pal=new Uint8Array(p.c.flatMap(hex)); P.palLum=!!p.lum; }
  return (F._p = P);
}

const _vm = new Map();
function vigMap(w,h,v){
  const k=w+'x'+h+'x'+v; let m=_vm.get(k); if (m) return m;
  m=new Float32Array(w*h);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++){
    const dx=(x/w-.5)*2, dy=(y/h-.5)*2, d=Math.sqrt(dx*dx+dy*dy);
    let t=(d-.45)/(1.45-.45); t=t<0?0:t>1?1:t; t=t*t*(3-2*t);
    const val=1-v*.8*t; m[y*w+x]=val<0?0:val; }
  if (_vm.size>8) _vm.clear(); _vm.set(k,m); return m;
}

function processPixels(d,o,w,h,F,R){
  const P=prep(F), LR=P.lr, LG=P.lg, LB=P.lb, M=F.mat, sat=F.sat, sep=F.sepia;
  const GR=P.gr||null, PAL=P.pal||null, PL=P.palLum, dith=F.dither;
  const grain=PAL?0:F.grain*90, vm=F.vig?vigMap(w,h,F.vig):null;
  const cs=F.chroma?Math.max(1,Math.round(F.chroma*w/240)):0;
  const qp=F.post>1?255/(F.post-1):0;
  let p=0, band=0, amp=0;
  for (let y=0;y<h;y++){
    let off=0;
    if (F.jit){ if (band>0){ band--; off=amp|0; } else if (R()<F.jit*.05){ band=(2+R()*10*h/282)|0; amp=(R()-.5)*F.jit*16*w/240; } }
    const row=y*w;
    for (let x=0;x<w;x++,p+=4){
      let xi=x+off; if(xi<0) xi=0; else if(xi>=w) xi=w-1;
      const i=(row+xi)<<2; let r,g,b;
      if (cs){ let xr=xi+cs, xb=xi-cs; if(xr>=w) xr=w-1; if(xb<0) xb=0; r=d[(row+xr)<<2]; g=d[i+1]; b=d[((row+xb)<<2)+2]; }
      else { r=d[i]; g=d[i+1]; b=d[i+2]; }
      if (M){ const r0=r,g0=g,b0=b; r=M[0]*r0+M[1]*g0+M[2]*b0; g=M[3]*r0+M[4]*g0+M[5]*b0; b=M[6]*r0+M[7]*g0+M[8]*b0; }
      if (sat!==1){ const l=.299*r+.587*g+.114*b; r=l+(r-l)*sat; g=l+(g-l)*sat; b=l+(b-l)*sat; }
      if (sep){ const sr=.393*r+.769*g+.189*b, sg=.349*r+.686*g+.168*b, sb=.272*r+.534*g+.131*b; r+=(sr-r)*sep; g+=(sg-g)*sep; b+=(sb-b)*sep; }
      r=r<0?0:r>255?255:r|0; g=g<0?0:g>255?255:g|0; b=b<0?0:b>255?255:b|0;
      r=LR[r]; g=LG[g]; b=LB[b];
      if (vm){ const v=vm[p>>2]; r*=v; g*=v; b*=v; }
      if (GR){ let l=(.299*r+.587*g+.114*b)|0; if(l>255) l=255; l*=3; r=GR[l]; g=GR[l+1]; b=GR[l+2]; }
      if (PAL){
        const bay=BAY[((y&3)<<2)|(x&3)]*dith;
        if (PL){ const n=PAL.length/3; let k=(((.299*r+.587*g+.114*b)/255+bay/n)*n)|0; if(k<0) k=0; else if(k>=n) k=n-1; k*=3; r=PAL[k]; g=PAL[k+1]; b=PAL[k+2]; }
        else { const sp=bay*72, rr=r+sp, gg=g+sp, bb=b+sp; let best=0, bd=1e12;
          for (let k=0;k<PAL.length;k+=3){ const dr=rr-PAL[k], dg=gg-PAL[k+1], db=bb-PAL[k+2], dd=dr*dr*3+dg*dg*4+db*db*2; if(dd<bd){ bd=dd; best=k; } }
          r=PAL[best]; g=PAL[best+1]; b=PAL[best+2]; }
      }
      if (qp){ r=Math.round(r/qp)*qp; g=Math.round(g/qp)*qp; b=Math.round(b/qp)*qp; }
      if (grain){ const n=(R()-.5)*grain; r+=n; g+=n; b+=n; }
      o[p]=r; o[p+1]=g; o[p+2]=b; o[p+3]=255;
    }
  }
}

function drawCover(x,src,sw,sh,dx,dy,dw,dh,mirror,rot){
  rot=rot||0; const side=(rot%180)!==0, ew=side?sh:sw, eh=side?sw:sh;
  const sc=Math.max(dw/ew, dh/eh), w=sw*sc, h=sh*sc;
  x.save(); x.beginPath(); x.rect(dx,dy,dw,dh); x.clip();
  x.translate(dx+dw/2, dy+dh/2); if (mirror) x.scale(-1,1); if (rot) x.rotate(rot*Math.PI/180);
  x.imageSmoothingEnabled=true; x.drawImage(src,-w/2,-h/2,w,h); x.restore();
}
function rrect(x,X,Y,w,h,r){ r=Math.min(r,w/2,h/2); x.beginPath(); x.moveTo(X+r,Y); x.arcTo(X+w,Y,X+w,Y+h,r); x.arcTo(X+w,Y+h,X,Y+h,r); x.arcTo(X,Y+h,X,Y,r); x.arcTo(X,Y,X+w,Y,r); x.closePath(); }

function frameRect(t,W,H,s){
  switch(t){
    case 'polaroid': return {x:12*s,y:12*s,w:W-24*s,h:H-58*s};
    case 'instax':   return {x:14*s,y:18*s,w:W-28*s,h:H-60*s};
    case 'film':     return {x:24*s,y:8*s,w:W-48*s,h:H-16*s};
    case 'tv':       return {x:8*s,y:10*s,w:W-16*s,h:H-20*s,r:24*s};
    case 'slide':    return {x:26*s,y:30*s,w:W-52*s,h:H-60*s,r:8*s};
    default:         return {x:9*s,y:9*s,w:W-18*s,h:H-18*s};
  }
}
function drawFrame(x,core,W,H,t,s,f){
  x.save(); x.globalCompositeOperation='source-over'; x.globalAlpha=1; x.shadowBlur=0; x.shadowColor='transparent';
  const fx=Math.round(f.x), fy=Math.round(f.y);
  if (t==='polaroid'||t==='instax'||t==='border'){
    x.fillStyle = t==='instax' ? '#f8f8f6' : (t==='border' ? '#f4efe3' : '#f2eee4'); x.fillRect(0,0,W,H);
    x.drawImage(core,fx,fy); x.strokeStyle='rgba(0,0,0,.18)'; x.lineWidth=Math.max(1,s); x.strokeRect(fx+.5,fy+.5,core.width-1,core.height-1);
  } else if (t==='film'){
    x.fillStyle='#0c0a08'; x.fillRect(0,0,W,H); x.drawImage(core,fx,fy);
    x.fillStyle='#e6dec9';
    for (let y=5*s; y<H-8*s; y+=18*s){ rrect(x,7*s,y,10*s,9*s,2*s); x.fill(); rrect(x,W-17*s,y,10*s,9*s,2*s); x.fill(); }
  } else if (t==='tv'){
    x.fillStyle='#050505'; x.fillRect(0,0,W,H);
    x.save(); rrect(x,fx,fy,core.width,core.height,f.r); x.clip(); x.drawImage(core,fx,fy);
    const g=x.createRadialGradient(W/2,H/2,Math.min(W,H)*.3,W/2,H/2,Math.max(W,H)*.62);
    g.addColorStop(0,'rgba(0,0,0,0)'); g.addColorStop(1,'rgba(0,0,0,.65)'); x.fillStyle=g; x.fillRect(0,0,W,H);
    const gl=x.createLinearGradient(0,0,W*.6,H*.5); gl.addColorStop(0,'rgba(255,255,255,.10)'); gl.addColorStop(1,'rgba(255,255,255,0)'); x.fillStyle=gl; x.fillRect(0,0,W,H);
    x.restore();
  } else if (t==='slide'){
    x.fillStyle='#e6dece'; x.fillRect(0,0,W,H);
    x.save(); rrect(x,fx,fy,core.width,core.height,f.r); x.clip(); x.drawImage(core,fx,fy); x.restore();
    x.fillStyle='#8a7a60'; x.font=`bold ${Math.round(9*s)}px "Courier New",monospace`; x.textAlign='center'; x.fillText('ISO 64', W/2, H-11*s);
    x.fillText('36', W/2, 20*s);
  }
  x.restore();
}

function glow(out,x,W,H,a){
  const g=cv('glow',Math.max(4,W>>3),Math.max(4,H>>3)), gx=g2(g);
  gx.imageSmoothingEnabled=true; gx.drawImage(out,0,0,g.width,g.height);
  x.save(); x.globalCompositeOperation='screen'; x.globalAlpha=a*.8; x.imageSmoothingEnabled=true; x.drawImage(g,0,0,W,H); x.restore();
}
function scan(x,W,H,a,s){
  x.save(); x.fillStyle=`rgba(0,0,0,${a*.55})`; const st=Math.max(2,Math.round(3*s)), th=Math.max(1,Math.round(1.2*s));
  for (let y=0;y<H;y+=st) x.fillRect(0,y,W,th); x.restore();
}
function leak(x,W,H,t){
  const L={warm:[[W*.95,H*.1,'255,140,40'],[W*.05,H*.95,'255,60,20']],
           red:[[0,H*.4,'255,40,30'],[W*.25,H*.05,'255,120,40']],
           blue:[[W,H*.9,'60,120,255'],[W*.8,0,'160,80,255']],
           rainbow:[[W,0,'255,60,60'],[W*.85,H*.3,'255,200,40'],[W*.55,H*.02,'80,200,255']]}[t]||[];
  x.save(); x.globalCompositeOperation='screen';
  for (const [cx,cy,c] of L){ const r=Math.max(W,H)*.7, g=x.createRadialGradient(cx,cy,0,cx,cy,r);
    g.addColorStop(0,`rgba(${c},.85)`); g.addColorStop(.45,`rgba(${c},.3)`); g.addColorStop(1,`rgba(${c},0)`); x.fillStyle=g; x.fillRect(0,0,W,H); }
  x.restore();
}
function dust(x,W,H,a,R,s){
  x.save(); const n=(a*34)|0;
  for (let i=0;i<n;i++){ x.fillStyle=R()<.5?'rgba(255,255,250,.6)':'rgba(0,0,0,.5)'; x.beginPath(); x.arc(R()*W,R()*H,(.4+R()*1.4)*s,0,6.283); x.fill(); }
  x.lineWidth=Math.max(1,.8*s);
  for (let i=0;i<3;i++){ if (R()>a) continue; const sx=R()*W; x.strokeStyle=R()<.5?'rgba(255,255,240,.25)':'rgba(0,0,0,.3)'; x.beginPath(); x.moveTo(sx,0); x.lineTo(sx+(R()-.5)*8*s,H); x.stroke(); }
  for (let i=0;i<(a*3|0);i++){ const hx=R()*W, hy=R()*H; x.strokeStyle='rgba(20,15,10,.45)'; x.beginPath(); x.moveTo(hx,hy); x.quadraticCurveTo(hx+(R()-.5)*20*s,hy+(R()-.5)*20*s,hx+(R()-.5)*24*s,hy+(R()-.5)*24*s); x.stroke(); }
  x.restore();
}
const MON=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
function stamps(x,W,H,F,s,t){
  const d=new Date(t); x.save(); x.textBaseline='alphabetic';
  if (F.date==='film'){
    const txt=`'${String(d.getFullYear()).slice(2)} ${String(d.getMonth()+1).padStart(2,' ')} ${String(d.getDate()).padStart(2,' ')}`;
    x.font=`bold ${Math.round(14*s)}px "Courier New",monospace`; x.textAlign='right';
    x.shadowColor='rgba(255,80,0,.9)'; x.shadowBlur=5*s; x.fillStyle='#ffa040'; x.fillText(txt,W-10*s,H-12*s);
  }
  x.shadowColor='rgba(0,0,0,.9)'; x.shadowBlur=0; x.shadowOffsetX=Math.max(1,s); x.shadowOffsetY=Math.max(1,s);
  x.font=`bold ${Math.round(12*s)}px "Courier New",monospace`; x.textAlign='left'; x.fillStyle='#ffffff';
  if (F.date==='vhs'){
    let hr=d.getHours(); const ap=hr>=12?'PM':'AM'; hr=hr%12||12;
    x.fillText(`${ap} ${hr}:${String(d.getMinutes()).padStart(2,'0')}`,10*s,H-26*s);
    x.fillText(`${MON[d.getMonth()]}. ${d.getDate()} ${d.getFullYear()}`,10*s,H-11*s);
  }
  if (F.osd==='play'){ x.fillText('PLAY',10*s,22*s); x.beginPath(); x.moveTo(48*s,13*s); x.lineTo(56*s,17.5*s); x.lineTo(48*s,22*s); x.closePath(); x.fill(); }
  if (F.osd==='rec'){ x.fillText('REC',22*s,22*s); x.fillStyle='#ff2a2a'; x.beginPath(); x.arc(14*s,17.5*s,4.5*s,0,6.283); x.fill(); }
  if (F.osd==='cam'){ x.fillText('CAM 01',10*s,22*s); x.textAlign='right'; x.fillText(`${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}:${String(d.getSeconds()).padStart(2,'0')}`,W-10*s,22*s); }
  x.restore();
}
function halftone(x,od,pw,ph,W,H,F){
  const cx=W/pw, cy=H/ph, mono=F.half==='mono';
  x.fillStyle=F.paper; x.fillRect(0,0,W,H);
  if (mono){ x.fillStyle=F.ink; x.beginPath(); }
  for (let j=0;j<ph;j++){ const sh=(j&1)?cx/2:0;
    for (let i=0;i<pw;i++){ const p=(j*pw+i)*4, r=od[p], g=od[p+1], b=od[p+2], l=(.299*r+.587*g+.114*b)/255;
      const X=(i+.5)*cx+sh, Y=(j+.5)*cy;
      if (mono){ const rad=Math.sqrt(1-l)*cx*.72; if(rad<.3) continue; x.moveTo(X+rad,Y); x.arc(X,Y,rad,0,6.283); }
      else { const rad=Math.sqrt(1-l*.8)*cx*.72; x.fillStyle=`rgb(${r},${g},${b})`; x.beginPath(); x.arc(X,Y,rad,0,6.283); x.fill(); }
    } }
  if (mono) x.fill();
}
const RAMP=' .:-=+*#%@';
function ascii(x,od,pw,ph,W,H,F){
  const paper=F.ascii==='paper', cx=W/pw, cy=H/ph;
  x.fillStyle=paper?'#f1ead8':'#020a02'; x.fillRect(0,0,W,H);
  x.fillStyle=paper?'#2a2218':'#39ff6a'; x.font=`bold ${Math.max(5,Math.round(cy*1.05))}px "Courier New",monospace`; x.textBaseline='top'; x.textAlign='left';
  const n=RAMP.length-1;
  for (let j=0;j<ph;j++){ let line='';
    for (let i=0;i<pw;i++){ const p=(j*pw+i)*4; let l=(.299*od[p]+.587*od[p+1]+.114*od[p+2])/255; if(paper) l=1-l; line+=RAMP[Math.round(l*n)]; }
    // draw per-char to keep exact grid regardless of font metrics
    for (let i=0;i<pw;i++){ const ch=line[i]; if (ch!==' ') x.fillText(ch,i*cx,j*cy); }
  }
}

function renderCore(src,sw,sh,F,W,H,s,o,key){
  const R=rng(o.seed||1);
  let pw,ph;
  if (F.ascii){ pw=Math.ceil(W/(5*s)); ph=Math.ceil(H/(8*s)); }
  else if (F.half){ const c=(F.half==='mono'?5:6)*s; pw=Math.ceil(W/c); ph=Math.ceil(H/c); }
  else { const px=F.px?Math.max(1,Math.round(F.px*s)):1; pw=Math.max(8,Math.round(W/px)); ph=Math.max(8,Math.round(H/px)); }
  const wc=cv(key+'W',pw,ph), wx=g2(wc);
  drawCover(wx,src,sw,sh,0,0,pw,ph,o.mirror,o.rot);
  const id=wx.getImageData(0,0,pw,ph), od=wx.createImageData(pw,ph);
  processPixels(id.data,od.data,pw,ph,F,R);
  const out=cv(key+'O',W,H), x=g2(out);
  x.setTransform(1,0,0,1,0,0); x.globalCompositeOperation='source-over'; x.globalAlpha=1;
  if (F.half) halftone(x,od.data,pw,ph,W,H,F);
  else if (F.ascii) ascii(x,od.data,pw,ph,W,H,F);
  else { wx.putImageData(od,0,0); x.imageSmoothingEnabled=(pw>=W*.95); x.drawImage(wc,0,0,W,H); }
  if (F.glow) glow(out,x,W,H,F.glow);
  if (F.scan) scan(x,W,H,F.scan,s);
  if (F.leak) leak(x,W,H,F.leak);
  if (F.dust) dust(x,W,H,F.dust,R,s);
  if (F.date||F.osd) stamps(x,W,H,F,s,o.t||Date.now());
  return out;
}
function render(src,sw,sh,F,W,H,o){
  o=o||{}; const s=Math.min(W/240,H/240), key=o.key||'out';
  if (!F.frame) return renderCore(src,sw,sh,F,W,H,s,o,key);
  const fr=frameRect(F.frame,W,H,s);
  const core=renderCore(src,sw,sh,F,Math.round(fr.w),Math.round(fr.h),s,o,key);
  const f=cv(key+'F',W,H), fx=g2(f); drawFrame(fx,core,W,H,F.frame,s,fr); return f;
}

