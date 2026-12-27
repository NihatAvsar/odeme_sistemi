import {useCallback,useEffect,useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {AdjacentDayCollections} from '../../features/closing/AdjacentDayCollections';
import {ClosingWeek} from '../../features/closing/ClosingWeek';
import {ClosingHistory} from '../../features/closing/ClosingHistory';
import {ChannelEntries} from '../../features/closing/ChannelEntries';
import {loadClosing,saveCheck,type ClosingData,type Countable,type Counts} from '../../api/closing';
import {countedChannels,exportClosingCsv,labels,money,parseCount,todayInTurkey} from '../../features/closing/closing-display';

const emptyText:Record<Countable,string>={cash:'',terminal:'',online:''};
const diffLabel=(n:number)=>n===0?'Eşleşiyor':money(Math.abs(n))+(n>0?' fazla':' eksik');
const card='rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const muted='text-sm leading-6 text-slate-600';
const button='rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-2 disabled:opacity-50';
export function ClosingPage(){
 const [day,setDay]=useState(todayInTurkey),[report,setReport]=useState<ClosingData|null>(null);
 const [pendingDay,setPendingDay]=useState<string|null>(null);
 const [text,setText]=useState(emptyText),[note,setNote]=useState(''),[busy,setBusy]=useState(true),[saving,setSaving]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const abort=useRef<AbortController|null>(null);
 const key=useRef<{signature:string;id:string}|null>(null);
 useEffect(()=>{if(pendingDay)document.getElementById('keep-count-draft')?.focus();},[pendingDay]);
 const refresh=useCallback(async(d:string)=>{
  abort.current?.abort(); const ac=new AbortController(); abort.current=ac;
  setBusy(true); setError('');
  try{const data=await loadClosing(d,ac.signal);if(!ac.signal.aborted)setReport(data);}
  catch(e){if(!ac.signal.aborted){setReport(null);setError(e instanceof Error?e.message:'Gün sonu yüklenemedi.');}}
  finally{if(!ac.signal.aborted)setBusy(false);}
 },[]);
 useEffect(()=>{if(day)void refresh(day);return()=>abort.current?.abort();},[day,refresh]);
 let counts:Counts={cash:null,terminal:null,online:null}; let inputError='';
 try{counts={cash:parseCount(text.cash),terminal:parseCount(text.terminal),online:parseCount(text.online)};}catch(e){inputError=(e as Error).message;}
 const hasCount=countedChannels.some(c=>counts[c]!==null);
 async function save(){
  if(!report||busy||saving||!hasCount||inputError||report.day!==day)return;
  const signature=JSON.stringify([report.revision,counts,note]);if(key.current?.signature!==signature)key.current={signature,id:crypto.randomUUID()};
  setSaving(true);setMessage('');setError('');
  try{
   await saveCheck({day,requestKey:key.current.id,displayedRevision:report.revision,counts,note});
   setMessage('Sayım kaydı saklandı. Ödeme ve adisyon tutarları değiştirilmedi.');
   setPendingDay(null);setText(emptyText);setNote('');await refresh(day);
  }catch(e){setError(e instanceof Error?e.message:'Sayım kaydedilemedi.');}
  finally{setSaving(false);}
 }
 const hasDraft=!!note.trim()||countedChannels.some(ch=>!!text[ch].trim());
 function applyDay(value:string){
  if(saving)return;
  setPendingDay(null);setDay(value);setText(emptyText);setNote('');setReport(null);setMessage('');setError('');key.current=null;
 }
 function chooseDay(value:string){
  if(!value||value===day||saving)return;
  if(hasDraft){setPendingDay(value);return;}
  applyDay(value);
 }
 const box=report&&report.day===day?report:null;
 return <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-7 md:py-9">
  <header className="flex flex-wrap items-end justify-between gap-4">
   <div><span className="text-xs font-semibold uppercase tracking-widest text-emerald-800">Restoran / Kasa</span><h1 className="mt-2 text-3xl font-semibold text-slate-950">Gün sonu kontrolü</h1><p className={muted}>Uygulamadaki tahsilatları sayım ve POS raporunuzla karşılaştırın.</p></div>
   <Link to="/admin/reports" className={button}>Diğer raporlar</Link>
  </header>
  <section className={card+' flex flex-wrap items-end justify-between gap-3'} aria-label="Rapor günü">
   <div><label htmlFor="closing-day" className="block text-sm font-semibold">Rapor günü</label><input id="closing-day" type="date" min="2017-01-01" max={todayInTurkey()} value={day} disabled={saving} onChange={e=>chooseDay(e.target.value)} className="mt-1 rounded-lg border border-slate-300 px-3 py-2" /><span className="ml-2 whitespace-nowrap text-xs text-slate-500">Türkiye saati · 00.00–24.00</span></div>
   <div className="flex flex-wrap gap-2"><button type="button" disabled={busy||saving} className={button} onClick={()=>void refresh(day)}>Yenile</button><button type="button" disabled={!box||busy||saving||!!inputError} className={button} title="Seçili günün güncel raporunu ve ekrana girdiğiniz sayımları indirir. Kaydedilmiş bir sayım için aşağıdaki dökümü kullanın." onClick={()=>box&&exportClosingCsv(box,counts)}>CSV indir</button></div>
  </section>
  {pendingDay&&<section role="group" aria-labelledby="discard-draft" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
   <h2 id="discard-draft" className="font-semibold">Kaydedilmemiş sayım var</h2><p className="my-2">{pendingDay.split('-').reverse().join('.')} gününe geçerseniz ekrandaki taslak silinir. Daha önce kaydedilen sayımlar değişmez.</p>
   <div className="flex flex-wrap gap-2"><button id="keep-count-draft" type="button" disabled={saving} className={button} onClick={()=>{setPendingDay(null);document.getElementById('closing-day')?.focus();}}>Taslağı koru</button><button type="button" disabled={saving} className={button} onClick={()=>applyDay(pendingDay)}>Taslağı bırak ve günü aç</button></div>
  </section>}
  {busy&&<p role="status" className={muted}>Rapor yükleniyor…</p>}
  {error&&<p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
  {message&&<p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-900">{message}</p>}
  {box&&<>
   <section aria-label="Tahsilat özeti" className="grid gap-3 sm:grid-cols-3">
    <div className="rounded-2xl bg-slate-900 p-5 text-white"><p className="text-sm">Kaydedilen brüt tahsilat</p><p className="mt-2 text-3xl font-semibold">{money(box.recordedGrossCents)}</p><p className="mt-1 text-xs text-slate-300">{box.recordedCount} başarılı işlem · yalnız TRY</p></div>
    <div className={card}><p className={muted}>Adisyona uygulanan</p><p className="mt-2 text-2xl font-semibold">{money(box.recordedPrincipalCents)}</p></div>
    <div className={card}><p className={muted}>İsteğe bağlı bahşiş</p><p className="mt-2 text-2xl font-semibold">{money(box.recordedTipCents)}</p></div>
   </section>
   <section className={card}>
    <h2 className="text-lg font-semibold">Kanal karşılaştırması</h2><p className={muted}>Nakit için açılış parasını ve kasa hareketlerini hariç tutun. POS ve çevrim içi için komisyon kesilmeden önceki brüt tahsilatı karşılaştırın. Ölçmediğiniz alanı boş bırakın.</p>
    <div className="mt-3 divide-y divide-slate-200">{countedChannels.map(ch=>{const b=box.buckets.find(x=>x.channel===ch)!;const actual=counts[ch];return <div key={ch} className="grid items-center gap-2 py-3 sm:grid-cols-[1fr_1fr_1fr_1fr]"><div><h3 className="font-semibold">{labels[ch]}</h3><span className="text-xs text-slate-500">{b.count} işlem</span></div><p className="text-sm">Kayıt: <b>{money(b.grossCents)}</b></p><label className="text-xs text-slate-600">{labels[ch]} sayımı (TL)<input inputMode="decimal" type="text" autoComplete="off" disabled={saving} value={text[ch]} onChange={e=>{setText(prev=>({...prev,[ch]:e.target.value}));setMessage('');}} placeholder="Örn. 1250,50" className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900" /></label><span className={'text-sm '+(actual===null?'text-slate-500':actual===b.grossCents?'text-emerald-800':'text-amber-900')}>{actual===null?'Karşılaştırılmadı':diffLabel(actual-b.grossCents)}</span><ChannelEntries key={box.generatedAt+ch} day={box.day} channel={ch} bucket={b}/></div>;})}</div>
    <div className="mt-4 border-t pt-4"><label className="text-sm font-semibold" htmlFor="closing-note">Sayım notu <span className="font-normal text-slate-500">(isteğe bağlı)</span></label><textarea id="closing-note" maxLength={400} value={note} disabled={saving} onChange={e=>setNote(e.target.value)} className="mt-2 block w-full rounded-xl border border-slate-300 p-3" rows={2} placeholder="Örn. Terminalin gün sonu raporuyla karşılaştırıldı." /></div>
    {inputError&&<p role="alert" className="mt-2 text-sm text-rose-800">{inputError}</p>}
    <button type="button" disabled={saving||busy||!!inputError||!hasCount} onClick={()=>void save()} className="mt-3 rounded-xl bg-slate-900 px-4 py-2.5 font-medium text-white disabled:opacity-40">{saving?'Kaydediliyor…':'Sayımı kaydet'}</button>
   </section>
   <section className={card}><h2 className="font-semibold">Kontrol notları</h2><ul className={'mt-2 list-disc space-y-1 pl-5 '+muted}>
    {box.buckets.filter(b=>b.count&&['unspecified','demo','unverified'].includes(b.channel)).map(b=><li key={b.channel}>{labels[b.channel]}: {b.count} kayıt, {money(b.grossCents)}. {b.channel==='unspecified'?'Brüt toplamda var; yöntem karşılaştırmasına dağıtılmadı.':'Brüt tahsilat toplamına dahil değil.'}</li>)}
    {box.otherCurrencyCount>0&&<li>TRY dışındaki {box.otherCurrencyCount} kayıt TL toplamına dahil edilmedi.</li>}
    <li>Bu gün başlatılıp hâlâ sonuçlanmamış {box.openAttempts} ödeme var. Sonuçlanmayan tutarlar tahsilat sayılmaz.</li>
    <li>Bu güne ait, sonradan iade durumuna geçen {box.refundedCollectionCount} kayıt var. Bu ekran komisyon, iade günü veya banka aktarımı mutabakatı değildir.</li>
   </ul></section>
   {!busy&&<AdjacentDayCollections key={box.day+':'+box.generatedAt} current={box} disabled={saving} onChooseDay={d=>{chooseDay(d);document.getElementById('closing-day')?.focus();}}/>}
   <ClosingHistory key={box.day + ':' + box.generatedAt} day={box.day} revision={box.revision} initial={box} />
   <ClosingWeek key={'week:'+box.generatedAt} day={box.day} hasDraft={hasDraft} onChooseDay={d=>{chooseDay(d);document.getElementById('closing-day')?.focus();}}/>
  </>}
 </main>;
}
