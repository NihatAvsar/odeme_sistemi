import {useCallback,useEffect,useRef,useState} from 'react';
import {getAdminSocket} from '../../lib/socket';
/** Socket events invalidate the snapshot; the actual data always comes from the scoped HTTP
 * endpoint. Reconnect, tab focus and a low-rate fallback recover missed invalidations. */
export function useLiveStaffData<T>(load:()=>Promise<T>, events:readonly string[]){
 const [data,setData]=useState<T|null>(null),[issue,setIssue]=useState(''),[updated,setUpdated]=useState<Date|null>(null),[busy,setBusy]=useState(true);
 const ref=useRef<()=>void>(()=>{});
 const refresh=useCallback(()=>ref.current(),[]);
 useEffect(()=>{
  let live=true,inflight=false,queued=false;
  const run=async()=>{
   if(!live)return;
   if(inflight){queued=true;return;}
   inflight=true;setBusy(true);
   try{const snapshot=await load();if(live){setData(snapshot);setIssue('');setUpdated(new Date());}}
   catch(e){if(live)setIssue(e instanceof Error?e.message:'Güncel bilgiler alınamadı.');}
   finally{inflight=false;if(live){if(queued){queued=false;void run();}else setBusy(false);}}
  };
  const notify=()=>{void run();};const whenVisible=()=>{if(document.visibilityState==='visible')notify();};
  ref.current=notify;notify();const socket=getAdminSocket();socket.on('connect',notify);
  events.forEach(event=>socket.on(event,notify));socket.connect();
  const timer=window.setInterval(whenVisible,45_000);document.addEventListener('visibilitychange',whenVisible);
  return ()=>{live=false;ref.current=()=>{};clearInterval(timer);document.removeEventListener('visibilitychange',whenVisible);
   events.forEach(event=>socket.off(event,notify));socket.off('connect',notify);socket.disconnect();};
 },[load,events]);
 return {data,issue,updated,busy,refresh};
}
