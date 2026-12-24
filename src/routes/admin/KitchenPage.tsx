import {useState} from 'react';
import {Link} from 'react-router-dom';
import {getKitchenTickets,updateKitchenTicket,type KitchenStatus,type KitchenTicketDto} from '../../api/kitchen';
import {useStaffIdentity} from '../../features/staff/StaffContext';
import {useLiveStaffData} from '../../features/staff/useLiveStaffData';
const events=['kitchen.ticket.created','kitchen.ticket.updated','order.updated'] as const;
const stages=[
 {key:'NEW',title:'Sırada',caption:'Hazırlığı bekleyenler',border:'border-orange-300',pill:'bg-orange-100 text-orange-900',action:'Hazırlamaya başla',next:'PREPARING'},
 {key:'PREPARING',title:'Hazırlanıyor',caption:'Ocakta ve tezgahta',border:'border-indigo-300',pill:'bg-indigo-100 text-indigo-900',action:'Hazır bildir',next:'READY'},
 {key:'READY',title:'Servise hazır',caption:'Masasına götürülecekler',border:'border-emerald-300',pill:'bg-emerald-100 text-emerald-900',action:'Servis edildi',next:'SERVED'}
] as const;
function time(value:string|Date){return new Intl.DateTimeFormat('tr-TR',{timeZone:'Europe/Istanbul',hour:'2-digit',minute:'2-digit'}).format(new Date(value));}
function options(value:unknown){
 if(!Array.isArray(value))return [];
 return value.slice(0,20).flatMap(x=>typeof x==='object'&&x!==null&&'name'in x&&typeof x.name==='string'?[x.name]:[]);
}
export function KitchenPage(){
 const staff=useStaffIdentity();const {data:tickets,updated,busy,issue,refresh}=useLiveStaffData(getKitchenTickets,events);
 const [writing,setWriting]=useState(''),[cancel,setCancel]=useState(''),[message,setMessage]=useState(''),[failure,setFailure]=useState('');
 const advance=async(t:KitchenTicketDto,state:KitchenStatus)=>{
  if(writing||issue)return;setWriting(t.id);setMessage('');setFailure('');
  try{await updateKitchenTicket(t.id,state,t.kitchenStatus);setCancel('');setMessage(t.nameSnapshot+' için mutfak güncellendi.');}
  catch(e){setFailure(e instanceof Error?e.message:'Mutfak kaydı güncellenemedi.');}
  finally{refresh();setWriting('');}
 };
 return <main className="mx-auto max-w-7xl px-4 py-7 md:px-8 md:py-10">
  <header className="flex flex-wrap items-end justify-between gap-5 rounded-3xl bg-slate-950 px-6 py-6 text-white">
   <div><p className="text-xs font-semibold uppercase tracking-[.2em] text-amber-300">Mutfak · Hazırlık panosu</p><h1 className="mt-2 text-3xl font-bold">Mutfak Ekranı</h1><p className="mt-2 text-sm text-slate-300">Masadan gelen biletleri hazırlıktan servise takip edin.</p></div>
   <div className="text-sm"><p className="text-slate-300">{updated?'Son güncelleme '+time(updated):'İlk liste alınıyor…'}</p><button type="button" disabled={busy} onClick={refresh} className="mt-2 rounded-lg border border-slate-500 px-3 py-2 text-white">{busy?'Yenileniyor…':'Listeyi yenile'}</button></div>
  </header>
  {issue&&<p role="alert" className="mt-4 rounded-xl bg-amber-50 p-4 text-amber-950">{issue} Son alınan liste gösteriliyorsa güncel olmayabilir. Değişiklik yapmak için yeniden yükleyin.</p>}
  {failure&&<p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-rose-900">{failure}</p>}
  {message&&<p role="status" className="mt-3 text-sm text-emerald-800">{message}</p>}
  {tickets&&<div className="mt-6 grid items-start gap-4 lg:grid-cols-3">
   {stages.map(s=>{const rows=tickets.filter(t=>t.kitchenStatus===s.key);return <section key={s.key} aria-label={s.title} className={'rounded-2xl border-t-4 bg-slate-100/80 p-3 '+s.border}>
    <header className="flex items-start justify-between px-1 py-2"><div><h2 className="text-lg font-bold text-slate-950">{s.title}</h2><p className="text-xs text-slate-600">{s.caption}</p></div><span aria-label={rows.length+' bilet'} className={'rounded-full px-3 py-1 text-sm font-bold '+s.pill}>{rows.length}</span></header>
    {rows.length===0&&<p className="my-3 rounded-xl border border-dashed border-slate-300 px-3 py-6 text-sm text-slate-600">Bu aşamada bilet yok.</p>}
    <div className="mt-2 space-y-3">{rows.map(t=><article key={t.id} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
     <div className="flex items-center justify-between text-xs text-slate-500"><strong className="rounded-md bg-slate-100 px-2 py-1 text-slate-700">Masa {t.order.session.table.code}</strong><time dateTime={t.createdAt}>{time(t.createdAt)}</time></div>
     <div className="mt-3 flex items-baseline justify-between gap-3"><h3 className="text-lg font-bold text-slate-950">{t.nameSnapshot}</h3><span className="shrink-0 text-sm font-semibold">{t.quantity} adet</span></div>
     {options(t.selectedOptions).length>0&&<p className="mt-2 text-sm text-slate-700">{options(t.selectedOptions).join(', ')}</p>}
     {t.notes&&<p className="mt-2 break-words rounded-lg bg-amber-50 p-2 text-sm text-amber-950">{t.notes}</p>}
     <button type="button" disabled={Boolean(writing||issue)} onClick={()=>void advance(t,s.next)} className="mt-4 min-h-10 w-full rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{writing===t.id?'Kaydediliyor…':s.action}</button>
     {s.key!=='READY'&&<div className="mt-2 text-xs">{cancel===t.id?<><p className="text-slate-700">Yalnız mutfak işini iptal eder. Adisyon veya ödeme değişmez.</p><div className="mt-1 flex gap-3"><button disabled={Boolean(writing||issue)} onClick={()=>void advance(t,'CANCELLED')} className="p-2 font-semibold text-rose-800 underline">Mutfakta iptal et</button><button className="p-2 underline" onClick={()=>setCancel('')}>Vazgeç</button></div></>:<button disabled={Boolean(writing||issue)} type="button" className="px-1 py-2 text-slate-600 underline" onClick={()=>setCancel(t.id)}>İptal seçenekleri</button>}</div>}
    </article>)}</div></section>;})}
  </div>}
  {staff.role==='OWNER'&&<Link to="/admin/dashboard" className="mt-6 inline-block text-sm underline">Genel bakışa dön</Link>}
 </main>;
}
