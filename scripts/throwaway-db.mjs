import {connect} from '../server/scripts/db-connection.mjs';
/** Shared guard: only a freshly-provisioned, explicitly named loopback schema. Never reset or drop. */
export async function requireEmptyTestDb(value, pattern){
 let u;
 try{u=new URL(value??'invalid:');}catch{throw new Error('Geçerli yerel test veritabanı adresi gerekli.');}
 if(u.protocol!=='mysql:'||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||!pattern.test(u.pathname)||u.hash)
  throw new Error('Bu komut için ayrı, boş ve loopback üzerinde isimlendirilmiş bir test veritabanı gerekli.');
 const db=await connect(u.href);
 try{const rows=await db.query('SHOW TABLES');if(rows.length)throw new Error('Test veritabanı dolu. Mevcut tablolara dokunulmadı; yeni boş bir şema seçin.');}
 finally{await db.end();}
 return u.href;
}
