import { fetchJSON } from './client';
export type ClosingChannel='cash'|'terminal'|'online'|'unspecified'|'unverified'|'demo';
export type Countable='cash'|'terminal'|'online';
export type Counts=Record<Countable,number|null>;
export interface Bucket {channel:ClosingChannel;count:number;principalCents:number;tipCents:number;grossCents:number}
export interface CountLine {channel:Countable;recordedCents:number;observedCents:number|null;differenceCents:number|null}
export interface SavedCheck {id:string;createdAt:string;recordedByName:string;businessDay:string;observation:{counts:Counts;note:string;differences:CountLine[]};snapshot:{revision:string}}
export interface CheckPage { checks: SavedCheck[]; nextCheckCursor: string|null }
export interface ClosingData extends CheckPage {day:string;timeZone:string;generatedAt:string;revision:string;currency:'TRY';recordedPrincipalCents:number;recordedTipCents:number;recordedGrossCents:number;recordedCount:number;openAttempts:number;refundedCollectionCount:number;otherCurrencyCount:number;buckets:Bucket[]}
export const loadClosing=(date:string,signal?:AbortSignal)=>fetchJSON<ClosingData>('/api/admin/reports/closing?day='+encodeURIComponent(date),{signal});
export const loadOlderChecks=(day:string,before:string,signal:AbortSignal)=>fetchJSON<CheckPage>('/api/admin/reports/closing/checks?'+new URLSearchParams({day,before}),{signal});
export const saveCheck=(payload:{day:string;requestKey:string;displayedRevision:string;counts:Counts;note:string})=>fetchJSON<{id:string;replayed:boolean}>('/api/admin/reports/closing/checks',{method:'POST',body:JSON.stringify(payload)});
