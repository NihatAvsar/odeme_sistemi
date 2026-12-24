// Collection ledger, not a bank statement, fiscal receipt or refund journal.
export const channels = ['cash', 'terminal', 'online', 'unspecified', 'unverified', 'demo'] as const;
export type ClosingChannel = typeof channels[number];
type DbAmount = { toString(): string } | string | number | null;
export type CollectionGroup = { provider: string; currency: string; isTest: boolean | null; _count: {_all: number}; _sum: {amount: DbAmount; tipAmount: DbAmount} };
export type ClosingBucket = { channel: ClosingChannel; count: number; principalCents: number; tipCents: number; grossCents: number };
export function dayRange(input: unknown, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Istanbul', year:'numeric', month:'2-digit', day:'2-digit'}).format(now);
  const day = input === undefined ? today : input;
  if(typeof day !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(day) || day<'2017-01-01' || day>today) throw new RangeError('Geçerli bir Türkiye rapor günü seçin.');
  const d=new Date(day+'T00:00:00Z');
  if(!Number.isFinite(+d) || d.toISOString().slice(0,10)!==day) throw new RangeError('Geçersiz takvim günü.');
  // Turkey has permanent UTC+03 for every day supported by this application (2017+).
  const start=new Date(day+'T00:00:00+03:00');
  return {day, timeZone:'Europe/Istanbul' as const, start, end:new Date(+start+86_400_000)};
}
function safe(n:number) {
  if(!Number.isSafeInteger(n)||n<0) throw new RangeError('Rapor tutarı güvenli aralığı aşıyor.');
  return n;
}
export function reportMinor(value:DbAmount) {
  const text=String(value??0);
  if(!/^\d+(\.\d{1,2})?$/.test(text)) throw new RangeError('Geçersiz parasal kayıt.');
  const [whole,frac='']=text.split('.');
  return safe(Number(BigInt(whole)*100n+BigInt(frac.padEnd(2,'0'))));
}
function channelOf(provider:string, isTest:boolean|null):ClosingChannel {
  if(isTest===true || ['mock','mock-stripe','mock-iyzico'].includes(provider)) return 'demo';
  if(provider==='register-cash') return 'cash';
  if(provider==='register-terminal') return 'terminal';
  if(provider==='iyzico') return isTest===false?'online':'unverified';
  // Historical cash-register rows do not tell us whether cash or terminal was used.
  return provider==='cash-register'?'unspecified':'unverified';
}
export function summarizeCollections(groups:CollectionGroup[]) {
  const buckets:ClosingBucket[]=channels.map(channel=>({channel,count:0,principalCents:0,tipCents:0,grossCents:0}));
  let otherCurrencyCount=0;
  for(const g of groups){
    const count=safe(g._count._all);
    if(g.currency!=='TRY'){otherCurrencyCount=safe(otherCurrencyCount+count);continue;}
    const b=buckets.find(b=>b.channel===channelOf(g.provider,g.isTest))!;
    b.count=safe(b.count+count); b.principalCents=safe(b.principalCents+reportMinor(g._sum.amount));
    b.tipCents=safe(b.tipCents+reportMinor(g._sum.tipAmount)); b.grossCents=safe(b.principalCents+b.tipCents);
  }
  const records=buckets.filter(b=>b.channel!=='unverified' && b.channel!=='demo');
  return {currency:'TRY' as const,buckets,otherCurrencyCount,
    recordedGrossCents:records.reduce((n,b)=>safe(n+b.grossCents),0),
    recordedPrincipalCents:records.reduce((n,b)=>safe(n+b.principalCents),0),
    recordedTipCents:records.reduce((n,b)=>safe(n+b.tipCents),0),
    recordedCount:records.reduce((n,b)=>safe(n+b.count),0)};
}
export type ClosingReport = ReturnType<typeof summarizeCollections> & {day:string;openAttempts:number;refundedCollectionCount:number};
export function revisionOf(r:ClosingReport) {
  return [r.day,r.otherCurrencyCount,r.openAttempts,r.refundedCollectionCount,...r.buckets.flatMap(b=>[b.count,b.principalCents,b.tipCents])].join(':');
}
export type ChannelCounts={cash:number|null;terminal:number|null;online:number|null};
export function compareCounts(counts:ChannelCounts,report:ClosingReport){
  return (['cash','terminal','online'] as const).map(channel=>{
    const recordedCents=report.buckets.find(b=>b.channel===channel)!.grossCents;
    const observedCents=counts[channel];
    return {channel,recordedCents,observedCents,differenceCents:observedCents===null?null:observedCents-recordedCents};
  });
}
