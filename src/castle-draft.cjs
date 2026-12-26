'use strict';
// Drafts a closed castle with gates on terrain the caller has verified. Advisory only: used by the tool player_castle_plan.
const dirs=['N','E','S','W'],opposite={N:'S',S:'N',E:'W',W:'E'};
const deltas=[[1,0],[-1,0],[0,1],[0,-1]];
const point=(x,y)=>({x,y}),key=(x,y)=>x+','+y;
const inside=(r,x,y)=>x>=r.x&&y>=r.y&&x<r.x+r.width&&y<r.y+r.height;
function validRect(r,w,h){return r.x>=0&&r.y>=0&&r.width>0&&r.height>0&&r.x+r.width<=w&&r.y+r.height<=h}
function castle(input){
 const {mapWidth:w,mapHeight:h,keep,buildable,blocked=[],enemyDirections=[],stoneBudget,wallStoneCost}=input;
 if(!validRect(buildable,w,h)||!inside(buildable,keep.x,keep.y)||blocked.some(r=>!validRect(r,w,h)))throw Error('Invalid verified terrain bounds or keep');
 const avoid=(x,y)=>blocked.some(r=>inside(r,x,y));if(avoid(keep.x,keep.y))throw Error('Keep is in excluded terrain');
 let pressure=Object.fromEntries(dirs.map(d=>[d,enemyDirections.filter(t=>t===d).length]));
 let gateSide=dirs.slice().sort((a,b)=>pressure[a]-pressure[b])[0];
 // Economy access is a stronger requirement than enemy direction if verified.
 if(input.resourceAccessSide)gateSide=input.resourceAccessSide;
 const localLimit=Math.min(32,keep.x-buildable.x,keep.y-buildable.y,buildable.x+buildable.width-1-keep.x,buildable.y+buildable.height-1-keep.y)-2;
 if(localLimit<6)throw Error('Not enough verified buildable space around keep for a closed design; change bounds or use a compact existing fortress');
 const all=c=>[...c.values()];
 let result=null;
 for(let rad=Math.min(localLimit,24);rad>=6&&!result;rad--){
  const rows=stoneBudget!==undefined&&wallStoneCost!==undefined?Math.floor(stoneBudget/wallStoneCost):Infinity;
  for(let layers of rad>=11?[2,1]:[1]){
   const p=new Map(),rings=[],towers=[],gates=[];
   const walkable=(x,y)=>inside(buildable,x,y)&&!avoid(x,y);
   const put=(x,y,type,ring)=>{let k=key(x,y);if(!walkable(x,y))return false;p.set(k,{x,y,type,ring});return true};
   let okay=true;
   for(let layer=0;layer<layers;layer++){
    let r=rad-layer*5,x1=keep.x-r,x2=keep.x+r,y1=keep.y-r,y2=keep.y+r;
    if(r<5){okay=false;break}
    let side=gateSide,offset=layer===0?Math.max(2,Math.floor(r/3)):-Math.max(2,Math.floor(r/3));
    let gate=side==='N'?point(keep.x+offset,y1):side==='S'?point(keep.x+offset,y2):side==='W'?point(x1,keep.y+offset):point(x2,keep.y+offset);
    for(let x=x1;x<=x2;x++)for(let y of [y1,y2])if(!put(x,y,'wall',layer+1))okay=false;
    for(let y=y1+1;y<y2;y++)for(let x of [x1,x2])if(!put(x,y,'wall',layer+1))okay=false;
    const gatePair=side==='N'||side==='S'?[gate,point(gate.x+1,gate.y)]:[gate,point(gate.x,gate.y+1)];
    for(let g of gatePair){if(!put(g.x,g.y,'gate',layer+1))okay=false;}
    gates.push({layer:layer+1,side,opening:gatePair});
    for(let [x,y] of [[x1,y1],[x1,y2],[x2,y1],[x2,y2],[keep.x,y1],[keep.x,y2],[x1,keep.y],[x2,keep.y]]){if(p.get(key(x,y))?.type==='gate')continue;if(!put(x,y,'tower-anchor',layer+1))okay=false;towers.push({x,y,layer:layer+1});}
    rings.push({layer:layer+1,x1,x2,y1,y2});
   }
   if(!okay||all(p).length>rows)continue;
   // Graph check: gate openings must connect outside and keep; closed perimeter must isolate keep.
   const R=rings[0],minx=R.x1-1,maxx=R.x2+1,miny=R.y1-1,maxy=R.y2+1;
   const flood=(start,open,breaches=new Set())=>{const q=[start],visited=new Set([key(start.x,start.y)]);for(let i=0;i<q.length;i++){let a=q[i];for(let [dx,dy] of deltas){let x=a.x+dx,y=a.y+dy,k=key(x,y),cell=p.get(k);if(x<minx||x>maxx||y<miny||y>maxy||visited.has(k)||!walkable(x,y)||(cell&&!(cell.type==='gate'&&open)&&!breaches.has(k)))continue;visited.add(k);q.push({x,y})}}return visited};
   let g=gates[0].opening[0],start=gateSide==='N'?point(g.x,g.y-1):gateSide==='S'?point(g.x,g.y+1):gateSide==='W'?point(g.x-1,g.y):point(g.x+1,g.y);
   if(!walkable(start.x,start.y))continue;
   if(!flood(start,true).has(key(keep.x,keep.y))||flood(start,false).has(key(keep.x,keep.y)))continue;
   const inner=rings.at(-1),reserve=[];for(let r of [2,3])for(let [dx,dy] of deltas){let x=keep.x+dx*r,y=keep.y+dy*r;if(walkable(x,y)&&!p.has(key(x,y)))reserve.push(point(x,y))}
   const protectedSites=[];for(let y=inner.y1+2;y<inner.y2-1;y+=3)for(let x=inner.x1+2;x<inner.x2-1;x+=3){if(Math.abs(x-keep.x)+Math.abs(y-keep.y)<4||!walkable(x,y)||reserve.some(r=>r.x===x&&r.y===y))continue;protectedSites.push(point(x,y))}
   if(protectedSites.length<2)continue;
   result={extent:R,layers,rings,gates,towers,anchors:all(p),protectedSiteCandidates:protectedSites,reserve,wallEquivalentCount:all(p).length,abstractConnectivity:{gatesOpenReachKeep:true,gatesClosedKeepIsolated:true},planningNotes:['Two offset gates avoid a straight entry when there are two rings. Corners and midpoints are tower anchors, not actual building footprints.','Add stair access, gate guards, archers/crossbows, a melee reserve around keep and economy, and protection from fire. Place actual buildings using checked game footprints.','Keep an unobstructed route from each gate to production and an army rally point. Validate every actual tile and movement path in game.']};
   break;
  }
 }
 if(!result)throw Error('No viable ring fits verified terrain and the supplied wall-only budget. Use a smaller footprint or provide actual buildable area/stone costs; do not force a blocked castle.');
 const enemy=input.enemyLords||[],extra=[];
 if(enemy.some(e=>['Nizar','Caliph','Wazir'].includes(e)))extra.push('Prioritize gate/stair patrols, keep reserve, and fire separation; do not depend on one wall.');
 if(enemy.some(e=>['Wolf','Richard','Frederick','Pig'].includes(e)))extra.push('Overlapping crossbow coverage, protected artillery, fallback ring and reserve to intercept siege; test blind spots and range.');
 if(enemy.some(e=>['Saladin','Emir','Nomad','Lioness'].includes(e)))extra.push('Keep farms behind protected approach and mobile interception groups; cover exposed supply lanes.');
 return {...result,map:{width:w,height:h,keep,buildable,blocked},enemyDirections,gateSide,enemyLords:enemy,adaptations:extra,siegeBudgetEstimate:stoneBudget!==undefined&&wallStoneCost!==undefined?{wallEquivalentStone:result.wallEquivalentCount*wallStoneCost,availableStone:stoneBudget,warning:'Not total build cost: tower, gate, stairs, building footprints and moat costs are not priced.'}:null,unknowns:['Actual building footprints, height, terrain costs, sight lines, ranged coverage, resource locations and pathfinding must be verified in the game.','No claim of zero weak points. This is a conceptual tile anchor plan, not a directly importable AIV or placement command.']};
}
module.exports = { castle };
