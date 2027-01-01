import { createClient } from 'npm:@supabase/supabase-js@2';

const SB_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const PUBLISHABLE = Deno.env.get('SUPABASE_ANON_KEY') || '';
const ADMIN_ORIGIN = 'https://admin.vertexhammami.it';
const CLIENT_PATH = '/VERTEX_CLIENTE_PROMEMORIA_3_PULSANTI_DEMO.html';
const cors = {
  'Access-Control-Allow-Origin': ADMIN_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
};
const respond=(data:unknown,code=200)=>new Response(JSON.stringify(data),{status:code,headers:cors});
const db = createClient(SB_URL,SERVICE,{auth:{persistSession:false}});
const encoder=new TextEncoder();
async function sha(text:string){const digest=await crypto.subtle.digest('SHA-256',encoder.encode(text));return Array.from(new Uint8Array(digest)).map(n=>n.toString(16).padStart(2,'0')).join('');}
const secureToken=()=>Array.from(crypto.getRandomValues(new Uint8Array(32))).map(n=>n.toString(16).padStart(2,'0')).join('');
function codeFromId(id:string){let h=2166136261;for(const c of String(id)){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return 'A'+String((h>>>0)%10000).padStart(4,'0');}
function romeDateTime(day:string,time:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!/^\d{2}:\d{2}$/.test(time))throw Error('Scegli una data e un orario validi.');
  const [year,month,date]=day.split('-').map(Number),[hour,minute]=time.split(':').map(Number);
  if(hour>23||minute>59)throw Error('Scegli un orario valido.');
  const target=Date.UTC(year,month-1,date,hour,minute),fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  let guess=target;
  for(let i=0;i<3;i++){
    const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));
    const represented=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute));
    guess+=target-represented;
  }
  const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).map(x=>[x.type,x.value]));
  if(Number(p.year)!==year||Number(p.month)!==month||Number(p.day)!==date||Number(p.hour)!==hour||Number(p.minute)!==minute)throw Error('Questo orario non esiste nel fuso orario del salone.');
  return new Date(guess);
}
function withinShopHours(day:string,start:string,end:string){
  const weekday=new Date(`${day}T12:00:00Z`).getUTCDay();
  const intervals:Record<number,Array<[string,string]>>={0:[['09:00','17:00']],1:[['09:00','20:00']],2:[['09:00','20:00']],3:[['09:00','20:00']],4:[['09:00','20:00']],5:[['09:00','12:00'],['14:30','20:00']],6:[['09:00','20:00']]};
  return (intervals[weekday]||[]).some(([from,to])=>start>=from&&end<=to);
}
async function adminBookings(jwt:string){
  if(!jwt.startsWith('Bearer ')||jwt.length<20) throw Error('Non autorizzato');
  // Reuse the EXACT existing admin-bookings authorization gate.
  const r=await fetch(SB_URL+'/functions/v1/admin-bookings',{
    method:'POST',headers:{Authorization:jwt,apikey:PUBLISHABLE,'Content-Type':'application/json'},
    body:JSON.stringify({action:'list'})
  });
  if(!r.ok)throw Error('Non autorizzato');
  const json=await r.json();
  const list=Array.isArray(json)?json:Array.isArray(json.bookings)?json.bookings:Array.isArray(json.data)?json.data:null;
  if(!list)throw Error('Verifica Admin non riuscita');
  return list;
}
Deno.serve(async req=>{
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(req.method!=='POST')return respond({error:'Metodo non consentito'},405);
  try{
    const body=await req.json();const action=String(body.action||'');
    if(action==='create_manage_link'){
      const rows=await adminBookings(req.headers.get('authorization')||'');
      const id=String(body.booking_id||'');
      const booking=rows.find((r:any)=>String(r.id)===id);
      if(!booking||String(booking.status)!=='confirmed'||!booking.starts_at||!booking.customer_name)return respond({error:'Prenotazione confermata non trovata'},404);
      const start=new Date(booking.starts_at).getTime();
      if(!Number.isFinite(start)||start<=Date.now())return respond({error:'Appuntamento non valido'},400);
      const token=Array.from(crypto.getRandomValues(new Uint8Array(16))).map(n=>n.toString(16).padStart(2,'0')).join('');
      const tokenHash=await sha(token);
      const {error}=await db.from('vertex_booking_manage_links').upsert({
        booking_id:id,token_hash:tokenHash,expires_at:new Date(start+30*60_000).toISOString(),
        last_action:null,action_at:null
      },{onConflict:'booking_id'});
      if(error)throw error;
      return respond({url:ADMIN_ORIGIN+'/gestisci.html?t='+token});
    }
    if(action==='create_link'||action==='list'){
      const rows=await adminBookings(req.headers.get('authorization')||'');
      if(action==='list'){
        const {data,error}=await db.from('vertex_arrival_replies').select('booking_id,reply,delay_minutes,replied_at').not('reply','is',null).order('replied_at',{ascending:false}).limit(300);
        if(error)throw error;
        return respond({responses:data||[]});
      }
      const id=String(body.booking_id||'');
      const booking=rows.find((r:any)=>String(r.id)===id);
      if(!booking||String(booking.status)!=='confirmed'||!booking.starts_at||!booking.customer_name)return respond({error:'Prenotazione confermata non trovata'},404);
      const start=new Date(booking.starts_at).getTime();
      const now=Date.now();
      // Only a near-term reminder may generate a customer link.
      if(!Number.isFinite(start)||start-now>11*60_000||start-now<=0)return respond({error:'Il promemoria è disponibile 10 minuti prima dell’appuntamento'},400);
      const token=secureToken();const tokenHash=await sha(token);
      const expires=new Date(start+30*60_000).toISOString();
      const {error}=await db.from('vertex_arrival_replies').upsert({
        booking_id:id,token_hash:tokenHash,booking_code:codeFromId(id),
        customer_name:String(booking.customer_name).slice(0,100),
        starts_at:booking.starts_at,expires_at:expires,reply:null,delay_minutes:null,replied_at:null
      },{onConflict:'booking_id'});
     
     if(error)throw error;
    

      return respond({url:ADMIN_ORIGIN+CLIENT_PATH+'?t='+token});
    }
    if(action==='manage_view'||action==='manage_action'){
      const token=String(body.token||'');
      if(!/^[0-9a-f]{32}$/.test(token))return respond({error:'Link non valido'},400);
      const tokenHash=await sha(token);
      const {data:link,error:linkError}=await db.from('vertex_booking_manage_links').select('booking_id,expires_at,last_action').eq('token_hash',tokenHash).maybeSingle();
      if(linkError)throw linkError;
      if(!link||new Date(link.expires_at).getTime()<Date.now())return respond({error:'Link scaduto o non valido'},410);
      const {data:booking,error:bookingError}=await db.from('bookings').select('id,customer_name,starts_at,ends_at,status,service_name,barber_id').eq('id',link.booking_id).maybeSingle();
      if(bookingError)throw bookingError;
      if(!booking)return respond({error:'Prenotazione non trovata'},404);
      if(action==='manage_view')return respond({name:booking.customer_name,starts_at:booking.starts_at,status:booking.status,service:booking.service_name,last_action:link.last_action,code:codeFromId(String(booking.id))});
      const choice=String(body.choice||'');
      if(!['modify','modify_requested','cancelled','confirm','late','arrived'].includes(choice))return respond({error:'Azione non valida'},400);
      if(['modify','modify_requested','cancelled'].includes(choice)&&new Date(booking.starts_at).getTime()<=Date.now())return respond({error:'Il tempo per modificare o disdire è terminato'},410);
      if(['confirm','late','arrived'].includes(choice)){
        const minutes=Number(body.minutes||0),start=new Date(booking.starts_at).getTime();
        if(choice==='late'&&![5,10,15].includes(minutes))return respond({error:'Scegli un ritardo di 5, 10 o 15 minuti.'},400);
        if(Date.now()>start+20*60_000)return respond({error:'Tempo di risposta terminato.'},410);
        const reply=choice==='confirm'?'on_way':choice==='late'?'late':'arrived';
        const {error:replyError}=await db.from('vertex_arrival_replies').upsert({booking_id:booking.id,token_hash:await sha(secureToken()),booking_code:codeFromId(String(booking.id)),customer_name:booking.customer_name,starts_at:booking.starts_at,expires_at:new Date(start+30*60_000).toISOString(),reply,delay_minutes:choice==='late'?minutes:null,replied_at:new Date().toISOString()},{onConflict:'booking_id'});
        if(replyError)throw replyError;
        if(choice==='arrived'){
          const {error:welcomeError}=await db.from('vertex_screen_welcome_events').insert({booking_id:String(booking.id),booking_code:codeFromId(String(booking.id))});
          if(welcomeError)console.error('Welcome TV:',welcomeError.message);
        }
        await db.from('vertex_booking_manage_links').update({last_action:choice==='late'?`late_${minutes}`:reply,action_at:new Date().toISOString()}).eq('token_hash',tokenHash);
        return respond({ok:true,reply,minutes:choice==='late'?minutes:null});
      }
      if(choice==='cancelled'){
        if(booking.status==='confirmed'){
          const {data:changed,error:cancelError}=await db.from('bookings').update({status:'cancelled'}).eq('id',booking.id).eq('status','confirmed').select('id').maybeSingle();
          if(cancelError)throw cancelError;
          if(!changed)return respond({error:'La prenotazione è già cambiata. Contatta il salone.'},409);
        }else if(booking.status!=='cancelled')return respond({error:'La prenotazione non è più attiva.'},409);
      }else if(choice==='modify'&&booking.status==='confirmed'){
        let start:Date;
        try{start=romeDateTime(String(body.day||''),String(body.time||''));}catch(e){return respond({error:e instanceof Error?e.message:'Data o orario non validi'},400);}
        if(start.getTime()<=Date.now())return respond({error:'Scegli un orario futuro.'},400);
        const oldStart=new Date(booking.starts_at).getTime(),oldEnd=new Date(booking.ends_at).getTime();
        if(!Number.isFinite(oldStart)||!Number.isFinite(oldEnd)||oldEnd<=oldStart)return respond({error:'Durata appuntamento non valida.'},409);
        const duration=oldEnd-oldStart,end=new Date(start.getTime()+duration),day=String(body.day),time=String(body.time),endTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(end);
        if(!withinShopHours(day,time,endTime))return respond({error:'Scegli un orario dentro gli orari di apertura del salone.'},400);
        const {data:collisions,error:collisionError}=await db.from('bookings').select('id').neq('id',booking.id).eq('barber_id',booking.barber_id).in('status',['pending','confirmed','blocked']).lt('starts_at',end.toISOString()).gt('ends_at',start.toISOString()).limit(1);
        if(collisionError)throw collisionError;
        if(collisions?.length)return respond({error:'Orario occupato. Scegli un altro orario.'},409);
        const {data:changed,error:modifyError}=await db.from('bookings').update({starts_at:start.toISOString(),ends_at:end.toISOString()}).eq('id',booking.id).eq('status','confirmed').select('id').maybeSingle();
        if(modifyError?.code==='23P01')return respond({error:'Orario occupato. Scegli un altro orario.'},409);
        if(modifyError)throw modifyError;
        if(!changed)return respond({error:'La prenotazione è già cambiata. Contatta il salone.'},409);
        await db.from('vertex_arrival_replies').update({starts_at:start.toISOString(),expires_at:new Date(start.getTime()+30*60_000).toISOString(),reply:null,delay_minutes:null,replied_at:null}).eq('booking_id',booking.id);
        const {error:actionError}=await db.from('vertex_booking_manage_links').update({expires_at:new Date(start.getTime()+30*60_000).toISOString(),last_action:'modified',action_at:new Date().toISOString()}).eq('token_hash',tokenHash);
        if(actionError)throw actionError;
        return respond({ok:true,starts_at:start.toISOString(),ends_at:end.toISOString()});
      }else if(booking.status!=='confirmed'){
        return respond({error:'La prenotazione non è più attiva.'},409);
      }
      const {error:actionError}=await db.from('vertex_booking_manage_links').update({last_action:choice,action_at:new Date().toISOString()}).eq('token_hash',tokenHash);
      if(actionError)throw actionError;
      return respond({ok:true});
    }
    if(action!=='view'&&action!=='reply')return respond({error:'Azione sconosciuta'},400);
    const token=String(body.token||'');if(!/^[0-9a-f]{64}$/.test(token))return respond({error:'Link non valido'},400);
    const {data,error}=await db.from('vertex_arrival_replies').select('booking_id,booking_code,customer_name,starts_at,expires_at,reply,delay_minutes').eq('token_hash',await sha(token)).maybeSingle();
    if(error)throw error;
    if(!data||new Date(data.expires_at).getTime()<Date.now())return respond({error:'Link scaduto o non valido'},410);
    if(action==='view')return respond({name:data.customer_name,code:data.booking_code,starts_at:data.starts_at,reply:data.reply,delay_minutes:data.delay_minutes});
    const reply=String(body.reply||'');const minutes=Number(body.delay_minutes||0);
    if(!['on_way','late','arrived'].includes(reply)|| (reply==='late'&&![5,10,15].includes(minutes)))return respond({error:'Risposta non valida'},400);
    if(Date.now()>new Date(data.starts_at).getTime()+20*60_000)return respond({error:'Tempo di risposta terminato'},410);
    const {error:updateError}=await db.from('vertex_arrival_replies').update({reply,delay_minutes:reply==='late'?minutes:null,replied_at:new Date().toISOString()}).eq('token_hash',await sha(token));
    if(updateError)throw updateError;
   
if(reply==='arrived'){
  const {error:welcomeError}=await db
    .from('vertex_screen_welcome_events')
    .insert({
      booking_id:data.booking_id,
      booking_code:data.booking_code
    });
  if(welcomeError)console.error('Welcome TV:',welcomeError.message);
}

    return respond({ok:true});
  }catch(error){console.error('vertex-arrival error:',error instanceof Error?error.message:String(error));return respond({error:'Operazione non riuscita'},500);}
});


