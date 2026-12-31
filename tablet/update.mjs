// Collects report results from this session's transcript and seals them for one screen.
// Only the holder of the private key (never stored here) can open the .bin files.
//   node tablet/update.mjs plan [full]   print the requests to make
//   node tablet/update.mjs seal          check the answers and write the .bin files
import fs from 'fs';import path from 'path';import os from 'os';import {createRequire} from 'module';import {fileURLToPath} from 'url';
const here=path.dirname(fileURLToPath(import.meta.url)),nacl=createRequire(import.meta.url)('./nacl.cjs'),DAY=86400;
const PLAN=path.join(os.tmpdir(),'tablet-plan.json'),n=v=>Math.round((+v||0)*100)/100;
const mode=process.argv[2];
if(mode==='plan'){
  const full=process.argv[3]==='full'||new Date().getUTCDay()===1,end=Math.floor(Date.now()/1000/DAY)*DAY-DAY,e=new Date(end*1000);
  const ms=[];for(let k=23;k>=0;k--){const u=j=>Date.UTC(e.getUTCFullYear(),e.getUTCMonth()-k+j,1)/1000;ms.push([u(0),Math.min(u(1)-DAY,end)])}
  const w=l=>[[end-(l-1)*DAY,end],[end-(2*l-1)*DAY,end-l*DAY]],rng={365:w(365),90:w(90),30:w(30)},P=l=>l.map(([start,end])=>({start,end}));
  const periods=[P([...ms.slice(-3),...Object.values(rng).flat()])];if(full)periods.push(P(ms.slice(0,12)),P(ms.slice(12)));
  fs.writeFileSync(PLAN,JSON.stringify({at:Date.now(),full,end,ms,rng,periods}));
  console.log(JSON.stringify({full,period_requests:periods,...(full?{table_requests:[rng[365][0],...rng[90]].map(([period_start,period_end])=>({period_start,period_end}))}:{})}));
}else if(mode==='seal'){
  const p=JSON.parse(fs.readFileSync(PLAN)),root=path.join(os.homedir(),'.claude/projects'),uses={},got=[];
  const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(f=>f.isDirectory()?walk(path.join(d,f.name)):f.name.endsWith('.jsonl')?[path.join(d,f.name)]:[]);
  for(const f of walk(root)){if(fs.statSync(f).mtimeMs<p.at)continue;
    for(const line of fs.readFileSync(f,'utf8').split('\n')){let o;try{o=JSON.parse(line)}catch{continue}
      const c=o.message?.content;if(!Array.isArray(c)||!(Date.parse(o.timestamp)>=p.at))continue;
      for(const b of c){
        if(b.type==='tool_use'&&b.input?.user_intent!==undefined||b.type==='tool_use'&&/__list_accounts$/.test(b.name))uses[b.id]=[b.name.split('__').pop(),b.input];
        if(b.type==='tool_result'&&uses[b.tool_use_id]){let t=typeof b.content==='string'?b.content:(b.content||[]).map(x=>x.text||'').join('');
          const m=t.match(/saved to: (\S+\.(?:txt|json))/);if(m&&fs.existsSync(m[1])){t=fs.readFileSync(m[1],'utf8');if(t.trimStart().startsWith('[{'))try{t=JSON.parse(t).map(x=>x.text||'').join('')}catch{}}
          const i=t.indexOf('{'),j=t.lastIndexOf('}');let d;try{d=JSON.parse(t.slice(i,j+1))}catch{continue}
          got.push([...uses[b.tool_use_id],d])}}}}
  const need=[],find=(tool,ok)=>got.filter(([t,i,d])=>t===tool&&ok(i,d)).pop()?.[2];
  const acc=find('list_accounts',()=>true)?.accounts;if(!acc)throw'missing: list_accounts';
  const src=acc.flatMap(a=>[a.has_amazon&&{c:'Amazon',id:a.account_id,t:''},a.has_walmart&&{c:'Walmart',id:a.account_id,t:'walmart_'}]).filter(Boolean);
  const norm=(c,i)=>{const w=c==='Walmart';return{sales:n(i.Sales),units:n(w?i.UnitsSold:i.Units),refunds:Math.abs(n(w?i.UnitsRefunds:i.Refunds)),profit:n(i.NetProfit),cogs:n(i.ProductCosts),fees:n(w?i.Fees:i.AmazonFees),ship:n(i.Shipping),ads:n(i.Advertising),ref:w?0:n(i.ProductRefunds),other:n(i.Expenses)}};
  const zero=norm('Amazon',{}),add=(a,b)=>Object.fromEntries(Object.keys(a).map(k=>[k,n(a[k]+b[k])]));
  const one=(s,[a,b])=>{for(const[t,i,d]of[...got].reverse())if(t===s.t+'dashboard_period'&&i.account_id===s.id)for(const x of d.result||[])if(x.start===a&&x.end===b&&x.status!=='preparing'){const v=Array.isArray(x.data)?x.data[0]:x.data;if(v?.Info)return norm(s.c,v.Info)}
    need.push(`${s.t}dashboard_period ${s.id} start=${a} end=${b}`);return zero};
  const both=r=>Object.fromEntries(['Amazon','Walmart'].map(c=>[c,r.map(x=>src.filter(s=>s.c===c).map(s=>one(s,x)).reduce(add,zero))]));
  const last=p.ms.slice(-3),A={at:Date.now(),end:p.end,ms:last,ch:both(last),rng:{},inv:[],al:[]};
  for(const k in p.rng)A.rng[k]={span:p.rng[k][0],prev:p.rng[k][1],...both(p.rng[k])};
  for(const s of src){const r=find(s.t+'inventory',i=>i.account_id===s.id);if(r?.status!=='success'){need.push(`${s.t}inventory ${s.id}`);continue}const w=s.c==='Walmart';
    for(const x of r.result||[])if(+x.SalesVelocity>0)A.inv.push({c:s.c,sku:x.SKU,name:x.Name,have:n(w?x.Available:x.FBAStock),coming:n(w?x.SentToWFS:x.SentToFBA)+n(x.Ordered),v:n(x.SalesVelocity),out:x.RunningOutOfStock,re:x.TimeToReorder,qty:n(x.QtyToReorder),cost:n(x.Cost)})}
  const by={};for(const s of src.filter(s=>s.c==='Amazon')){const r=find('alerts',i=>i.account_id===s.id);if(r?.status!=='success'){need.push(`alerts ${s.id}`);continue}
    for(const g of r.result||[]){const l=r.types?.[g.id]?.label||r.types?.[g.Type]?.label||g.name||'Other';by[l]=(by[l]||0)+n(g.countChildren)}}
  A.al=Object.entries(by).sort((a,b)=>b[1]-a[1]);
  const out={a:A};
  if(p.full){const B={at:Date.now(),end:p.end,ms:p.ms,ch:both(p.ms),prod:[]};
    const table=(s,[a,b])=>{const rows=[];for(let pg=1;;pg++){const r=find(s.t+'dashboard_table',i=>i.account_id===s.id&&i.period_start===a&&i.period_end===b&&(i.page||1)===pg);if(r?.status!=='success'){need.push(`${s.t}dashboard_table ${s.id} period_start=${a} period_end=${b} page=${pg}`);return rows}rows.push(...(r.result||[]).map(x=>x.Info||x));if(pg*200>=+(r.total||0))return rows}};
    for(const s of src){if(!one(s,p.rng[365][0]).sales)continue;const q=p.rng[90].map(x=>new Map(table(s,x).map(r=>[r.Id,n(r.Sales)])));
      for(const x of table(s,p.rng[365][0]))B.prod.push({c:s.c,name:x.Name,sku:x.SKU,sales:n(x.Sales),units:n(x.Units),profit:n(x.NetProfit),cost:Math.abs(n(x.ProductCosts)),a:q[0].get(x.Id)||0,b:q[1].get(x.Id)||0})}
    out.b=B}
  if(need.length){console.error('NOT WRITTEN. Still missing:\n'+[...new Set(need)].join('\n'));process.exit(1)}
  seal(out);
}else if(mode==='file')seal(JSON.parse(fs.readFileSync(process.argv[3])));
function seal(out){for(const[key,suffix]of[['key.pub',''],['key-phone.pub','-phone']]){const file=path.join(here,key);if(suffix&&!fs.existsSync(file))continue;
  const pub=Buffer.from(fs.readFileSync(file,'utf8').trim(),'base64');
  for(const k in out){const e=nacl.box.keyPair(),no=nacl.randomBytes(nacl.box.nonceLength),m=new Uint8Array(Buffer.from(JSON.stringify(out[k])));
    fs.writeFileSync(path.join(here,k+suffix+'.bin'),Buffer.concat([e.publicKey,no,nacl.box(m,no,new Uint8Array(pub),e.secretKey)]).toString('base64'));console.log('sealed',k+suffix,m.length,'bytes')}}}
