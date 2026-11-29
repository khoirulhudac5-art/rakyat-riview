// Existing authenticated API and restricted wrapper contract; never opens access.
import {normalizeDashboard} from '../pembeli/dashboard-data.mjs';
// Normalize only values actually supplied by the owner-scoped analytics RPC.
// Missing daily aggregates are unknown, not zero and not fabricated history.
export function normalizeBuyerAnalytics(raw={},now=new Date()){
 const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta'}).format(now);
 const rows=Array.isArray(raw.chart_data)&&raw.chart_data.length?raw.chart_data:Array.isArray(raw.series)?raw.series:[];
 const chart_data=rows.map(row=>{
  const n=count(row.count??row.scans??row.visits),date=row.date;
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||n===null)return null;
  const at=new Date(date+'T00:00:00Z');if(!Number.isFinite(at.valueOf())||at.toISOString().slice(0,10)!==date)return null;
  return{date,count:n,day_name:new Intl.DateTimeFormat('id-ID',{weekday:'short',timeZone:'UTC'}).format(at),day_label:new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',timeZone:'UTC'}).format(at)};
 }).filter(Boolean).sort((a,b)=>a.date.localeCompare(b.date));
 const todayRow=chart_data.find(row=>row.date===today);
 return{...raw,total_scans:count(raw.total_scans??raw.visits),scans_today:count(raw.scans_today)??todayRow?.count??null,chart_data,daily_available:chart_data.length>0};
}
export async function requestBuyer(action,body,retry=true){
 let response;
 try{response=await fetch('/api/buyer'+(body?'':'?action='+action),{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json','X-Buyer-Request':'1'}:{},...(body?{body:JSON.stringify({...body,action})}:{})});}
 catch{throw Error('Koneksi terputus. Silakan coba lagi.');}
 const data=await response.json().catch(()=>({}));
 if(response.status===401&&data.refreshable!==false&&retry&&action!=='refresh'&&action!=='signout'){
  await requestBuyer('refresh',{},false);return requestBuyer(action,body,false);
 }
 if(!response.ok){const error=Error(data.error||'Permintaan belum dapat diproses.');error.status=response.status;error.code=data.code;throw error;}
 return data;
}
export async function ownedDashboard(simulation=false){
 const data=await requestBuyer('cards');return normalizeDashboard(data,{simulation});
}
