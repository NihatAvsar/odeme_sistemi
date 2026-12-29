import {useState} from 'react';
import {Link} from 'react-router-dom';
import {getOverview,type FloorTable} from '../../api/overview';
import {useLiveStaffData} from '../../features/staff/useLiveStaffData';
import {getTableStatusLabel,getTableStatusStyles} from './table-status';
const events=['tables.created','table.updated','order.updated','order-request.created','order-request.updated','table.action.created','table.action.updated'] as const;
const tr=new Intl.Collator('tr',{numeric:true});
const priority=(t:FloorTable)=>t.waiterCalls||t.billRequests||t.notes?0:t.requests?1:t.status==='OCCUPIED'?2:t.status==='CLEANING'?3:t.status==='RESERVED'?4:t.status==='AVAILABLE'?5:6;
const fold=(s:string)=>s.toLocaleLowerCase('tr-TR');
export function DashboardPage(){
 const {data,issue,busy,updated,refresh}=useLiveStaffData(getOverview,events);
 const [search,setSearch]=useState(''),[limit,setLimit]=useState(12);
 const tables=data?.tables??[], active=tables.filter(t=>t.status==='OCCUPIED').length;
 const count=(key:'requests'|'waiterCalls'|'billRequests'|'notes')=>tables.reduce((s,t)=>s+t[key],0);
 const matches=tables.filter(t=>fold('Masa '+t.code+' '+(t.name??'')).includes(fold(search.trim()))).sort((a,b)=>priority(a)-priority(b)||tr.compare(a.code,b.code));
 return <main className="mx-auto max-w-7xl px-4 py-7 md:px-8 md:py-10">
  <header className="flex flex-wrap items-end justify-between gap-4 rounded-3xl bg-slate-950 px-6 py-6 text-white">
   <div><p className="text-xs font-bold uppercase tracking-[.2em] text-amber-300">Servis · Salon</p><h1 className="mt-2 text-3xl font-bold">Restoran özeti</h1><p className="mt-2 text-sm text-slate-300">Hangi masanın önce ilgiye ihtiyacı olduğunu görün.</p></div>
   <div className="text-sm"><p className="text-slate-300">{updated?'Son güncelleme '+updated.toLocaleTimeString('tr-TR',{timeZone:'Europe/Istanbul',hour:'2-digit',minute:'2-digit'}):'İlk liste alınıyor…'}</p><button type="button" disabled={busy} onClick={refresh} className="mt-2 rounded-lg border border-slate-500 px-3 py-2">{busy?'Yenileniyor…':'Yenile'}</button></div>
  </header>
  {issue&&<p role="alert" className="mt-4 rounded-xl bg-amber-50 p-4 text-amber-950">{issue} {data?'Son alınan liste gösteriliyor.':''}</p>}
  {data&&<>
   <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <Stat label="Servisteki masa" value={active} text={tables.length+' masadan'} to="/admin/tables"/>
    <Stat label="Onay bekleyen sipariş" value={count('requests')} text="Sipariş listesi" to="/admin/pending-orders"/>
    <Stat label="Garson çağrısı" value={count('waiterCalls')} text="Açık ve görülen çağrılar" to="/admin/table-actions"/>
    <Stat label="Hesap isteği" value={count('billRequests')} text="Kasaya bildirilen istekler" to="/admin/table-actions"/>
   </div>
   {data.recentNotes.length>0&&<section aria-label="Son masa notları" className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 p-4"><h2 className="font-bold">Son masa notları</h2>{data.recentNotes.map(n=><p key={n.id} className="mt-1 break-words text-sm"><strong>Masa {n.tableCode}:</strong> {n.text}</p>)}</section>}
   <section className="mt-6 rounded-3xl border border-slate-200 bg-white p-5">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><h2 className="text-xl font-bold">Masa Özeti</h2><p className="mt-1 text-sm text-slate-600">İsteği olan masalar en üstte.</p></div><label className="text-sm font-medium">Masa ara<input type="search" value={search} onChange={e=>{setSearch(e.target.value);setLimit(12);}} placeholder="Numara veya masa adı" className="ml-2 rounded-lg border px-3 py-2"/></label></header>
    <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{matches.slice(0,limit).map(t=>{
     const effective=t.requests?'PENDING_APPROVAL':t.status,styles=getTableStatusStyles(effective);
     return <Link key={t.id} to={'/admin/tables/'+encodeURIComponent(t.id)} className={'rounded-xl border p-4 focus-visible:outline-2 '+styles.card}>
      <div className="flex justify-between gap-2"><h3 className="text-lg font-bold">Masa {t.code}</h3><span className={'rounded-full px-3 py-1 text-xs font-semibold '+styles.badge}>{getTableStatusLabel(effective)}</span></div>
      {t.name&&t.name!=='Masa '+t.code&&<p className="mt-1 text-sm">{t.name}</p>}
      <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">{[[t.requests,'sipariş'],[t.waiterCalls,'garson çağrısı'],[t.billRequests,'hesap isteği'],[t.notes,'not']].filter(([v])=>Number(v)>0).map(([v,n])=><span key={n} className="rounded-md bg-white px-2 py-1 text-slate-800">{v} {n}</span>)}{!t.requests&&!t.waiterCalls&&!t.billRequests&&!t.notes&&<span className="text-slate-600">Açık istek yok</span>}</div>
     </Link>;})}</div>
    {matches.length===0&&<p className="p-4 text-sm text-slate-600">Bu aramayla eşleşen masa yok.</p>}
    {matches.length>limit&&<button className="mt-4 rounded-lg border px-4 py-2 text-sm font-semibold" onClick={()=>setLimit(n=>n+12)}>Daha fazla masa göster</button>}
   </section>
  </>}
 </main>;
}
function Stat({label,value,text,to}:{label:string;value:number;text:string;to:string}){
 return <Link to={to} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200"><p className="text-sm font-semibold text-slate-700">{label}</p><strong className="mt-1 block text-3xl text-slate-950">{value}</strong><span className="mt-2 block text-xs text-slate-600">{text}</span></Link>;
}
