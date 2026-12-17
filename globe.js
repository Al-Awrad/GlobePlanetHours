'use strict';
const $ = id=>document.getElementById(id);
const canvas = $('earth'), ctx = canvas.getContext('2d');
const rad = Math.PI/180, clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const wrap=x=>((x+180)%360+360)%360-180;
const colors=['#c2a2ff','#61baff','#ff785e','#ffcb51','#52e1ad','#fd99d4','#cedfeb'];
const palette=colors.map(c=>c.slice(1).match(/../g).map(n=>parseInt(n,16)));
const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const glyph=p=>'<i>'+p.symbol+'</i>';
const tone=p=>colors[planets.indexOf(p)];
const coords=({lat,lon})=>Math.abs(lat).toFixed(2)+'°'+(lat<0?'S':'N')+' · '+Math.abs(lon).toFixed(2)+'°'+(lon<0?'W':'E');
let currentLocalTime=new Date(), local=null, selected=null, zone=null, filter=-1, bands=true;
let lon=22,lat=17,zoom=1,spin=!matchMedia('(prefers-reduced-motion: reduce)').matches;
let width,height,radius,frame,drag,dirty=true,lastFrame=0;
const surface=document.createElement('canvas'), brush=surface.getContext('2d');
const W=2048,H=1024;
let day,night,rows,solar;
async function texture(src){
    const img=new Image();
    img.src=src;
    await img.decode();
    const c=document.createElement('canvas');
    c.width=W;c.height=H;
    const g=c.getContext('2d');
    g.drawImage(img,0,0,W,H);
    return g.getImageData(0,0,W,H).data;
}

// The current Sun vector is independent of the camera, browser time zone
// and animation. Use SunCalc's apparent sunrise altitude at sea level.
const horizon=Math.sin(-.833*rad);
const phaseMinutes=m=>wrap(m/4)*4;
const rowIndex=a=>clamp(Math.floor((90-a)*H/180),0,H-1);
const longitudeAt=(row,i)=>wrap((row.start[i]-row.minutes)/4);
function prepareSun(){
    const d=currentLocalTime, minutes=(+d%86400000)/60000;
    const component=(a,b)=>Math.sin(SunCalc.getPosition(d,a,b).altitude);
    solar=[component(0,0),component(0,90),component(90,0)];
    const noon=720+phaseMinutes(minutes+Math.atan2(solar[1],solar[0])/rad*4-720);
    const horizontal=Math.hypot(solar[0],solar[1]);
    rows=Array.from({length:H},(_,y)=>{
        const a=90-(y+.5)*180/H;
        const cos=Math.cos(a*rad),sin=Math.sin(a*rad);
        const angle=Math.acos((horizon-sin*solar[2])/(cos*horizontal));
        // acos is NaN for polar day/night. Keep the lighting but omit hours.
        return {a,cos,sin,minutes,weekday:d.getUTCDay(),rise:noon-angle/rad*4,set:noon+angle/rad*4};
    });
    for(const row of rows){
        const {rise,set}=row;
        const start=row.start=new Float64Array(25);
        for(let i=0;i<=24;i++)start[i]=i<12?rise+i*(set-rise)/12:set+(i-12)*(1440-set+rise)/12;
    }
    // Anchor nearby boundaries to the same minute-based clock as the local
    // calculator. Preserve the solar model elsewhere and at polar latitudes.
    if(!local?.sun)return;
    const anchor=rows[rowIndex(local.lat)];
    const clock=clockMinutes(d);
    for(let i=0;i<24;i++){
        const target=localEdge(i);
        const delta=phaseMinutes(minutes+local.lon*4+target-clock-anchor.start[i]);
        if(!Number.isFinite(delta)||Math.abs(delta)>10)continue;
        const proximity=clamp((210-Math.abs(phaseMinutes(clock-target)))/90,0,1);
        if(!proximity)continue;
        for(const row of rows){
            const span=Math.min(row.set-row.rise,1440-row.set+row.rise);
            if(span<60)continue;
            const weight=Math.exp(-(((row.a-anchor.a)/5)**2));
            row.start[i]+=delta*proximity*weight;
            if(!i)row.start[24]=row.start[0]+1440;
        }
    }
}
function estimate(a,b){
    const row=rows[rowIndex(a)];
    if(!Number.isFinite(row.start[0]))return null;
    // A boundary mapped back from longitude can be a few ulps below
    // its exact minute. Use the new hour at equality, like the local clock.
    const t=row.minutes+b*4+1e-9;
    const shift=Math.floor((t-row.start[0])/1440);
    const value=t-1440*shift;
    let i=0;
    while(i<23&&value>=row.start[i+1])i++;
    const dayIndex=(row.weekday+shift+7)%7;
    return {planet:planets[(dayRulers[dayIndex]+i)%7],hourIndex:i%12,isDaytime:i<12,dayIndex,
        start:+currentLocalTime+(row.start[i]-value)*60000,
        end:+currentLocalTime+(row.start[i+1]-value)*60000};
}
const zones=new Int8Array(W*H),light=new Float32Array(W*H);
function makeAtlas(){
    prepareSun();
    const horizontal=Float32Array.from({length:W},(_,x)=>{
        const b=((x+.5)*360/W-180)*rad;
        return solar[0]*Math.cos(b)+solar[1]*Math.sin(b);
    });
    for(let y=0;y<H;y++){
        const row=rows[y], starts=row.start;
        let i=0,shift=-2;
        for(let x=0;x<W;x++){
            const k=y*W+x;
            light[k]=row.sin*solar[2]+row.cos*horizontal[x]-horizon;
            if(!Number.isFinite(starts[0])){zones[k]=-1;continue}
            const t=row.minutes+(x+.5)*1440/W-720;
            if(shift===-2 || t>=starts[24]+1440*shift){
                shift=Math.floor((t-starts[0])/1440); i=0;
            }
            while(i<23 && t>=starts[i+1]+1440*shift)i++;
            // The light transition and the first day/night hours share an edge.
            light[k]=(i<12?1:-1)*Math.abs(light[k]);
            zones[k]=(dayRulers[(row.weekday+shift+7)%7]+i)%7;
        }
    }
    dirty=true;
}
function resize(){
    width=canvas.clientWidth;height=canvas.clientHeight;
    const scale=Math.min(devicePixelRatio,2);
    canvas.width=width*scale;canvas.height=height*scale;
    ctx.setTransform(scale,0,0,scale,0,0);
    radius=Math.min(width*.466,(height-(width<640?108:68))/2)*zoom;
    dirty=true;
}
new ResizeObserver(resize).observe(canvas);
function project(a,b){
    const dl=(b-lon)*rad, c=Math.cos(a*rad), s=Math.sin(a*rad);
    const z=c*Math.cos(dl), v=lat*rad;
    return [width/2+radius*c*Math.sin(dl),height/2-radius*(s*Math.cos(v)-z*Math.sin(v)),z*Math.cos(v)+s*Math.sin(v)];
}
function inverse(x,y){
    const u=(x-width/2)/radius, v=(height/2-y)/radius;
    if(u*u+v*v>1)return null;
    const z=Math.sqrt(1-u*u-v*v), a=lat*rad;
    return {lat:Math.asin(clamp(v*Math.cos(a)+z*Math.sin(a),-1,1))/rad,
        lon:wrap(lon+Math.atan2(u,z*Math.cos(a)-v*Math.sin(a))/rad)};
}
// Inverse orthographic projection. Render a smaller frame in motion, then
// resolve at display density when the user stops to inspect a point.
function paint(){
    dirty=false;
    const scale=Math.min(drag?.active ? 0.72 : spin ? 1 : devicePixelRatio, (spin||drag?.active?610:1400)/Math.min(width,height));
    const w=Math.ceil(Math.min(width,2*radius)*scale),h=Math.ceil(Math.min(height,2*radius)*scale);
    if(surface.width!==w||surface.height!==h){
        surface.width=w;surface.height=h;frame=brush.createImageData(w,h);
    }
    const out=frame.data, sin=Math.sin(lat*rad), cos=Math.cos(lat*rad);
    const center=(lon+180)*W/360;
    for(let j=0;j<h;j++){
        const v=(h/2-j-.5)/(radius*scale);
        for(let i=0;i<w;i++){
            const u=(i+.5-w/2)/(radius*scale), k=(j*w+i)*4;
            const r=1-u*u-v*v;
            if(r<=0){out[k+3]=0;continue}
            const z=Math.sqrt(r);
            const y=clamp(Math.floor((.5-Math.asin(clamp(v*cos+z*sin,-1,1))/Math.PI)*H),0,H-1);
            const x=Math.floor(center+Math.atan2(u,z*cos-v*sin)*W/(2*Math.PI))&(W-1);
            const idx=y*W+x, p=idx*4, sun=light[idx], n=zones[idx];
            const mix=clamp(.5+sun*8,0,1);
            const daylight=mix*mix*(3-2*mix);
            const edge=(1-z)**3;
            const tint=bands&&n>=0?(filter===-1 ? .32 : n===filter ? .68 : .025):0;
            const line=tint&&zones[idx+1]!==n ? .32 : 0;
            const shade=.77+.23*z;
            const glow=clamp(1-Math.abs(sun)*12,0,1)**3;
            // Dim the night terrain and tints together, preserving bright cities.
            const lights=clamp((night[p]-48)/110,0,1);
            for(let c=0;c<3;c++){
                const lit=day[p+c]*(1.08+.27*Math.max(0,sun))+22;
                const dark=night[p+c]*(.35+lights*1.45)+c*3;
                const base=lit*daylight+dark*(1-daylight);
                const color=tint?palette[n][c]*(tint*(.26+.74*daylight)+line*.6):0;
                out[k+c]=(base*(1-tint*.4)+color)*shade+edge*(42+c*75)+glow*(74-c*25);
            }
            out[k+3]=255;
        }
    }
    brush.putImageData(frame,0,0);
    ctx.clearRect(0,0,width,height);
    ctx.fillStyle='#d9ecff';
    for(let i=1;i<420;i++){
        ctx.globalAlpha=.15+(i%9)*.066;
        ctx.fillRect(width*((i*13.14743)%1),height*((i*i*7.12121)%1),i%6?1:1.7,1.3);
    }
    ctx.globalAlpha=1;
    ctx.save();ctx.shadowColor='#4199ff';ctx.shadowBlur=39;
    ctx.fillStyle='#183353';ctx.beginPath();ctx.arc(width/2,height/2,radius,0,2*Math.PI);ctx.fill();ctx.restore();
    ctx.drawImage(surface,(width-w/scale)/2,(height-h/scale)/2,w/scale,h/scale);
    ctx.strokeStyle='#8acbff99';ctx.lineWidth=1;ctx.stroke();
    const sunriseLabel=drawBoundary(0,'Sunrise','#ffdb77');
    drawBoundary(12,'Sunset','#ff927e',sunriseLabel);
    if(bands)for(let i=0;i<24;i++){
        const row=rows[H/2], b=wrap(((row.start[i]+row.start[i+1])/2-row.minutes)/4);
        const [x,y,z]=project(0,b);
        const info=estimate(0,b);
        if(z<.58||!info||radius<135||filter>=0&&planets[filter]!==info.planet)continue;
        pin(x,y,info.planet.symbol,tone(info.planet),radius<210?10:14);
    }
    if(bands)drawHourTrack();
    if(local)marker(local,local.sun?(localHour().isDaytime?'You · Day':'You · Night'):'You','#ffd385');
    if(selected)marker(selected,selected.name||'Selected','#fff');
}
// Project each half of the terminator and clip the rear hemisphere.
function drawBoundary(index,label,color,other){
    let connected=false, best=null;
    ctx.save();
    ctx.beginPath();
    for(const row of rows){
        if(!Number.isFinite(row.rise)){connected=false;continue}
        const [x,y,z]=project(row.a,longitudeAt(row,index));
        if(z<=0){connected=false;continue}
        if(connected)ctx.lineTo(x,y);else ctx.moveTo(x,y);
        connected=true;
        if(z<.32||x<45||x>width-45||y<72||y>height-78)continue;
        if(other&&Math.abs(x-other.x)<73&&Math.abs(y-other.y)<34)continue;
        if([local,selected].some(pt=>{
            if(!pt)return false;
            const [mx,my,mz]=project(pt.lat,pt.lon);
            return mz>0&&Math.abs(mx-x)<75&&Math.abs(my-y-8)<37;
        }))continue;
        const score=Math.abs(y-height*.31)+Math.abs(x-width*.5)*.14;
        if(!best||score<best.score)best={x,y,score};
    }
    ctx.strokeStyle=color;ctx.lineWidth=1.8;
    ctx.shadowBlur=7;ctx.shadowColor=color;ctx.stroke();
    if(best){
        const {x,y}=best;
        ctx.shadowBlur=0;ctx.fillStyle='#07101ef5';
        ctx.beginPath();ctx.roundRect(x-33,y-12,66,24,12);ctx.fill();
        ctx.lineWidth=1;ctx.stroke();
        ctx.font='600 13px Segoe UI, sans-serif';ctx.fillStyle=color;
        ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,x,y);
    }
    ctx.restore();
    return best;
}
function pin(x,y,label,color,r){
    ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);
    ctx.fillStyle='#06101ee6';ctx.fill();ctx.strokeStyle=color;ctx.stroke();
    ctx.fillStyle=color;ctx.font=(r+3)+'px "Segoe UI Symbol",sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,x,y);
}
function marker(point,label,color){
    const [x,y,z]=project(point.lat,point.lon);
    if(z<=0)return;
    pin(x,y,'•',color,8);
    ctx.font='bold 13px Segoe UI';ctx.lineWidth=4;ctx.strokeStyle='#08111d';ctx.strokeText(label,x,y-20);ctx.fillText(label,x,y-20);
}
function animate(now){
    if(!document.hidden&&day&&(dirty||spin&&now-lastFrame>60)){
        if(spin)lon=wrap(lon+Math.min(120,now-lastFrame)*.002);
        lastFrame=now;paint();
    }
    requestAnimationFrame(animate);
}
function setSpin(on){
    spin=on;dirty=true;
    $('spin').textContent=spin?'Pause Animation':'Resume Animation';
}
function setZoom(n){zoom=clamp(n,1,4);resize()}
function turn(dx,dy){exploring=true;setSpin(false);lon=wrap(lon+dx);lat=clamp(lat+dy,-90,90)}
function inspect(point){
    if(!point)return;
    if(local && !point.name){
        const [x,y,z]=project(local.lat,local.lon), [px,py]=project(point.lat,point.lon);
        if(z>0&&Math.hypot(px-x,py-y)<10){home();return}
    }
    setSpin(false);selected=point;zone=null;render();
}
canvas.onpointerdown=e=>{
    if(!e.isPrimary)return;
    $('hover').hidden=true;
    canvas.setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,active:false};
    setSpin(false);
};
canvas.onpointermove=e=>{
    if(!drag){
        if(e.pointerType==='mouse')showHover(e);
        return;
    }
    if(drag.id!==e.pointerId)return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(!drag.active&&Math.hypot(dx,dy)<4)return;
    turn(-dx/radius/rad,dy/radius/rad);
    Object.assign(drag,{x:e.clientX,y:e.clientY,active:true});
};
canvas.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    if(!drag.active)inspect(inverse(e.offsetX,e.offsetY));
    drag=null;dirty=true;
};
canvas.onpointercancel=()=>{drag=null;dirty=true};
canvas.onkeydown=e=>{
    const move={ArrowRight:[10,0],ArrowLeft:[-10,0],ArrowUp:[0,10],ArrowDown:[0,-10]}[e.key];
    if(move)turn(...move);
    else if(e.key==='Enter')inspect({lat,lon});
    else return;
    e.preventDefault();
};
$('spin').onclick=()=>setSpin(!spin);
$('plus').onclick=()=>setZoom(zoom*1.35);
$('minus').onclick=()=>setZoom(zoom/1.35);
function faceBoundary(index){
    exploring=true;
    setSpin(false);
    lon=longitudeAt(rows[H/2],index);
    lat=0;setZoom(1);
}
$('sunrise').onclick=()=>faceBoundary(0);
$('sunset').onclick=()=>faceBoundary(12);
function home(){
    selected=zone=null;lon=local?.lon??longitudeAt(rows[H/2],0);lat=local?.lat??0;
    setSpin(false);setZoom(1);render();
}
$('home').onclick=$('reset').onclick=home;
function mode(on,n=-1){
    bands=on;filter=n;dirty=true;
    $('bands').setAttribute('aria-pressed',on);
    $('natural').setAttribute('aria-pressed',!on);
    $('clear').hidden=n<0;
    [...$('legend').children].forEach((btn,i)=>btn.setAttribute('aria-pressed',i===n));
}
$('bands').onclick=$('clear').onclick=()=>mode(true);
$('natural').onclick=()=>mode(false);
planets.forEach((p,i)=>{
    const b=document.createElement('button');
    b.style.setProperty('--tone',tone(p));b.innerHTML=glyph(p)+p.name;
    b.onclick=()=>mode(true,i===filter?-1:i);
    $('legend').append(b);
});
$('help').onclick=()=>$('guide').showModal();
$('close').onclick=()=>$('guide').close();
function clockMinutes(d){
    return d.getHours()*60+d.getMinutes()+d.getSeconds()/60+d.getMilliseconds()/60000;
}
function localEdge(i){
    const rise=parseTime(local.sun.sunrise),set=parseTime(local.sun.sunset);
    // The existing calculator reads whole minutes. The first whole minute
    // inside a fractional interval is when the displayed hour actually changes.
    return Math.ceil((i<12?rise+i*(set-rise)/12:set+(i-12)*(1440-set+rise)/12)-1e-9);
}
function localHour(){
    if(!local?.sun)return null;
    return hourAt(Math.floor(clockMinutes(currentLocalTime)),
        parseTime(local.sun.sunrise),parseTime(local.sun.sunset));
}
function clockLabel(value){
    const minute=((Math.floor(value)%1440)+1440)%1440;
    return String(Math.floor(minute/60)).padStart(2,'0')+':'+String(minute%60).padStart(2,'0');
}
const timeZones=['Pacific/Auckland','Asia/Bangkok','Asia/Shanghai','Africa/Cairo','Africa/Johannesburg',
    'America/Chicago','Asia/Kolkata','Asia/Dubai','Europe/Istanbul','Asia/Jakarta','Europe/London',
    'America/Los_Angeles','Asia/Riyadh','America/Mexico_City','America/New_York','Europe/Paris',
    'Asia/Riyadh','America/Sao_Paulo','Asia/Singapore','Australia/Sydney','Asia/Tokyo'];
function pointRange(info){
    const tz=selected.timeZone||'UTC';
    const fmt=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',timeZone:tz});
    const start=fmt.format(info.start),end=fmt.format(info.end);
    return start+' – '+end+(end<start?' (+1 day)':'')+(selected.timeZone?' · City time':' · UTC');
}
function localRange(i){
    const a=localEdge(i),b=localEdge(i+1);
    return clockLabel(a)+' – '+clockLabel(b)+(a<1440&&b>=1440?' (+1 day)':'');
}
function updateProgress(now){
    const mine=localHour();
    const i=mine?mine.hourIndex+(mine.isDaytime?0:12):-1;
    const point=selected&&estimate(selected.lat,selected.lon);
    const active=point||(!selected&&mine&&(zone===null||zone===i));
    $('progress').hidden=!active;
    if(!active)return;
    const start=point?point.start:localEdge(i)*60000;
    const end=point?point.end:localEdge(i+1)*60000;
    let t=point?+now:clockMinutes(now)*60000;
    if(!point&&t<start)t+=86400000;
    const fraction=clamp((t-start)/(end-start),0,1);
    $('elapsed').value=fraction;
    const left=Math.max(0,Math.ceil((end-t)/1000));
    $('remaining').textContent=Math.floor(left/60)+'m '+String(left%60).padStart(2,'0')+'s left';
    $('percent').textContent=Math.floor(fraction*100)+'% elapsed';
}
// At a fixed latitude the western edge is the start of the hour. Draw
// the elapsed arc up to the stationary point and the rest to the east.
function drawHourTrack(){
    const pt=selected||local;
    if(!pt||zone!==null)return;
    const info=selected?estimate(pt.lat,pt.lon):localHour();
    if(!info)return;
    const row=rows[rowIndex(pt.lat)],i=info.hourIndex+(info.isDaytime?0:12);
    const left=longitudeAt(row,i),right=longitudeAt(row,i+1);
    if(!Number.isFinite(left)||wrap(pt.lon-left)<-1e-7||wrap(right-pt.lon)<-1e-7)return;
    ctx.save();
    ctx.lineCap='round';
    ctx.shadowColor='#030814';ctx.shadowBlur=3;
    for(const [a,b,color] of [[left,pt.lon,'#ffda83'],[pt.lon,right,'#ffffffcc']]){
        ctx.beginPath();
        let connected=false;
        for(let k=0;k<=24;k++){
            const [x,y,z]=project(pt.lat,a+wrap(b-a)*k/24);
            if(z<=0){connected=false;continue}
            if(connected)ctx.lineTo(x,y);else ctx.moveTo(x,y);
            connected=true;
        }
        ctx.strokeStyle=color;ctx.lineWidth=3;ctx.stroke();
    }
    for(const b of [left,right]){
        const [x,y,z]=project(pt.lat,b);
        if(z>0){ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(x,y,3,0,2*Math.PI);ctx.fill()}
    }
    ctx.restore();
}
function render(){
    const focusIndex=[...$('strip').querySelectorAll('button')].indexOf(document.activeElement);
    const mine=localHour();
    const weekday=mine?.dayIndex??currentLocalTime.getUTCDay();
    const index=mine?mine.hourIndex+(mine.isDaytime?0:12):-1;
    $('basis').textContent=weekdays[weekday]+(mine?' · Your astronomical day':' · UTC');
    const planetAt=i=>planets[(dayRulers[weekday]+i)%7];
    const info=zone!==null?{planet:planetAt(zone),hourIndex:zone%12,isDaytime:zone<12}
        :selected?estimate(selected.lat,selected.lon):mine;
    $('city').value=selected?.name||'';
    $('context').textContent=zone!==null?'Selected zone':selected?(selected.name||'Selected point')+' · Estimate':'Your Local Planetary Hour:';
    $('home').hidden=!selected&&zone===null;
    $('home').textContent=local?'Your hour':'Reset view';
    $('location-info').textContent=selected?coords(selected):zone!==null?'':local?
        coords(local)+(local.sun?' · Sunrise '+local.sun.sunrise.slice(0,5)+' · Sunset '+local.sun.sunset.slice(0,5):''):'';
    if(info){
        const p=info.planet;
        $('reading').style.setProperty('--tone',tone(p));
        $('reading').innerHTML='<h3>'+glyph(p)+' '+p.name+'</h3>Hour '+(info.hourIndex+1)+' ('+
            (info.isDaytime?'Daytime':'Nighttime')+')<p>'+p.guidance+'</p>';
    }else{
        $('reading').textContent=selected?'No sunrise or sunset at this latitude today.':'Location needed';
    }
    const range=selected&&info?pointRange(info):mine?localRange(zone??index)+' · Local':'';
    $('range').textContent=range;
    $('range').hidden=!range;
    document.querySelector('.live').hidden=zone!==null&&zone!==index;
    updateProgress(currentLocalTime);
    $('strip').replaceChildren();
    for(let side=0;side<2;side++){
        const part=document.createElement('div');
        part.innerHTML='<span class="label">'+(side?'☾ Night':'☀ Day')+'</span><div class="hours"></div>';
        for(let j=0;j<12;j++){
            const i=12*side+j,p=planetAt(i),b=document.createElement('button');
            b.style.setProperty('--tone',tone(p));
            b.title=p.name+' Hour '+(j+1)+(side?' (Nighttime)':' (Daytime)')+(mine?' · '+localRange(i):'')+(i===index?' · YOUR HOUR':'');
            b.setAttribute('aria-label',b.title);
            b.setAttribute('aria-pressed',i===zone);
            b.innerHTML=glyph(p)+(j+1)+(mine?'<small>'+clockLabel(localEdge(i))+'</small>':'');
            if(i===index)b.className='mine';
            b.onclick=()=>{zone=i;selected=null;render();$('strip').querySelectorAll('button')[i].focus({preventScroll:true});
                if(innerWidth<821)$('context').scrollIntoView({block:'center'})};
            part.lastChild.append(b);
        }
        $('strip').append(part);
    }
    if(focusIndex>=0)$('strip').querySelectorAll('button')[focusIndex].focus({preventScroll:true});
    dirty=true;
}
let ticket=0,exploring=false;
async function locate(renew=false){
    const id=++ticket,btn=$('location-btn');
    btn.disabled=true;btn.textContent='Getting location...';$('notice').textContent='';
    try{
        const point=renew?local:await getCurrentPosition().then(({coords})=>({lat:coords.latitude,lon:coords.longitude}));
        if(id!==ticket)return;
        btn.textContent='Getting sun data...';
        const sun=await fetchSunriseSunset(point.lat,point.lon);
        if(id!==ticket)return;
        if(!sun.sunrise||!sun.sunset||!(parseTime(sun.sunrise)<parseTime(sun.sunset))){
            $('notice').textContent='No usable sunrise and sunset for this location today.';
            local={lat:point.lat,lon:point.lon};
        }else local={lat:point.lat,lon:point.lon,sun};
        currentLocalTime=new Date();
        makeAtlas();
        if(!renew&&!selected&&zone===null&&!exploring)home();
        else render();
    }catch(err){
        if(id!==ticket)return;
        $('notice').textContent=btn.textContent==='Getting sun data...'?'Sun data unavailable. Try again or select a point on Earth.':
            'Unable to get location. Please allow location access or check your settings.';
    }finally{
        if(id===ticket){btn.disabled=false;btn.textContent='Get Location'}
    }
}
$('location-btn').onclick=()=>{exploring=false;selected=zone=null;locate()};
function update(force=false){
    const now=new Date(),newDay=currentLocalTime.toDateString()!==now.toDateString();
    $('clock').innerHTML='<b>'+now.toISOString().slice(11,19)+' UTC</b><br>Local: '+now.toLocaleTimeString('en-US');
    // Keep the moving horizon live independently of camera rotation.
    if(!force&&Math.floor(+now/60000)===Math.floor(+currentLocalTime/60000)){
        if(Math.abs(now-currentLocalTime)>=10000){
            currentLocalTime=now;
            makeAtlas();
            if(selected)render();
        }
        updateProgress(now);
        return;
    }
    currentLocalTime=now;
    if(local&&newDay){local.sun=null;locate(true)}
    makeAtlas();render();
}
$('refresh').onclick=()=>{update(true);if(local)locate(true)};
$('time-btn').onclick=()=>update(true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)update()});
const cities=[
    ['Auckland',-36.85,174.76],['Bangkok',13.76,100.5],['Beijing',39.91,116.4],
    ['Cairo',30.04,31.24],['Cape Town',-33.92,18.42],['Chicago',41.88,-87.63],
    ['Delhi',28.61,77.21],['Dubai',25.2,55.27],['Istanbul',41.01,28.98],
    ['Jakarta',-6.21,106.85],['London',51.51,-.13],['Los Angeles',34.05,-118.24],
    ['Makkah',21.42,39.83],['Mexico City',19.43,-99.13],['New York',40.71,-74.01],
    ['Paris',48.86,2.35],['Riyadh',24.71,46.68],['São Paulo',-23.55,-46.63],
    ['Singapore',1.35,103.82],['Sydney',-33.87,151.21],['Tokyo',35.68,139.69]
];
for(const [name] of cities)$('city').add(new Option(name,name));
$('city').onchange=()=>{
    const city=cities.find(c=>c[0]===$('city').value);
    if(!city){home();return}
    const [name,a,b]=city;
    lat=a;lon=b;setZoom(1);
    inspect({lat,lon,name,timeZone:timeZones[cities.indexOf(city)]});
};
canvas.onpointerleave=()=>{$('hover').hidden=true};
function showHover(e){
    const box=$('hover'),point=inverse(e.offsetX,e.offsetY);
    box.hidden=!point||spin;
    if(box.hidden)return;
    const n=estimate(point.lat,point.lon);
    box.textContent=(n?n.planet.symbol+' '+n.planet.name+' · '+(n.isDaytime?'Day':'Night')+' '+(n.hourIndex+1):'No daily sunrise or sunset')+'\n'+coords(point);
    box.style.left=Math.min(e.offsetX+14,width-box.offsetWidth-8)+'px';
    box.style.top=Math.max(4,e.offsetY-box.offsetHeight-10)+'px';
}
resize();setSpin(spin);mode(true);update(true);lon=longitudeAt(rows[H/2],0);lat=0;setInterval(update,1000);
Promise.all([texture('earth.jpg?v=228deba2e4b6'),texture('night.jpg?v=355ab23dd132')]).then(images=>{
    [day,night]=images;requestAnimationFrame(animate);
}).catch(()=>{$('hint').textContent='Earth textures unavailable. Reload the page over HTTPS.'});
locate();
