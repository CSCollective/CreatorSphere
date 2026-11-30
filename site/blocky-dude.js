(() => {
const Y = 'oklch(0.8 0.17 95)';
const LOOKS = {
  Lukas:    { skin:'#efc3a4', hair:'#5e3621', shirt:'#2b2f5c', pants:'#2a2a30', shoes:'#f4f3ef', pose:'sipsit', acc:['track','curls','stubble','can'] },
  Josh:     { skin:'#f1c6a8', hair:'#6b4a2e', shirt:'#cfc0e3', pants:'#38aee0', shoes:'#ecebe6', pose:'phone',  acc:['dungarees','mustard','fringe','phone'] },
  Sam:      { skin:'#ecbfa2', hair:'#231c18', shirt:'#1c1a19', pants:'#141313', shoes:'#0e0e0e', pose:'guitar', acc:['coat','slick','fullbeard','guitar'] },
  Kylian:   { skin:'#e2b08c', hair:'#16110e', shirt:'#f1f0ec', pants:'#2b2e38', shoes:'#1a1a1a', pose:'solder', acc:['curlytop','brows','shortbeard','collar','iron','pcb'] },
  Hotshark: { skin:'#c98d62', hair:'#141110', shirt:'#161616', pants:'#141414', shoes:'#1f1f1f', pose:'camera', acc:['afro','glasses','beard','print','watch','camera'] },
  Alex:     { skin:'#f1c2a4', hair:'#c9884a', shirt:'#1f3b3d', pants:'#232326', shoes:'#1a1a1a', pose:'sax', acc:['headphones','glasses','sax'], glass:'#2a2220', cups:'#151515' },
  Xodosu:   { skin:'#5a3521', hair:'#120e0c', shirt:'#2e3034', pants:'#121214', shoes:'#1a1a1a', pose:'bat', acc:['twists','headband','shortbeard','star','hoodie','bat'] },
  Olly:     { skin:'#f1c6a8', hair:'#a5683c', shirt:'#4b5234', pants:'#1b1b1d', shoes:'#232323', pose:'camera', acc:['cap','camera'] },
  Squidz:    { skin:'#d9a47c', hair:'#e4d29a', shirt:'#f2f2ee', pants:'#1e1e20', shoes:'#b07a3a', pose:'call', acc:['shortbeard','logo','cargo','callphone'] },
};
const SIT = { sipsit:1, sleep:1, guitar:1, typesit:1 };
const CSS = `
:host{display:inline-block;position:relative;width:calc(var(--u)*30);height:calc(var(--u)*36);cursor:default}
.stage{position:absolute;left:50%;bottom:calc(var(--u)*6);transform-style:preserve-3d;transform:rotateX(-20deg) rotateY(-34deg)}
.g,.rot,.box,.bob{position:absolute;left:0;top:0;transform-style:preserve-3d}
.rot{transition:transform .3s cubic-bezier(.3,1.6,.5,1)}
.f{position:absolute;left:0;top:0;box-sizing:border-box;border:1px solid rgba(255,255,255,.12);backface-visibility:hidden;-webkit-backface-visibility:hidden}
.paused,.paused *{animation-play-state:paused!important}
.shadow{position:absolute;left:0;top:0;background:var(--dude-shadow,rgba(255,255,255,.1))}
.eye{position:absolute;background:#0b0b0a;animation:blink 4s infinite;transition:height .15s}
.mouth{position:absolute;background:#5a2a1e;transition:all .15s}
.p-sipsit .legL>.rot,.p-sipsit .legR>.rot,.p-sleep .legL>.rot,.p-sleep .legR>.rot{transform:rotateX(90deg)}
.p-sipsit .armR>.rot{animation:sip 4.2s infinite}
.p-sipsit .armL>.rot{transform:rotateX(20deg)}
.p-sleep .head>.rot{animation:nod 3.2s ease-in-out infinite}
.p-sleep .armL>.rot{transform:rotateX(18deg) rotateZ(8deg)}
.p-sleep .armR>.rot{transform:rotateX(18deg) rotateZ(-8deg)}
.p-sleep:not(.react) .eye{height:calc(var(--u)*.45)!important;animation:none}
.p-guitar .legL>.rot,.p-guitar .legR>.rot{transform:rotateX(90deg)}
.p-guitar .armL>.rot{transform:rotateX(64deg) rotateZ(-30deg)}
.p-guitar .armR>.rot{animation:strum .5s ease-in-out infinite}
.p-guitar .head>.rot{transform:rotateX(-18deg)}
@keyframes strum{0%,100%{transform:rotateX(38deg) rotateZ(18deg)}50%{transform:rotateX(52deg) rotateZ(18deg)}}
.p-sax .bob{animation:sway 1.8s ease-in-out infinite}
.p-sax .armL>.rot{transform:rotateX(46deg) rotateZ(-24deg)}
.p-sax .armR>.rot{transform:rotateX(30deg) rotateZ(22deg)}
.p-sax .head>.rot{animation:hbob 1.8s ease-in-out infinite}
@keyframes sway{0%,100%{transform:rotateZ(-3deg)}50%{transform:rotateZ(3deg)}}
.p-bat .armL>.rot{animation:waggleL 1.6s ease-in-out infinite}
.p-bat .armR>.rot{animation:waggleR 1.6s ease-in-out infinite}
.p-bat .batg{animation:waggle 1.6s ease-in-out infinite}
@keyframes waggleL{0%,100%{transform:rotateX(52deg) rotateZ(-26deg)}50%{transform:rotateX(60deg) rotateZ(-22deg)}}
@keyframes waggleR{0%,100%{transform:rotateX(44deg) rotateZ(-6deg)}50%{transform:rotateX(52deg) rotateZ(-2deg)}}
@keyframes waggle{0%,100%{transform:translate3d(0,0,0) rotateZ(0)}50%{transform:translate3d(0,calc(var(--u)*-.4),0) rotateZ(-6deg)}}
.p-call .armR>.rot{transform:rotateZ(-160deg) rotateX(-12deg)}
.p-call .armL>.rot{transform:rotateZ(6deg) rotateX(-10deg)}
.p-call .head>.rot{animation:talk 2.4s ease-in-out infinite}
@keyframes talk{0%,100%{transform:rotateZ(7deg)}50%{transform:rotateZ(3deg) rotateX(6deg)}}
.p-solder .armR>.rot{animation:dab 1.4s ease-in-out infinite}
.p-solder .armL>.rot{transform:rotateX(58deg) rotateZ(-14deg)}
.p-solder .head>.rot{transform:rotateX(-22deg)}
.p-solder .tipg .f{animation:glow .9s ease-in-out infinite}
@keyframes dab{0%,100%{transform:rotateX(58deg) rotateZ(14deg)}50%{transform:rotateX(66deg) rotateZ(10deg)}}
@keyframes glow{50%{background:#ffd23d}}
.p-type .armL>.rot,.p-typesit .armL>.rot{animation:tap .6s infinite}
.p-type .armR>.rot,.p-typesit .armR>.rot{animation:tap .6s .3s infinite}
.p-type .head>.rot,.p-typesit .head>.rot{transform:rotateX(-8deg)}
.p-typesit .legL>.rot,.p-typesit .legR>.rot{transform:rotateX(90deg)}
.glow .f{animation:glow2 2.4s ease-in-out infinite}
@keyframes glow2{50%{filter:brightness(1.25)}}
.walking .legL>.rot{animation:step .46s ease-in-out infinite!important}
.walking .legR>.rot{animation:step .46s -.23s ease-in-out infinite!important}
.walking .bob{animation:bounce .23s ease-in-out infinite!important}
@keyframes step{0%,100%{transform:rotateX(28deg)}50%{transform:rotateX(-28deg)}}
.p-sip .armR>.rot{animation:sip 3.4s infinite}
.p-sip .armL>.rot{transform:rotateZ(10deg)}
.p-phone .armL>.rot{transform:rotateX(58deg)}
.p-phone .armR>.rot{animation:tap .7s infinite}
.p-phone .head>.rot{transform:rotateX(-18deg)}
.p-camera .armL>.rot{transform:rotateX(118deg) rotateZ(-14deg)}
.p-camera .armR>.rot{transform:rotateX(118deg) rotateZ(14deg)}
.p-music .head>.rot{animation:hbob .9s ease-in-out infinite}
.p-music .bob{animation:bounce .45s ease-in-out infinite}
.p-music .armL>.rot{transform:rotateZ(14deg)}
.p-music .armR>.rot{transform:rotateZ(-14deg)}
.react .bob{animation:hop .5s ease-in-out infinite!important}
.react.sit .bob{animation:bounce .3s ease-in-out infinite!important}
.react .legL>.rot,.react .legR>.rot{transform:none;animation:none}
.react.sit .legL>.rot{animation:kick .3s infinite}
.react.sit .legR>.rot{animation:kick .3s .15s infinite}
.react .armR>.rot{animation:waveR .32s infinite!important}
.react .armL>.rot{animation:waveL .32s infinite!important}
.react .head>.rot{animation:none!important;transform:rotateX(8deg)!important}
.react .mouth{height:calc(var(--u)*1.6)!important;width:calc(var(--u)*2.6)!important}
.bubble{position:absolute;left:50%;top:0;margin-left:calc(var(--u)*2);width:calc(var(--u)*6);height:calc(var(--u)*6);display:none;align-items:center;justify-content:center;background:#f4f3ef;color:#0b0b0a;border:2px solid #0b0b0a;box-shadow:3px 3px 0 #0b0b0a;font:900 calc(var(--u)*4.4)/1 'Bungee',sans-serif}
.react~.bubble{display:flex;animation:pop .25s ease-out}
.tag{position:absolute;left:50%;bottom:calc(100% - var(--u)*2);transform:translateX(-50%);display:none;flex-direction:column;align-items:center;gap:5px;padding:7px 10px 8px;background:#f4f3ef;color:#0b0b0a;border:2px solid #0b0b0a;box-shadow:4px 4px 0 var(--tag-c,#f4f3ef);white-space:nowrap;pointer-events:none;z-index:5}
.tag::after{content:'';position:absolute;left:50%;top:100%;margin-left:-6px;border:6px solid transparent;border-top-color:#0b0b0a}
.tag b{font:900 14px/1 'Archivo',sans-serif;font-stretch:112%;text-transform:uppercase;letter-spacing:-.01em}
.tag span{display:flex;gap:4px;flex-wrap:nowrap}
.tag i{font:700 9.5px/1 'JetBrains Mono',monospace;font-style:normal;text-transform:uppercase;letter-spacing:.04em;padding:3px 5px;border:1.5px solid #0b0b0a}
.react~.tag{display:flex;animation:pop .22s ease-out}
:host([react="on"]){z-index:20}
.zz{position:absolute;left:58%;top:18%;font:700 calc(var(--u)*3.2)/1 'JetBrains Mono',monospace;color:var(--dude-ink,#f4f3ef);opacity:0}
.p-sleep:not(.react)~.zz{animation:zz 2.4s linear infinite}
.p-sleep:not(.react)~.zz.b{animation-delay:1.2s}
@keyframes sip{0%,55%{transform:rotateX(25deg)}65%,85%{transform:rotateX(148deg)}100%{transform:rotateX(25deg)}}
@keyframes nod{0%,100%{transform:rotateX(-24deg)}50%{transform:rotateX(-12deg)}}
@keyframes hbob{0%,100%{transform:rotateZ(-8deg)}50%{transform:rotateZ(8deg)}}
@keyframes bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(calc(var(--u)*-.8))}}
@keyframes tap{0%,100%{transform:rotateX(55deg)}50%{transform:rotateX(64deg)}}
@keyframes hop{0%,100%{transform:translateY(0)}45%{transform:translateY(calc(var(--u)*-5))}}
@keyframes kick{0%,100%{transform:rotateX(70deg)}50%{transform:rotateX(105deg)}}
@keyframes waveR{0%,100%{transform:rotateZ(-160deg)}50%{transform:rotateZ(-125deg)}}
@keyframes waveL{0%,100%{transform:rotateZ(160deg)}50%{transform:rotateZ(125deg)}}
@keyframes blink{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.1)}}
@keyframes zz{0%{opacity:0;transform:translate(0,0)}25%{opacity:1}100%{opacity:0;transform:translate(calc(var(--u)*4),calc(var(--u)*-8))}}
@keyframes pop{0%{transform:scale(0)}70%{transform:scale(1.25)}100%{transform:scale(1)}}
`;
let SHEET = null;
try { SHEET = new CSSStyleSheet(); SHEET.replaceSync(CSS); } catch(e) { SHEET = null; }
class BlockyDude extends HTMLElement {
  static get observedAttributes(){ return ['name','scale','react','dim','pose','prop','walking','prop-only','tag-name','tag-svcs']; }
  constructor(){ super(); this.attachShadow({mode:'open'}); this._hover=false;
    this.addEventListener('mouseenter',()=>{this._hover=true;this._sync();});
    this.addEventListener('mouseleave',()=>{this._hover=false;this._sync();}); }
  connectedCallback(){ this._build();
    if (!this._io && 'IntersectionObserver' in window) { this._io = new IntersectionObserver(([en]) => { this._vis = en.isIntersecting; if (this._stage) this._stage.classList.toggle('paused', !this._vis); }); this._io.observe(this); } }
  disconnectedCallback(){ if (this._io) { this._io.disconnect(); this._io = null; } }
  attributeChangedCallback(n, was, now){ if (was === now || !this.shadowRoot.firstChild) return;
    if (n==='react'||n==='walking') return this._sync();
    if (this._queued) return; this._queued = true;
    queueMicrotask(() => { this._queued = false; if (this.isConnected) this._build(); }); }
  _sync(){ if(!this._stage) return; this._stage.classList.toggle('react', this.getAttribute('react')==='on' || this._hover); this._stage.classList.toggle('walking', this.getAttribute('walking')==='on'); }
  _build(){
    const U = parseFloat(this.getAttribute('scale')) || 4;
    const L = LOOKS[this.getAttribute('name')] || LOOKS.Lukas;
        const dim = parseFloat(this.getAttribute('dim')) || 0;
    const shade = (col,br) => { const k = br*(1-dim); if (Math.abs(k-1) < .01) return col; return k > 1 ? `color-mix(in oklab, ${col}, #fff ${Math.round((k-1)*70)}%)` : `color-mix(in oklab, ${col}, #000 ${Math.round((1-k)*100)}%)`; };
    const el = (c) => { const d=document.createElement('div'); if(c) d.className=c; return d; };
    const at = (e,x,y,z) => { e.style.transform=`translate3d(${x*U}px,${y*U}px,${z*U}px)`; return e; };
    const box = (w,h,d,col,x,y,z) => {
      const b=el('box'), W=w*U, H=h*U, D=d*U;
      [['ft',W,H,`translateZ(${D/2}px)`,1],['bk',W,H,`rotateY(180deg) translateZ(${D/2}px)`,.68],['rt',D,H,`rotateY(90deg) translateZ(${W/2}px)`,.84],['lf',D,H,`rotateY(-90deg) translateZ(${W/2}px)`,.74],['tp',W,D,`rotateX(90deg) translateZ(${H/2}px)`,1.15],['bt',W,D,`rotateX(-90deg) translateZ(${H/2}px)`,.55]]
        .forEach(([n,fw,fh,t,br]) => { if (n==='bt') return; const f=el('f '+n); f.style.cssText=`width:${fw}px;height:${fh}px;margin:${-fh/2}px 0 0 ${-fw/2}px;transform:${t};background:${shade(col,br)}`; b.appendChild(f); });
      return at(b,x,y,z);
    };
    const grp = (cls,x,y,z) => { const g=at(el('g '+cls),x,y,z), r=el('rot'); g.appendChild(r); return [g,r]; };
    const pose = this.getAttribute('pose') || L.pose, prop = this.getAttribute('prop');
    const drop = (pose==='type'||pose==='typesit') ? ['can','bat','mug'] : [];
    const has = (a) => L.acc.includes(a) && !drop.includes(a);
    const stage = el('stage p-'+pose+(SIT[pose]?' sit':'')), bob = el('bob');
    const sh = el('shadow'); sh.style.cssText=`width:${14*U}px;height:${12*U}px;margin:${-6*U}px 0 0 ${-7*U}px;transform:rotateX(90deg)`;
    stage.appendChild(sh);
    if (SIT[pose]) stage.appendChild(box(10,4.6,7,'#8a6a45',0,-2.3,-2.2));
    stage.appendChild(bob);
    [['legL',-2],['legR',2]].forEach(([c,x]) => { const [g,r]=grp(c,x,-5,0); r.append(box(3,5,3,L.pants,0,2.5,0), box(3.2,1.4,3.8,L.shoes,0,4.4,.35)); if (has('cargo')) r.append(box(.5,1.8,2,'#2c2c2e',x<0?-1.6:1.6,2.4,0)); bob.appendChild(g); });
    const torso = box(8,7,5,L.shirt,0,-8.5,0); bob.appendChild(torso);
    if (has('print')) ['.ft','.bk'].forEach(s => { const fc=torso.querySelector(s); [[2.6,0,.3,7],[5.2,0,.3,7],[0,2.3,8,.3],[0,4.6,8,.3],[3.6,.8,.9,1],[1,3.1,.9,.9],[6.1,3.1,.9,.9],[3.6,5.4,.9,1]].forEach(([x,y,w,h]) => { const d=el(); d.style.cssText=`position:absolute;left:${x*U}px;top:${y*U}px;width:${w*U}px;height:${h*U}px;background:#e9e7e0`; fc.appendChild(d); }); });
    if (has('coat')) bob.append(box(8.5,8.4,5.5,L.shirt,0,-8.3,0), box(3.2,2.6,.3,'#0c0c0c',0,-10.8,2.85), box(.8,6,.3,'#2a2725',-1.9,-8.6,2.9), box(.8,6,.3,'#2a2725',1.9,-8.6,2.9));
    if (has('collar')) bob.append(box(4.6,1,5.5,'#ffffff',0,-12.1,0), box(.3,5,.2,'#cfcdc6',0,-9,2.6));
    if (has('logo')) bob.append(box(1.6,.7,.2,'#222',-1.5,-10.2,2.6));
    if (has('hoodie')) bob.append(box(8.4,7.2,5.4,L.shirt,0,-8.4,0), box(6.6,2.2,2.4,L.shirt,0,-12.4,-1.8), box(4.6,2.4,.3,'#5c6068',0,-9,2.85), box(4,.6,.3,'#8a8f98',0,-8.4,3), box(4.8,1.6,.4,'#26282b',0,-5.9,2.8));
    if (has('bat')) { const bg=at(el('g batg'),3.4,-7.4,6); bg.append(box(.8,3.4,.8,'#1c1c1c',0,0,0), box(2.4,8.2,.9,'#eadfb4',0,-5.8,0), box(2.5,1.4,1,'#d7c21e',0,-4.6,0), box(1.4,1.4,1,'#141414',0,-7.4,0)); bob.appendChild(bg); }
    if (has('sax')) { const G='#c9a24a'; bob.append(box(.7,.9,.9,'#111',1,-14.2,5.1), box(.6,1.8,.6,G,1.2,-13.1,5.4), box(1.5,8,1.5,G,1.5,-8.6,5.7), box(3,2.4,2.8,G,2.3,-4.2,5.9), box(2.4,.3,2.2,'#6b4a12',2.3,-5.5,5.9), box(.5,.5,.3,'#3a2a10',1.5,-10.4,6.5), box(.5,.5,.3,'#3a2a10',1.5,-8.6,6.5), box(.5,.5,.3,'#3a2a10',1.5,-6.8,6.5)); }
    if (has('guitar')) bob.append(box(6.6,6.2,1.8,'#7a2a10',-.4,-6.9,4), box(4.2,4,.2,'#c8641f',-.4,-6.7,4.95), box(1.6,1.6,.2,'#140c08',-.4,-7.4,5.05), box(8.4,1.1,.8,'#3a2414',-7.6,-8.6,4), box(2.2,1.7,.9,'#221610',-12.6,-8.8,4), box(4.4,.25,.2,'#d9d4c8',-3.8,-8.6,4.5));
    if (has('dungarees')) { const B=L.pants; bob.append(box(8.3,1.9,5.3,B,0,-5.9,0), box(5.4,4.4,.5,B,0,-7.4,2.65), box(3.2,1.8,.3,'#2c96c6',0,-7.6,2.95), box(1,3.6,.5,B,-2.3,-10.7,2.65), box(1,3.6,.5,B,2.3,-10.7,2.65), box(1,6,.5,B,-2.3,-8.8,-2.65), box(1,6,.5,B,2.3,-8.8,-2.65), box(.8,.8,.3,'#c9c9cc',-2.3,-9.4,2.95), box(.8,.8,.3,'#c9c9cc',2.3,-9.4,2.95), box(.3,3.4,.2,'#fff',-.9,-9.9,3.05), box(.3,3.4,.2,'#fff',.9,-9.9,3.05), box(6.4,1.8,2.2,L.shirt,0,-12.3,-1.8)); }
    if (has('print')) bob.append(box(4.4,1,5.3,'#161616',0,-12.1,0), box(.25,3.4,5.25,'#e9e7e0',0,-3.3,0));
    if (has('track')) bob.append(box(8.3,2.2,5.3,'#c8322c',0,-11,0), box(4.2,1,5.5,'#e8e8ea',0,-12.1,0), box(1,5,5.4,'#f4f3ef',-3.1,-7.6,0), box(1,5,5.4,'#f4f3ef',3.1,-7.6,0), box(.3,6,.2,'#111',0,-8.8,2.62));
    [['armL',-5.5],['armR',5.5]].forEach(([c,x]) => { const [g,r]=grp(c,x,-11.5,0);
      if (has('track')) r.append(box(3,3.4,3,'#c8322c',0,1.7,0), box(3.1,.9,3.1,'#f4f3ef',0,3.3,0), box(2.8,2.6,2.8,'#a3a5aa',0,4.9,0), box(2.4,1.5,2.4,L.skin,0,6.9,0));
      else r.append(box(3,3.4,3,L.shirt,0,1.7,0), box(2.7,3.6,2.7,L.skin,0,5.2,0));
      if (c==='armR' && has('iron')) { const tip=box(.4,.9,.4,'#ff7a2e',0,11.3,.3); tip.classList.add('tipg'); r.append(box(1.1,2.8,1.1,'#2466c9',0,7.6,.3), box(.8,.5,.8,'#111',0,9.2,.3), box(.4,1.8,.4,'#c9c9cc',0,10.3,.3), tip); }
      if (c==='armL' && has('pcb')) r.append(box(3.6,.3,2.8,'#1f7a3a',0,7.4,.6), box(.8,.5,.8,'#111',-.8,7.1,.4), box(.6,.4,.6,'#d9b44a',.9,7.1,1));
      if (c==='armR' && has('callphone')) r.append(box(.8,3,1.6,'#111',-1.4,6.6,.6));
      if (c==='armL' && has('watch')) r.append(box(2.9,.8,2.9,'#0b0b0a',0,6,0));
      if (c==='armR' && has('can')) r.append(box(2,3.2,2,'#d6322a',0,7.8,1.5), box(2.05,1,2.05,'#f4f3ef',0,7.6,1.5), box(1.9,.3,1.9,'#c9c9cc',0,6.1,1.5));
      if (c==='armR' && has('mug')) r.append(box(2.4,2.8,2.4,'#f4f3ef',0,7.6,1.4), box(2.5,.8,2.5,'oklch(0.76 0.17 25)',0,6.8,1.4));
      bob.appendChild(g); });
    const [hg,hr] = grp('head',0,-12,0);
    const head = box(9,9,9,L.skin,0,-4.5,0);
    const face = head.querySelector('.ft');
    [2,5.6].forEach(x => { const e=el('eye'); e.style.cssText=`left:${x*U}px;top:${4.4*U}px;width:${1.4*U}px;height:${1.8*U}px`; face.appendChild(e); });
    if (has('stubble')) [[2.2,7.4,4.6,1.7,.35],[3.4,8.1,2.2,.9,.6],[.4,5.6,1,2.6,.35],[7.6,5.6,1,2.6,.35]].forEach(([x,y,w,h,o]) => { const b=el(); b.style.cssText=`position:absolute;left:${x*U}px;top:${y*U}px;width:${w*U}px;height:${h*U}px;background:rgba(110,62,34,${o})`; face.appendChild(b); });
    if (has('brows')) [1.8,5.4].forEach(x => { const b=el(); b.style.cssText=`position:absolute;left:${x*U}px;top:${3.4*U}px;width:${1.9*U}px;height:${.6*U}px;background:#16110e`; face.appendChild(b); });
    if (has('shortbeard')) [[.4,6.2,1.1,2.6,.8],[7.5,6.2,1.1,2.6,.8],[.4,8.1,8.2,.9,.85],[2.6,6.4,3.8,.5,.9]].forEach(([x,y,w,h,o]) => { const b=el(); b.style.cssText=`position:absolute;left:${x*U}px;top:${y*U}px;width:${w*U}px;height:${h*U}px;background:rgba(10,7,6,${o})`; face.appendChild(b); });
    if (has('star')) { const s=el(); s.style.cssText=`position:absolute;left:${1*U}px;top:${6*U}px;width:${1.1*U}px;height:${1.1*U}px;background:#7fc8f2;transform:rotate(45deg)`; face.appendChild(s); }
    if (has('fullbeard')) [[.2,5.2,1.4,3.8,.9],[7.4,5.2,1.4,3.8,.9],[.2,7.9,8.6,1.1,.9],[1.4,7.5,6.2,.8,.85],[2.4,6.3,4.2,.6,.95],[3.2,8.2,2.6,.6,.5]].forEach(([x,y,w,h,o],i) => { const b=el(); b.style.cssText=`position:absolute;left:${x*U}px;top:${y*U}px;width:${w*U}px;height:${h*U}px;background:${i===5?'rgba(190,185,178,.7)':`rgba(32,24,20,${o})`}`; face.appendChild(b); });
    if (has('beard')) [[.3,5.8,1.3,3.2,.85],[7.4,5.8,1.3,3.2,.85],[.3,8,8.4,1,.85],[2.4,6.3,4.2,.6,.9],[3.6,7.9,1.8,.6,.7]].forEach(([x,y,w,h,o]) => { const b=el(); b.style.cssText=`position:absolute;left:${x*U}px;top:${y*U}px;width:${w*U}px;height:${h*U}px;background:rgba(22,15,11,${o})`; face.appendChild(b); });
    if (has('glasses')) { [1.3,4.9].forEach(x => { const g=el(); g.style.cssText=`position:absolute;left:${x*U}px;top:${3.7*U}px;width:${2.8*U}px;height:${2.6*U}px;box-sizing:border-box;border:${Math.max(1,.35*U)}px solid ${L.glass||'#d8c79c'};background:rgba(255,255,255,.12);z-index:2`; face.appendChild(g); }); const br=el(); br.style.cssText=`position:absolute;left:${4.1*U}px;top:${4.3*U}px;width:${.8*U}px;height:${Math.max(1,.35*U)}px;background:${L.glass||'#d8c79c'}`; face.appendChild(br); }
    const m=el('mouth'); m.style.cssText=has('stubble') ? `left:${3*U}px;top:${6.9*U}px;width:${3*U}px;height:${.6*U}px` : `left:${3.5*U}px;top:${7*U}px;width:${2*U}px;height:${.7*U}px`; face.appendChild(m);
    hr.append(head, box(9.4,2.6,9.4,L.hair,0,-8.2,0), box(9.4,6,1.4,L.hair,0,-6,-4.3));
    if (has('curls')) hr.append(box(9.8,8.2,1.8,L.hair,0,-4.9,-4.5), box(1.6,7.4,8.2,L.hair,-4.9,-5.1,-.7), box(1.6,7.4,8.2,L.hair,4.9,-5.1,-.7), box(6.4,1.8,2.2,L.hair,1.4,-7.5,4.1), box(2.2,2.4,2.2,L.hair,-4.4,-6,3.6), box(2.6,1.4,3,L.hair,-2.6,-9.8,1.2), box(3,1.4,3,L.hair,2.2,-9.9,-1.6), box(2.2,1.6,2.2,L.hair,5.2,-2.2,-.6), box(2.2,1.6,2.2,L.hair,-5.2,-2.2,-.6));
    if (has('cap')) hr.append(box(9.8,2.2,9.8,'#151515',0,-9.6,0), box(9,.7,4,'#151515',0,-8.8,6));
    if (has('beanie')) hr.append(box(9.8,3.4,9.8,'oklch(0.62 0.17 285)',0,-9.9,0), box(2.2,2.2,2.2,'#f4f3ef',0,-12.6,0));
    if (has('hardhat')) hr.append(box(10,3,10,Y,0,-10.1,0), box(11.6,.8,11.6,Y,0,-8.8,.4));
    if (has('headphones')) hr.append(box(10.8,1,2.2,'#151515',0,-9.8,0), box(1.6,3.8,3.4,L.cups||'oklch(0.76 0.17 285)',-5.2,-4.6,0), box(1.6,3.8,3.4,L.cups||'oklch(0.76 0.17 285)',5.2,-4.6,0));
    if (has('curlytop')) hr.append(box(9.8,3,9.8,L.hair,0,-9.8,-.3), box(2.4,1.6,2.4,L.hair,-2.8,-11.6,1.4), box(2.6,1.8,2.6,L.hair,.6,-11.8,-.6), box(2.2,1.5,2.2,L.hair,3.2,-11.4,2), box(2.4,1.6,2.4,L.hair,-1.4,-11.5,-3), box(3,1.4,1.2,L.hair,.8,-8,4.7), box(1.4,2.2,1.4,L.hair,-4.2,-7.6,4));
    if (has('twists')) hr.append(box(9.6,2.4,9.6,L.hair,0,-10.2,-.2), box(1.4,1.6,1.4,L.hair,-3,-11.8,1), box(1.4,1.8,1.4,L.hair,1.4,-12,-1.2), box(1.4,1.5,1.4,L.hair,3.6,-11.6,2), box(1.4,1.7,1.4,L.hair,-1,-11.9,-3.2), box(1.2,1.4,1.2,L.hair,-4.2,-11.5,-2));
    if (has('headband')) hr.append(box(9.8,1.8,9.8,'#3a3b3e',0,-8.6,0));
    if (has('slick')) hr.append(box(9.6,3.2,9.8,L.hair,0,-9.4,-.6), box(1.6,1.2,5,'#8d8a86',-1.6,-10.9,.4), box(1.3,3.4,.8,L.hair,1.4,-7.4,4.8), box(1.2,2.6,4,L.hair,-4.8,-6.4,.6), box(1.2,2.6,4,L.hair,4.8,-6.4,.6));
    if (has('mustard')) hr.append(box(9.9,3.6,9.9,'#d4a21e',0,-9.9,-.3), box(10.2,1.3,10.2,'#bd8e17',0,-8.4,-.3), box(7,2,7,'#d4a21e',0,-12.3,-1.6), box(3,1.2,.2,'#8e2a26',-2.2,-8.4,4.85));
    if (has('fringe')) hr.append(box(7.4,1.4,1.2,L.hair,-.4,-7.2,4.7), box(2,2.2,1.2,L.hair,-3,-6.4,4.7), box(1.2,3.2,3.4,L.hair,-4.8,-6.1,1.8), box(1.2,3.2,3.4,L.hair,4.8,-6.1,1.8));
    if (has('afro')) hr.append(box(12.4,5.4,12.4,L.hair,0,-9.4,-.9), box(10.4,1.8,10.4,L.hair,0,-12.6,-.9), box(2.2,7,10.4,L.hair,-5.9,-5.4,-1.6), box(2.2,7,10.4,L.hair,5.9,-5.4,-1.6), box(12,8.4,2.4,L.hair,0,-5.6,-5.8), box(3,1.6,2.4,L.hair,-3.4,-6.8,4.9), box(3.4,1.4,2.2,L.hair,1.2,-6.9,4.9), box(2.4,2.4,2.4,L.hair,-6.2,-1.9,-2), box(2.4,2.4,2.4,L.hair,6.2,-1.9,-2));
    if (has('shark')) hr.append(box(10,5.2,10,'#8e98a3',0,-7.6,-.3), box(1.2,4.2,4.4,'#8e98a3',0,-12,-1.4));
    if (has('camera')) hr.append(box(5.2,3.6,2.6,'#151515',0,-4.2,6.2), box(2.4,2.4,1.8,'#3a3a3a',0,-4.2,8.2));
    bob.appendChild(hg);
    if (has('phone')) bob.appendChild(box(3.4,4.6,.7,'#0b0b0a',0,-10.2,5.6));
    const bub = el('bubble'); bub.textContent='!';
    const z1 = el('zz'); z1.textContent='z'; const z2 = el('zz b'); z2.textContent='Z';
    this.shadowRoot.innerHTML = `<style>:host{--u:${U}px;display:inline-block!important}${SHEET ? '' : CSS}</style>`;
    if (SHEET && !this.shadowRoot.adoptedStyleSheets.length) this.shadowRoot.adoptedStyleSheets = [SHEET];
    const P = {
      desk: () => [box(15,1,7,'#5a3f28',0,-8.4,8), box(1,8,1,'#3a2a1c',-6.8,-4,5.2), box(1,8,1,'#3a2a1c',6.8,-4,5.2), box(1,8,1,'#3a2a1c',-6.8,-4,10.8), box(1,8,1,'#3a2a1c',6.8,-4,10.8), box(6.4,.4,4,'#c9c9cc',0,-9.1,7.4), box(6.4,4.4,.4,'#2a2a2e',0,-11.4,9.6), box(2,.6,.2,'oklch(0.76 0.17 25)',0,-11.4,9.85), box(1.4,1.8,1.4,'#d6322a',5,-9.8,7.6)],
      standdesk: () => [box(14,1,7,'#2a2a2e',0,-8.4,8), box(1,8,1,'#1a1a1a',-6.3,-4,5.2), box(1,8,1,'#1a1a1a',6.3,-4,5.2), box(1,8,1,'#1a1a1a',-6.3,-4,10.8), box(1,8,1,'#1a1a1a',6.3,-4,10.8), box(7,.4,2.6,'#3a3a3e',0,-9.1,6.6), box(9,5.4,.5,'#111',0,-13.6,10), box(.8,3,.8,'#222',0,-10.4,10), box(3,.4,.2,'oklch(0.76 0.17 25)',-1.5,-14.6,10.3), box(4,.4,.2,'oklch(0.76 0.17 210)',-1,-13.4,10.3), box(2,.4,.2,'oklch(0.76 0.17 150)',-2,-12.2,10.3)],
      bench: () => [box(15,1,7,'#8a6a45',0,-7.6,8), box(1,7,1,'#5a4530',-6.8,-3.5,5.2), box(1,7,1,'#5a4530',6.8,-3.5,5.2), box(1,7,1,'#5a4530',-6.8,-3.5,10.8), box(1,7,1,'#5a4530',6.8,-3.5,10.8), box(4,.3,3,'#1f7a3a',0,-8.3,7.2), box(.6,.4,.6,'#111',-.8,-8.6,7), box(.6,.4,.6,'#d9b44a',.9,-8.6,7.6), box(.5,6,.5,'#222',5.6,-11,10), box(3,1.2,2.4,Y,4.4,-14.2,9), box(3,2,2.2,'#c8322c',-5.2,-9.1,9)],
      printer: () => [box(8,1,7,'#2a2a2e',10,-.5,1), box(.8,11,.8,'#3a3a3e',6.4,-6,1), box(.8,11,.8,'#3a3a3e',13.6,-6,1), box(8,.8,.8,'#3a3a3e',10,-11.4,1), box(1.6,1.8,1.6,'#555',10.6,-10.2,1), box(.5,.6,.5,'#ff7a2e',10.6,-8.9,1), box(3,3.2,3,'oklch(0.76 0.17 150)',10.6,-2.6,1)],
      amp: () => [box(7,7,4.5,'#1a1a1a',-10,-3.5,.5), box(6,4.2,.2,'#3a3530',-10,-3,2.8), box(6,.8,.2,'#c9a24a',-10,-6,2.8), box(.4,.4,6,'#111',-6.2,-.4,3)],
      mic: () => [box(4,.4,4,'#222',-6,-.2,7), box(.5,8.6,.5,'#222',-6,-4.5,7), box(4,.5,.5,'#222',-4.2,-8.8,7), box(1.4,2.6,1.4,'#c9c9cc',-2.4,-8.6,7), box(1.5,1.3,1.5,'#555',-2.4,-9.9,7)],
      softbox: () => { const sb = box(7,5.4,1.4,'#f4f3ef',-10,-19,-2); sb.classList.add('glow'); return [box(5,.4,5,'#222',-10,-.2,-2), box(.5,16,.5,'#222',-10,-8,-2), sb, box(7.4,5.8,1,'#151515',-10,-19,-3)]; },
      board: () => [box(.5,11,.5,'#222',7.4,-5.5,0), box(.5,11,.5,'#222',13.6,-5.5,0), box(8,6.4,.5,'#f4f3ef',10.5,-13,.4), box(1.2,1.6,.3,'oklch(0.76 0.17 55)',8.2,-11.6,.8), box(1.2,2.8,.3,'oklch(0.76 0.17 55)',10,-12.2,.8), box(1.2,4.2,.3,'oklch(0.76 0.17 55)',11.8,-12.9,.8), box(6,.3,.3,'#0b0b0a',10.5,-10.7,.8)],
    };
    if (prop && P[prop]) stage.append(...P[prop]());
    if (this.hasAttribute('prop-only')) { bob.remove(); sh.remove(); const st2 = stage.querySelector(':scope > .box'); if (SIT[pose] && st2) st2.remove(); }
    const tn = this.getAttribute('tag-name'); let tag = null;
    if (tn) { tag = el('tag'); const b = document.createElement('b'); b.textContent = tn; const row = document.createElement('span');
      let svcs = []; try { svcs = JSON.parse(this.getAttribute('tag-svcs') || '[]'); } catch(e) {}
      svcs.forEach(([n,c]) => { const i = document.createElement('i'); i.textContent = n; i.style.background = c; row.appendChild(i); });
      if (svcs[0]) tag.style.setProperty('--tag-c', svcs[0][1]); tag.append(b, row); }
    stage.querySelectorAll('.f.bk,.f.lf').forEach(f => { if (!f.closest('.legL,.legR,.armL,.armR')) f.remove(); });
    this.shadowRoot.append(stage, bub, z1, z2); if (tag) this.shadowRoot.appendChild(tag);
    this._stage = stage; if (this._vis === false) stage.classList.add('paused'); this._sync();
  }
}
if (!customElements.get('blocky-dude')) customElements.define('blocky-dude', BlockyDude);
})();
