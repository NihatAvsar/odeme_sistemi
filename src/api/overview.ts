import {fetchJSON} from './client';
export type FloorTable={id:string;code:string;name:string|null;status:string;requests:number;waiterCalls:number;billRequests:number;notes:number};
export type FloorOverview={tables:FloorTable[];recentNotes:{id:string;tableCode:string;text:string}[]};
export const getOverview=()=>fetchJSON<FloorOverview>('/api/admin/overview');
