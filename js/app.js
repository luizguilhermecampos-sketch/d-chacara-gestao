(async()=>{
const APP_VERSION='2.8.1';
console.info(`[D Chácara] AgroGestão v${APP_VERSION}`);
const sb=window.dchacaraSupabase;
if(!sb){document.body.innerHTML='<p style="padding:30px;font-family:sans-serif">Falha ao carregar o Supabase.</p>';return}
const {data:{session},error:sessionError}=await sb.auth.getSession();
if(sessionError||!session){sessionStorage.clear();location.href='index.html';return}
sessionStorage.setItem('dchacara_logged_in','true')
const page=document.body.dataset.page||'dashboard';
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const KEY='dchacara_cloud_cache_v1';
const PROFILE_PHOTO_KEY='dchacara_profile_photo_cloud_v1';
const profilePhoto=()=>localStorage.getItem(PROFILE_PHOTO_KEY)||'';
const setProfilePhoto=v=>localStorage.setItem(PROFILE_PHOTO_KEY,v);
const blank={products:[],sales:[],entries:[],expenses:[],clients:[],debts:[],payments:[],categories:['Rações','Medicamentos','Utensílios','Ferramentas','Jardinagem'],stockAdjustments:[],expenseCategories:['Fornecedores','Folha','Impostos','Energia','Frete','Manutenção','Outros'],settings:{store:'D Chácara Empório',cnpj:'',phone:'',email:'',address:'',city:'Cristalina',state:'GO',open:'07:00',close:'18:00',alerts:true,alertStock:true,alertDebts:true,backup:true,currency:'BRL',defaultMinStock:5,defaultFiadoDays:30,defaultSeller:'Luiz Silva',payPix:true,payCard:true,payCash:true,payBoleto:true,payFiado:true,lastBackup:''}};
let data=(()=>{try{const x=JSON.parse(localStorage.getItem(KEY)||'{}');return {...structuredClone(blank),...x}}catch{return structuredClone(blank)}})();
const VERSION_KEY='dchacara_cloud_version_v2';
const PENDING_KEY='dchacara_pending_sync_v2';
let cloudReady=false, cloudTimer=null, cloudSaving=false, cloudPending=false, cloudStatus='loading';
let cloudVersion=localStorage.getItem(VERSION_KEY)||'';
let cloudConflict=false, conflictToastShown=false;
let localRevision=0, lastCloudCheck=null, refreshBusy=false, userInteracted=false;
const OWNER_KEY='dchacara_pending_owner_v3';
const tabOwner=Date.now()+'-'+Math.random();

const updateCloudBadge=()=>{
  const el=document.querySelector('#cloudStatus');if(!el)return;
  el.className='cloud-status '+cloudStatus;
  el.title=(lastCloudCheck?'Último contato: '+lastCloudCheck.toLocaleString('pt-BR')+'. ':'')+'Clique para sincronizar';
  el.innerHTML=cloudStatus==='stale'?'● Atualização disponível':cloudStatus==='loading'?'● Conectando':cloudStatus==='online'?'● Online':cloudStatus==='syncing'?'● Sincronizando':cloudStatus==='pending'?'● Pendente':cloudStatus==='conflict'?'● Conflito — atualize':'● Offline';
};
const setPending=()=>{localRevision++;localStorage.setItem(OWNER_KEY,tabOwner);localStorage.setItem(PENDING_KEY,'1'); if(!cloudConflict){cloudStatus='pending';updateCloudBadge();}};
const clearPending=version=>{
  localStorage.removeItem(PENDING_KEY);
  localStorage.removeItem(OWNER_KEY);
  if(version){cloudVersion=version;localStorage.setItem(VERSION_KEY,version);}
};
const canonicalJSON=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x);
const hasPending=()=>localStorage.getItem(PENDING_KEY)==='1';

function saveLocalCache(markPending=true){
  try{
    if(hasPending()&&localStorage.getItem(OWNER_KEY)&&localStorage.getItem(OWNER_KEY)!==tabOwner){
      cloudConflict=true;cloudStatus='conflict';updateCloudBadge();
      return false;
    }
    const cache=structuredClone(data);
    // URLs do Storage são leves e permanecem no cache. Base64 é removido para não estourar o localStorage.
    (cache.products||[]).forEach(p=>{if(typeof p.photo==='string'&&p.photo.startsWith('data:'))p.photo=''});
    localStorage.setItem(KEY,JSON.stringify(cache));
    if(markPending){if(cloudVersion)localStorage.setItem(VERSION_KEY,cloudVersion);setPending();}
    return true;
  }catch(err){
    console.warn('Cache local não pôde ser atualizado:',err);
    return false;
  }
}

async function writeCloudState(force=false){
  if(!force&&hasPending()&&localStorage.getItem(OWNER_KEY)&&localStorage.getItem(OWNER_KEY)!==tabOwner)return false;
  const revision=localRevision;
  const payload=structuredClone(data);
  const stamp=new Date().toISOString();
  let query=sb.from('app_state').update({payload,updated_at:stamp}).eq('id','main');
  if(!force&&!cloudVersion)throw new Error('Versão da nuvem desconhecida; sincronize antes de salvar.');
  if(!force&&cloudVersion)query=query.eq('updated_at',cloudVersion);
  const {data:row,error}=await query.select('updated_at').maybeSingle();
  if(error)throw error;
  if(!row){
    cloudConflict=true;
    cloudStatus='conflict';
    updateCloudBadge();
    if(!conflictToastShown){
      conflictToastShown=true;
      if(document.querySelector('#toast'))toast('Os dados foram alterados em outro computador. Suas mudanças locais foram preservadas, mas não sobrescreveram a nuvem. Atualize a página e confira os dados antes de tentar novamente.');
    }
    return false;
  }
  cloudConflict=false;
  conflictToastShown=false;
  cloudReady=true;
  cloudStatus='online';
  lastCloudCheck=new Date();
  if(revision===localRevision&&(!hasPending()||localStorage.getItem(OWNER_KEY)===tabOwner))clearPending(row.updated_at||stamp);
  else {cloudVersion=row.updated_at||stamp;localStorage.setItem(VERSION_KEY,cloudVersion);cloudPending=true;cloudStatus='pending';}
  updateCloudBadge();
  return true;
}

async function loadCloudState(){
  cloudStatus='loading';
  const localSnapshot=structuredClone(data);
  const pendingBeforeLoad=hasPending();
  const baseVersion=localStorage.getItem(VERSION_KEY)||'';
  try{
    const {data:row,error}=await sb.from('app_state').select('payload,updated_at').eq('id','main').maybeSingle();
    if(error)throw error;
    lastCloudCheck=new Date();

    if(!row){
      data=pendingBeforeLoad?localSnapshot:structuredClone(blank);
      const stamp=new Date().toISOString();
      const {data:created,error:insertError}=await sb.from('app_state').insert({id:'main',payload:data,updated_at:stamp}).select('updated_at').single();
      if(insertError)throw insertError;
      cloudVersion=created?.updated_at||stamp;
      clearPending(cloudVersion);
      saveLocalCache(false);
      cloudReady=true;cloudStatus='online';
      return;
    }

    const remoteVersion=row.updated_at||'';
    if(pendingBeforeLoad){
      if(canonicalJSON(row.payload)===canonicalJSON(localSnapshot)){
        cloudVersion=remoteVersion;clearPending(remoteVersion);cloudReady=true;cloudConflict=false;cloudStatus='online';return;
      }
      // Se a nuvem ainda está exatamente na versão que originou o cache local,
      // podemos concluir com segurança a sincronização que ficou pendente.
      if(baseVersion&&remoteVersion===baseVersion){
        data=localSnapshot;
        cloudVersion=remoteVersion;
        cloudReady=true;
        cloudStatus='syncing';
        updateCloudBadge();
        localStorage.setItem(OWNER_KEY,tabOwner);
        const recovered=await writeCloudState(false);
        if(recovered)saveLocalCache(false);
        return;
      }

      // Outro computador mudou a nuvem enquanto havia alterações locais.
      // Não sobrescreve nenhum dos lados: mantém o cache local e sinaliza conflito.
      data=localSnapshot;
      cloudVersion=baseVersion||remoteVersion;
      cloudReady=true;
      cloudConflict=true;
      cloudStatus='conflict';
      return;
    }

    if(row.payload&&typeof row.payload==='object')data={...structuredClone(blank),...row.payload};
    else data=structuredClone(blank);
    cloudConflict=false;conflictToastShown=false;
    cloudVersion=remoteVersion;
    clearPending(remoteVersion);
    saveLocalCache(false);
    cloudReady=true;cloudStatus='online';
  }catch(err){
    console.error('Supabase load:',err);
    // Em falha de rede, mantém o cache local em vez de apagá-lo.
    data=localSnapshot;
    cloudReady=false;
    cloudStatus=hasPending()?'pending':'offline';
  }
}

async function pushCloudState(force=false){
  if((!cloudReady&&!force)||cloudConflict&&!force)return false;
  if(cloudSaving){cloudPending=true;return false;}
  cloudSaving=true;cloudStatus='syncing';updateCloudBadge();
  try{
    return await writeCloudState(force);
  }catch(err){
    console.error('Supabase save:',err);
    cloudStatus='offline';
    updateCloudBadge();
    return false;
  }finally{
    cloudSaving=false;
    updateCloudBadge();
    if(cloudPending&&!cloudConflict){cloudPending=false;pushCloudState();}
  }
}
function queueCloudSave(){clearTimeout(cloudTimer);cloudTimer=setTimeout(()=>{cloudTimer=null;pushCloudState(false);},180);}
const save=()=>{if(saveLocalCache(true))queueCloudSave();else if(document.querySelector('#toast'))toast('Não foi possível guardar a alteração no cache. Confira a sincronização antes de sair.');};

// Consulta a nuvem antes de confirmar uma venda, sem apagar lançamentos pendentes.
async function prepareSaleCloud(){
  if(refreshBusy||cloudSaving||cloudTimer||hasPending()){
    toast('Sincronização em andamento ou pendente. Confira o indicador antes de concluir a venda.');
    return false;
  }
  refreshBusy=true;
  const revision=localRevision;
  try{
    const {data:row,error}=await sb.from('app_state').select('payload,updated_at').eq('id','main').maybeSingle();
    if(error)throw error;
    if(!row?.updated_at||!Array.isArray(row.payload?.products)||!Array.isArray(row.payload?.sales))throw Error('Estado remoto inválido.');
    if(hasPending()||cloudSaving||cloudTimer||localRevision!==revision){
      toast('Há alterações pendentes. Sincronize antes de concluir a venda.');
      return false;
    }
    if(row.updated_at!==cloudVersion||!cloudReady||cloudConflict){
      data={...structuredClone(blank),...row.payload};
      normalizeInventoryData();
      cloudVersion=row.updated_at;
      localStorage.setItem(VERSION_KEY,cloudVersion);
      cloudConflict=false;conflictToastShown=false;
      if(!saveLocalCache(false))throw Error('Falha ao atualizar cópia local.');
    }
    cloudReady=true;cloudStatus='online';lastCloudCheck=new Date();updateCloudBadge();
    return true;
  }catch(err){
    console.warn('Verificação antes da venda:',err);
    cloudStatus='offline';updateCloudBadge();
    toast('Não foi possível confirmar os dados no Supabase. O carrinho foi preservado.');
    return false;
  }finally{refreshBusy=false;}
}

async function persistNow(force=false){
  clearTimeout(cloudTimer);
  cloudTimer=null;
  while(cloudSaving)await new Promise(resolve=>setTimeout(resolve,40));
  if(cloudConflict&&!force)return false;
  cloudSaving=true;
  if(!saveLocalCache(true)){cloudSaving=false;return false;}
  cloudStatus='syncing';
  updateCloudBadge();
  try{
    return await writeCloudState(force);
  }catch(err){
    console.error('Supabase save imediato:',err);
    cloudStatus='offline';
    updateCloudBadge();
    return false;
  }finally{
    cloudSaving=false;
  }
}

await loadCloudState();
if(!Array.isArray(data.expenseCategories)||!data.expenseCategories.length){data.expenseCategories=[...blank.expenseCategories]}
data.expenseCategories=[...new Set([...(data.expenseCategories||[]), ...(data.expenses||[]).map(e=>e.category).filter(Boolean)])];
const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const today=()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`};
const now=()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`};
const validMovementDate=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')&&v<=today();
const movementTimestamp=(v,previous)=>v+' '+(String(previous||now()).slice(11,16)||'00:00');
const dueFromDate=(v,days)=>{const d=new Date(v+'T12:00:00');d.setDate(d.getDate()+days);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
const uid=p=>`${p}-${Date.now()}-${Math.floor(Math.random()*999)}`;
const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));

// ===== v2.2 | nomes agrupados, datas BR e comparação de períodos =====
// "ALIPAN", "Alipan" e " alipan " passam a ser o mesmo fornecedor.
const nameKey=v=>String(v??'').normalize('NFD').replace(/[̀-ͯ]/g,'').trim().replace(/\s+/g,' ').toLowerCase();
const cleanName=v=>String(v??'').trim().replace(/\s+/g,' ');
// Agrupa linhas por nome e mostra a grafia mais usada.
function groupByName(rows,getName,getValue,emptyLabel='Sem fornecedor'){
  const m=new Map();
  rows.forEach(r=>{const raw=cleanName(getName(r))||emptyLabel;const k=nameKey(raw);if(!m.has(k))m.set(k,{value:0,names:{}});const g=m.get(k);g.value+=Number(getValue(r)||0);g.names[raw]=(g.names[raw]||0)+1;});
  return [...m.values()].map(g=>({label:Object.entries(g.names).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'pt-BR'))[0][0],value:g.value}));
}
// Lista sem repetidos (ignorando maiúsculas/acentos), com a grafia mais usada.
function uniqueNames(list){return groupByName(list.filter(x=>cleanName(x)),x=>x,()=>1).map(x=>x.label).sort((a,b)=>a.localeCompare(b,'pt-BR'))}
const sameName=(a,b)=>nameKey(a)===nameKey(b);
// Ao salvar: se já existe esse fornecedor com outra grafia, usa a grafia existente.
function canonicalSupplier(raw){
  const v=cleanName(raw);if(!v)return v;
  const all=[...(data.products||[]).map(p=>p.supplier),...(data.entries||[]).map(e=>e.supplier),...(data.expenses||[]).map(e=>e.supplier)];
  const same=all.map(cleanName).filter(x=>x&&sameName(x,v));
  if(!same.length)return v;
  const c={};same.forEach(x=>c[x]=(c[x]||0)+1);
  return Object.entries(c).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'pt-BR'))[0][0];
}
// 2026-10-15 -> 15/10/2026 | 2026-10-15 08:30 -> 15/10/2026 08:30 (só exibição)
const dateBR=v=>{const s=String(v||'');const m=s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);if(!m)return s||'-';return `${m[3]}/${m[2]}/${m[1]}${m[4]?` ${m[4]}:${m[5]}`:''}`};
// Seta de comparação: ▲ 12,3% vs período anterior. inverse=true quando subir é ruim (despesas).
function deltaTag(cur,prev,label='vs anterior',inverse=false){
  cur=Number(cur||0);prev=Number(prev||0);
  if(!cur&&!prev)return `<em class="kpi-delta flat" title="Sem movimento nos dois períodos">— ${label}</em>`;
  const tone=up=>inverse==='neutral'?'neutral':((inverse?!up:up)?'good':'bad');
  if(!prev)return `<em class="kpi-delta ${tone(true)}" title="Não houve movimento no período anterior">▲ novo ${label}</em>`;
  const pct=(cur-prev)/Math.abs(prev)*100;
  if(Math.abs(pct)<0.05)return `<em class="kpi-delta flat" title="Anterior: ${money(prev)}">= igual ${label}</em>`;
  const up=pct>0;
  return `<em class="kpi-delta ${tone(up)}" title="Anterior: ${money(prev)}">${up?'▲':'▼'} ${Math.abs(pct).toLocaleString('pt-BR',{maximumFractionDigits:1})}% ${label}</em>`;
}
const isoDay=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
// Período anterior com o mesmo número de dias, logo antes do início.
function previousRange(start,end){
  const a=new Date(start+'T00:00:00'),b=new Date(end+'T00:00:00');
  if(isNaN(a)||isNaN(b))return {start:'',end:''};
  const days=Math.round((b-a)/86400000)+1;
  const pe=new Date(a);pe.setDate(pe.getDate()-1);
  const ps=new Date(pe);ps.setDate(ps.getDate()-(days-1));
  return {start:isoDay(ps),end:isoDay(pe),days};
}
// Paleta única dos gráficos (mesma ordem das roscas).
const CHART_COLORS=['#23854F','#F0B429','#2B7BB9','#C2412D','#7A4FB5','#1F8F8A','#8BBF4A','#A86B3C'];
function triggerDownload(blob,filename){
  try{
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');
    a.href=url;a.download=filename||'arquivo';a.style.display='none';
    document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    return true;
  }catch(err){console.error('Falha ao baixar arquivo:',err);toast('Não foi possível gerar o arquivo para download.');return false}
}
const PRODUCT_IMAGE_BUCKET='product-images';
async function storeProductPhoto(photo,productId){
  if(!photo||typeof photo!=='string'||!photo.startsWith('data:image/'))return photo||'';
  try{
    const blob=await (await fetch(photo)).blob();
    const ext=(blob.type||'image/jpeg').includes('png')?'png':'jpg';
    const path=`${productId}/${Date.now()}.${ext}`;
    const {error}=await sb.storage.from(PRODUCT_IMAGE_BUCKET).upload(path,blob,{cacheControl:'3600',upsert:false,contentType:blob.type||'image/jpeg'});
    if(error)throw error;
    const {data:urlData}=sb.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path);
    return urlData?.publicUrl||photo;
  }catch(err){
    console.warn('Storage de fotos indisponível; usando imagem incorporada no cadastro.',err);
    return photo;
  }
}
function csvCell(value){
  const raw=String(value??'').replace(/\r?\n/g,' ').trim();
  return `"${raw.replace(/"/g,'""')}"`;
}
function downloadCSV(filename,headers,rows){
  try{
    const safeRows=Array.isArray(rows)?rows:[];
    if(!safeRows.length){toast('Não há dados no filtro atual para exportar.');return false}
    const lines=[headers,...safeRows].map(row=>(Array.isArray(row)?row:[row]).map(csvCell).join(';'));
    const blob=new Blob(['\ufeff'+lines.join('\r\n')],{type:'text/csv;charset=utf-8;'});
    const ok=triggerDownload(blob,filename||'relatorio.csv');
    if(ok)toast('Arquivo exportado com sucesso.');
    return ok;
  }catch(err){console.error('Erro ao exportar CSV:',err);toast('Erro ao exportar os dados.');return false}
}
const icons={home:'<path d="M3 11.5 12 4l9 7.5"/><path d="M5 10.5V20h14v-9.5"/>',cart:'<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M3 4h2l2.5 11h10.7l2.2-8H6.2"/>',box:'<path d="m12 2 8 4.5v11L12 22 4 17.5v-11L12 2Z"/><path d="M12 22V11"/><path d="m20 6.5-8 4.5-8-4.5"/>',tray:'<path d="M4 4h16v5H4z"/><path d="M3 9h18l-2 11H5L3 9Z"/>',wallet:'<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M16 12h5"/>',users:'<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="3"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/>',chart:'<path d="M4 20V10M10 20V4M16 20v-7M22 20V9"/>',report:'<path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z"/><path d="M14 2v5h5M9 13h6M9 17h6"/>',settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 0 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8A1.6 1.6 0 0 0 3.2 14H3a2 2 0 1 1 0-4h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 0 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3A1.6 1.6 0 0 0 10 3.2V3a2 2 0 1 1 4 0v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 0 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8A1.6 1.6 0 0 0 20.8 10H21a2 2 0 1 1 0 4h-.2a1.6 1.6 0 0 0-1.4 1Z"/>',bell:'<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10 21a2 2 0 0 0 4 0"/>',plus:'<path d="M12 5v14M5 12h14"/>',download:'<path d="M12 3v12m-5-5 5 5 5-5M5 21h14"/>',credit:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>',camera:'<path d="M4 7h4l2-2h4l2 2h4v12H4z"/><circle cx="12" cy="13" r="3"/>',check:'<path d="m5 12 4 4L19 6"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>',trash:'<path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14M10 10v6m4-6v6"/>',x:'<path d="M6 6l12 12M18 6 6 18"/>',bolt:'<path d="M13 2 4 14h6l-1 8 9-12h-6z"/>',truck:'<path d="M3 7h11v8H3z"/><path d="M14 10h4l3 3v2h-7z"/><circle cx="7.5" cy="18.5" r="1.5"/><circle cx="17.5" cy="18.5" r="1.5"/>',wrench:'<path d="M14.7 6.3a4 4 0 0 0 4.8 5L11 19.8l-4.8-4.8 8.5-8.7Z"/><path d="m6.5 10.5-3-3 2-2 3 3"/>',receipt:'<path d="M7 3h10v18l-2-1-2 1-2-1-2 1-2-1-2 1V3z"/><path d="M9 8h6M9 12h6M9 16h4"/>',filter:'<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',paperclip:'<path d="M9 13.5 15.5 7a3 3 0 1 1 4.2 4.2L11 20a5 5 0 0 1-7.1-7.1L13 3.8a2 2 0 1 1 2.8 2.8L7 15.5a1 1 0 1 1-1.4-1.4l7.8-7.8"/>',layers:'<path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/>',bank:'<path d="M3 10h18"/><path d="M5 10v8M9 10v8M15 10v8M19 10v8"/><path d="m2 10 10-6 10 6"/><path d="M3 18h18"/>',ellipsis:'<circle cx="12" cy="6" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="18" r="1.5"/>'};
const ic=n=>`<svg class="icon" viewBox="0 0 24 24">${icons[n]||icons.box}</svg>`;
const nav=[['dashboard','home','Início'],['vendas','cart','Vendas'],['estoque','box','Estoque'],['entradas','tray','Entradas'],['despesas','wallet','Despesas'],['fiados','credit','Fiados'],['clientes','users','Clientes'],['indicadores','chart','Indicadores e Relatórios'],['configuracoes','settings','Configurações']];
const meta={dashboard:['Início','Acompanhe vendas, estoque, despesas e recebimentos em um só lugar.','TRADIÇÃO<br>PRODUTIVIDADE<br>RESULTADOS'],vendas:['Vendas','Agilize o atendimento com um PDV completo e integrado ao estoque.','DA TERRA<br>PARA GRANDES<br>RESULTADOS'],estoque:['Estoque','Controle seus produtos, evite perdas e mantenha a loja sempre abastecida.','PRODUTOS<br>PARA UM CAMPO<br>MAIS FORTE'],entradas:['Entradas','Registre compras e recebimento de mercadorias dos seus fornecedores.','QUALIDADE<br>NO CAMPO<br>COMEÇA COM<br>BONS INSUMOS'],despesas:['Despesas','Controle seus gastos e acompanhe a saúde financeira do negócio.','PLANEJAMENTO<br>DISCIPLINA<br>RESULTADOS'],fiados:['Fiados','Gerencie contas a receber, vencimentos e pagamentos dos clientes.','CONFIANÇA<br>QUE FAZ O CAMPO<br>CRESCER'],clientes:['Clientes','Cadastre e acompanhe seus clientes de forma simples e organizada.','RELACIONAMENTO<br>QUE GERA<br>RESULTADOS'],indicadores:['Indicadores e Relatórios','Acompanhe vendas, estoque, despesas, fiados e resultados em um único painel.','DADOS<br>VISÃO<br>DECISÃO'],relatorios:['Indicadores e Relatórios','Acompanhe vendas, estoque, despesas, fiados e resultados em um único painel.','DADOS<br>VISÃO<br>DECISÃO'],configuracoes:['Configurações','Personalize o sistema e ajuste o funcionamento da sua operação.','MAIS CONTROLE<br>MAIS SEGURANÇA<br>MAIS PERFORMANCE']};
const clientName=id=>data.clients.find(c=>c.id===id)?.name||'Cliente';
function notifications(){const n=[];const s=data.settings||{};if(s.alerts===false)return n;if(s.alertStock!==false)data.products.filter(p=>+p.stock<=+p.min).forEach(p=>n.push(`Estoque baixo: ${p.name}`));if(s.alertDebts!==false)data.debts.filter(d=>d.status!=='Pago'&&d.due&&new Date(d.due+'T23:59:59')<new Date()).forEach(d=>n.push(`Fiado vencido: ${clientName(d.clientId)} • ${money(d.balance)}`));return n}
function shell(){const m=meta[page];const photo=profilePhoto();document.body.innerHTML=`<div class="app"><aside class="sidebar"><div class="side-brand"><div class="side-logo">D</div><div><strong>D Chácara</strong><small>EMPÓRIO</small></div></div><div class="side-sub">AgroGestão D Chácara</div><nav class="nav">${nav.map(([k,i,l])=>`<a href="${k}.html" class="${page===k?'active':''}"><i>${ic(i)}</i><span>${l}</span></a>`).join('')}</nav></aside><main class="main"><header class="topbar topbar-clean"><button type="button" id="cloudStatus" class="cloud-status loading" aria-label="Sincronizar com Supabase">● Conectando</button><button class="bell" id="bell" aria-label="Notificações">${ic('bell')}<span class="count">${notifications().length}</span></button><div class="notification-menu" id="notif"><div class="notif-head"><h4>Notificações</h4><button class="icon-btn" data-close-notif>${ic('x')}</button></div>${notifications().length?notifications().map(x=>`<div class="notif">${esc(x)}</div>`).join(''):'<div class="notif empty">Nenhuma notificação no momento.</div>'}</div><div class="top-user photo-user"><label class="avatar avatar-photo" title="Clique para alterar sua foto"><input type="file" id="profilePhotoInput" accept="image/*" hidden>${photo?`<img src="${photo}" alt="Foto do usuário">`:'<span>LS</span>'}<em class="avatar-edit">+</em></label><div><strong>${esc(sessionStorage.getItem('dchacara_user_name')||'Luiz Silva')}</strong><small>${esc(sessionStorage.getItem('dchacara_user_role')||'Administrador')}</small></div><button class="logout" id="logout">Sair</button></div></header><div class="content ${page==='dashboard'?'dashboard-content':''}"><section class="hero ${page==='dashboard'?'hero-home':(page==='vendas'?'hero-sales':(page==='despesas'?'hero-expenses':''))}"><div class="hero-copy">${page==='dashboard'?`<div class="hero-home-copy"><h1>Bom dia, Luiz! <span class="sun-icon" aria-hidden="true"><i></i></span></h1><p class="hero-quote">“Trabalho no campo hoje, resultados maiores amanhã.”</p><div class="hero-underline"></div></div>`:`<div><h1>${m[0]}</h1><p>${m[1]}</p>${page==='vendas'?'<div class="hero-underline"></div>':''}</div>`}</div><div class="hero-side ${page==='dashboard'?'hero-home-side':(page==='vendas'?'hero-vendas-side':'')}">${page==='dashboard'?`<div class="hero-tag">TRADIÇÃO<br>PRODUTIVIDADE<br>RESULTADOS</div>`:page==='vendas'?`<div class="hero-tag">${m[2]}</div>`:`<div class="hero-tag">${m[2]}</div>`}</div></section><section class="page" id="page"></section></div></main></div><div class="toast" id="toast"></div><div class="modal" id="modal"><div class="modal-card"><button class="modal-close" id="modalClose" aria-label="Fechar">${ic('x')}</button><div id="modalCard"></div></div></div>`;
$('#logout').onclick=async()=>{await sb.auth.signOut();sessionStorage.clear();location.href='index.html'};
updateCloudBadge();
$('#bell').onclick=()=>$('#notif').classList.toggle('show');
$('[data-close-notif]').onclick=()=>$('#notif').classList.remove('show');
$('#modalClose').onclick=closeModal;
$('#modal').onclick=e=>{if(e.target.id==='modal')closeModal()};

$('#page').addEventListener('click',e=>{
  const btn=e.target.closest('[data-edit-product],[data-edit-entry],[data-edit-expense],[data-edit-client],[data-edit-debt],[data-edit-sale]');
  if(!btn)return;
  e.preventDefault();
  e.stopPropagation();

  if(btn.hasAttribute('data-edit-product')){
    const item=data.products.find(x=>String(x.id)===String(btn.dataset.editProduct));
    if(!item)return toast('Produto não encontrado.');
    return productForm(item);
  }
  if(btn.hasAttribute('data-edit-entry')){
    const item=data.entries.find(x=>String(x.id)===String(btn.dataset.editEntry));
    if(!item)return toast('Entrada não encontrada.');
    return entryForm(item);
  }
  if(btn.hasAttribute('data-edit-expense')){
    const item=data.expenses.find(x=>String(x.id)===String(btn.dataset.editExpense));
    if(!item)return toast('Despesa não encontrada.');
    return expenseForm(item);
  }
  if(btn.hasAttribute('data-edit-client')){
    const item=data.clients.find(x=>String(x.id)===String(btn.dataset.editClient));
    if(!item)return toast('Cliente não encontrado.');
    return clientForm(item);
  }
  if(btn.hasAttribute('data-edit-debt')){
    const item=data.debts.find(x=>String(x.id)===String(btn.dataset.editDebt));
    if(!item)return toast('Fiado não encontrado.');
    return debtForm(item);
  }
  if(btn.hasAttribute('data-edit-sale')){
    return editSaleModal(btn.dataset.editSale);
  }
},true);

const photoInput=$('#profilePhotoInput');
$('.avatar-photo').onclick=(e)=>{if(e.target.tagName!=='INPUT')photoInput.click()};
photoInput.onchange=(e)=>{const file=e.target.files?.[0];if(!file)return;const r=new FileReader();r.onload=()=>{setProfilePhoto(r.result);location.reload()};r.readAsDataURL(file)};
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal()},{once:false});}
function closeModal(){$('#modal')?.classList.remove('show');}
const toast=t=>{const el=$('#toast');el.textContent=t;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2200)};
const modal=h=>{$('#modalCard').innerHTML=h;$('#modal').classList.add('show')};
const badge=s=>`<span class="badge ${/venc|atras|baixo|pend/i.test(s)?'danger':/parcial|a vencer/i.test(s)?'warn':''}">${esc(s)}</span>`;
const actions=(type,id,view=false)=>`<div class="actions">${view?`<button class="icon-btn" data-view-${type}="${id}" title="Ver">${ic('report')}</button>`:''}<button class="icon-btn" data-edit-${type}="${id}" title="Editar">${ic('edit')}</button><button class="icon-btn danger" data-del-${type}="${id}" title="Excluir">${ic('trash')}</button></div>`;
const table=(heads,rows)=>rows.length?`<div class="table-wrap"><table class="table"><thead><tr>${heads.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`:`<div class="empty">Nenhum registro ainda.</div>`;
const kpi=(i,l,v,t='',c='')=>`<article class="card hover kpi ${c}"><div class="kpi-icon">${ic(i)}</div><div><small>${l}</small><strong>${v}</strong>${t?`<div class="trend ${c==='danger'?'bad':''}">${t}</div>`:''}</div></article>`;
function chart(values,labels=[],legend='Faturamento'){if(!values.length)return '<div class="empty">Sem dados suficientes para o gráfico.</div>';const max=Math.max(...values,1);const avg=values.reduce((a,b)=>a+Number(b||0),0)/values.length;const bestI=values.indexOf(Math.max(...values));const lbl=i=>labels[i]?dateBR(labels[i]):String(i+1);const kfmt=v=>v>=1000?`${(v/1000).toLocaleString('pt-BR',{maximumFractionDigits:1})} mil`:`${Math.round(v).toLocaleString('pt-BR')}`;return `<div class="chart"><div class="chart-legend an-day-summary"><span><i class="k-avg"></i>Média diária <b>${money(avg)}</b></span><span><i class="k-best"></i>Melhor dia <b>${esc(lbl(bestI))} · ${money(values[bestI])}</b></span><span><i class="k-low"></i>Abaixo da média <b>${values.filter(v=>v<avg).length} de ${values.length} dias</b></span></div><div class="bar-chart"><div class="ylabels"><span>${kfmt(max)}</span><span>${kfmt(max*.75)}</span><span>${kfmt(max*.5)}</span><span>${kfmt(max*.25)}</span><span>0</span></div>${values.map((v,i)=>`<div class="bar-item ${i===bestI?'best':(v<avg?'low':'')}" style="--h:${Math.max(8,v/max*100)}%" data-tip="${esc(lbl(i))}: ${money(v)}"><span></span></div>`).join('')}</div></div>`}
const donut=()=>{
  const colors=['#23854F','#F0B429','#2B7BB9','#C2412D','#7A4FB5','#1F8F8A','#BFC8C1'];
  const map={};
  data.sales.forEach(s=>(s.lines||[]).forEach(l=>{const p=data.products.find(x=>x.id===l.productId);const cat=p?.category||'Sem categoria';map[cat]=(map[cat]||0)+((Number(l.price||0)*Number(l.qty||0))-Number(l.discount||0))}));
  const items=Object.entries(map).sort((a,b)=>b[1]-a[1]);
  const total=items.reduce((s,x)=>s+x[1],0);
  if(!items.length||!total)return '<div class=\"dashboard-empty-chart compact\"><div class=\"empty-chart-icon\">'+ic('chart')+'</div><strong>Sem vendas por categoria</strong><span>As categorias aparecerão após registrar vendas.</span></div>';
  let acc=0;const grad=items.map((x,i)=>{const st=acc;acc+=x[1]/total*100;return `${colors[i%colors.length]} ${st}% ${acc}%`}).join(',');
  return `<div class="donut-wrap"><div class="donut" style="background:conic-gradient(${grad})" data-label="${money(total)} faturamento"></div><div class="legend">${items.map((x,i)=>`<div class="legend-row"><span><i class="dot" style="background:${colors[i%colors.length]}"></i>${esc(x[0])}</span><b>${((x[1]/total)*100).toFixed(1).replace('.',',')}%</b></div>`).join('')}</div></div>`
};
const dailySales=()=>{const m={};data.sales.forEach(s=>{const d=(s.date||'').slice(0,10);m[d]=(m[d]||0)+Number(s.total||0)});return Object.entries(m).sort().slice(-30)};
const INVENTORY_DEFAULT_CATEGORIES=['Rações','Medicamentos','Utensílios','Ferramentas','Jardinagem'];
const inventoryNumber=v=>{let s=String(v??'').trim();if(!s)return 0;if(s.includes(',')&&s.includes('.'))s=s.replace(/\./g,'').replace(',','.');else if(s.includes(','))s=s.replace(',','.');return Number(s)||0};
const inventorySlug=s=>String(s||'sem-categoria').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/(^-|-$)/g,'')||'sem-categoria';
function inventoryTone(name){const s=inventorySlug(name);if(s.includes('raco'))return'green';if(s.includes('medic'))return'blue';if(s.includes('utens'))return'gray';if(s.includes('ferr'))return'purple';if(s.includes('jardin'))return'olive';if(s.includes('pet'))return'orange';return'teal'}
function normalizeInventoryData(){
  data.products=(data.products||[]).map((p,i)=>({
    ...p,
    id:p.id||uid('PRD'),
    code:p.code||p.id||`PRD-${String(i+1).padStart(4,'0')}`,
    brand:p.brand||'',
    category:(p.category||'Sem categoria').trim(),
    supplier:p.supplier||'',
    unit:String(p.unit||'un'),
    stock:Number(p.stock||0),
    min:Number(p.min||0),
    cost:Number(p.cost||0),
    price:Number(p.price||0),
    photo:p.photo||'',
    description:p.description||'',
    fractional:!!p.fractional,
    packageSize:Math.max(0,Number(p.packageSize||0)),
    fractionUnit:String(p.fractionUnit||'kg'),
    fractionStock:Math.max(0,Number(p.fractionStock||0)),
    fractionPrice:Math.max(0,Number(p.fractionPrice||0))
  }));
  const fromProducts=data.products.map(p=>p.category).filter(Boolean);
  const base=Array.isArray(data.categories)&&data.categories.length?data.categories:INVENTORY_DEFAULT_CATEGORIES;
  data.categories=[...new Set([...INVENTORY_DEFAULT_CATEGORIES,...base,...fromProducts])].map(x=>String(x).trim()).filter(Boolean);
  data.stockAdjustments=Array.isArray(data.stockAdjustments)?data.stockAdjustments:[];
}
normalizeInventoryData();
const inventoryCategories=()=>[...new Set((data.categories||[]).map(x=>String(x).trim()).filter(Boolean))];
const inventorySuppliers=()=>uniqueNames((data.products||[]).map(p=>p.supplier));

const PRODUCT_UNITS=['un','saco','rolo','caixa','pacote','kg','g','L','mL','m'];
const FRACTION_UNITS=['kg','g','L','mL','m','un'];
const productUnit=p=>String(p?.unit||'un');
const isFractionalUnit=u=>['kg','g','L','mL','m'].includes(String(u||''));
const unitStep=p=>isFractionalUnit(productUnit(p))?'0.001':'1';
const qtyLabel=(qty,unit='un')=>{
  const n=Number(qty||0);
  const formatted=n.toLocaleString('pt-BR',{minimumFractionDigits:0,maximumFractionDigits:3});
  return `${formatted} ${unit}`;
};

const productHasFraction=p=>!!p?.fractional&&Number(p?.packageSize||0)>0&&!!p?.fractionUnit;
const productSaleUnits=p=>productHasFraction(p)?[
  {mode:'package',unit:productUnit(p),price:Number(p.price||0),available:Number(p.stock||0)},
  {mode:'fraction',unit:String(p.fractionUnit||'kg'),price:Number(p.fractionPrice||0),available:Number(p.fractionStock||0)}
]:[{mode:'package',unit:productUnit(p),price:Number(p.price||0),available:Number(p.stock||0)}];
const productStockSummary=p=>productHasFraction(p)?`${qtyLabel(p.stock,productUnit(p))} fechados + ${qtyLabel(p.fractionStock,p.fractionUnit)} aberto`:`${qtyLabel(p.stock,productUnit(p))}`;
function openPackages(productId,count=1,{silent=false}={}){
  const p=data.products.find(x=>x.id===productId);
  if(!p||!productHasFraction(p)){if(!silent)toast('Este produto não está configurado para venda fracionada.');return false}
  count=Math.max(1,Math.floor(Number(count||1)));
  if(Number(p.stock||0)<count){if(!silent)toast(`Não há ${count} ${productUnit(p)} fechado(s) disponível(is) para abrir.`);return false}
  p.stock=Number((Number(p.stock||0)-count).toFixed(3));
  p.fractionStock=Number((Number(p.fractionStock||0)+(Number(p.packageSize||0)*count)).toFixed(3));
  data.stockAdjustments.push({id:uid('AJE'),date:now(),productId:p.id,product:p.name,type:'abrir_embalagem',qty:count,reason:`${count} ${productUnit(p)} convertido(s) em ${qtyLabel(Number(p.packageSize||0)*count,p.fractionUnit)}`});
  save();
  if(!silent)toast(`${p.name}: ${count} ${productUnit(p)} aberto(s). Saldo fracionado: ${qtyLabel(p.fractionStock,p.fractionUnit)}.`);
  if(page==='estoque')renderEstoque();
  return true;
}
function openPackage(productId){return openPackages(productId,1)}
function requestOpenPackagesForSale(productId,desiredQty,onReady){
  const p=data.products.find(x=>x.id===productId);
  if(!p||!productHasFraction(p))return false;
  const desired=Math.max(0,Number(desiredQty||0));
  const open=Number(p.fractionStock||0);
  if(desired<=open+1e-9){onReady?.();return true}
  const deficit=desired-open;
  const packageSize=Number(p.packageSize||0);
  const needed=Math.max(1,Math.ceil((deficit-1e-9)/packageSize));
  const closed=Number(p.stock||0);
  const totalAvailable=open+(closed*packageSize);
  if(desired>totalAvailable+1e-9){toast(`Estoque total insuficiente. Disponível: ${qtyLabel(totalAvailable,p.fractionUnit)} (${qtyLabel(open,p.fractionUnit)} aberto + ${qtyLabel(closed,productUnit(p))} fechado).`);return false}
  const photo=p.photo?`<img class="fraction-open-photo" src="${p.photo}" alt="">`:`<div class="fraction-open-icon">${ic('box')}</div>`;
  modal(`<div class="fraction-open-prompt">${photo}<div class="fraction-open-copy"><span class="fraction-open-tag">VENDA FRACIONADA</span><h3>Abrir ${needed} ${esc(productUnit(p))}?</h3><p>Você pediu <strong>${qtyLabel(desired,p.fractionUnit)}</strong> de <strong>${esc(p.name)}</strong>, mas há apenas <strong>${qtyLabel(open,p.fractionUnit)}</strong> aberto.</p><div class="fraction-open-conversion"><b>${needed} ${esc(productUnit(p))}</b><span>será convertido em</span><b>${qtyLabel(needed*packageSize,p.fractionUnit)}</b></div><small>Após abrir, o saldo fechado diminui e o saldo fracionado aumenta automaticamente.</small></div><div class="fraction-open-actions"><button class="btn outline" id="cancelAutoOpen">Cancelar</button><button class="btn primary" id="confirmAutoOpen">${ic('check')} Abrir e continuar</button></div></div>`);
  $('#cancelAutoOpen').onclick=closeModal;
  $('#confirmAutoOpen').onclick=()=>{
    if(!openPackages(p.id,needed,{silent:true}))return;
    closeModal();
    toast(`${needed} ${productUnit(p)} aberto(s) para a venda.`);
    onReady?.();
  };
  return false;
}
function lineUsesFraction(line,p){return line?.stockMode==='fraction'||(!line?.stockMode&&productHasFraction(p)&&String(line?.unit||'')===String(p.fractionUnit||''));}
function restoreSaleLineStock(line){
  const p=data.products.find(x=>x.id===line.productId); if(!p)return;
  if(lineUsesFraction(line,p))p.fractionStock=Number((Number(p.fractionStock||0)+Number(line.qty||0)).toFixed(3));
  else p.stock=Number((Number(p.stock||0)+Number(line.qty||0)).toFixed(3));
}
function deductSaleLineStock(line){
  const p=data.products.find(x=>x.id===line.productId); if(!p)return {ok:true};
  const bucket=lineUsesFraction(line,p)?'fractionStock':'stock';
  const available=Number(p[bucket]||0), qty=Number(line.qty||0);
  if(qty>available+1e-9)return {ok:false,name:p.name,available,unit:line.unit||productUnit(p)};
  p[bucket]=Number((available-qty).toFixed(3));
  return {ok:true};
}

const inventoryStatus=p=>Number(p.stock||0)<=Number(p.min||0)?'Baixo Estoque':'Normal';
const inventoryMovesToday=()=>{
  const day=today();
  const entries=(data.entries||[]).filter(e=>String(e.date||'').slice(0,10)===day).length;
  const sales=(data.sales||[]).filter(s=>String(s.date||'').slice(0,10)===day).length;
  const adjustments=(data.stockAdjustments||[]).filter(a=>String(a.date||'').slice(0,10)===day).length;
  return entries+sales+adjustments;
};
function exportInventoryCSV(rows){downloadCSV('estoque.csv',['Código','Produto','Categoria','Marca','Unidade Principal','Estoque Fechado','Venda Fracionada','Qtd por Embalagem','Unidade Fracionada','Saldo Aberto','Estoque Mínimo','Fornecedor','Custo Unit.','Preço Embalagem','Preço Fracionado','Status'],rows.map(p=>[p.code||p.id,p.name,p.category||'',p.brand||'',productUnit(p),p.stock||0,p.fractional?'Sim':'Não',p.packageSize||0,p.fractionUnit||'',p.fractionStock||0,p.min||0,p.supplier||'',p.cost||0,p.price||0,p.fractionPrice||0,inventoryStatus(p)]))}
function parseSimpleCSV(text){
  const lines=text.split(/\r?\n/).filter(l=>l.trim());
  if(!lines.length)return[];
  const delim=(lines[0].match(/;/g)||[]).length>=(lines[0].match(/,/g)||[]).length?';':',';
  return lines.map(line=>line.split(delim).map(cell=>cell.trim().replace(/^"|"$/g,'')));
}
function manageCategoriesModal(){
  const draw=()=>{
    const categories=inventoryCategories();
    modal(`<h3>Gerenciar categorias</h3><p class="modal-subtitle">Adicione novas categorias ou remova as que não usa mais.</p><div class="stock-category-manager"><div class="stock-category-add"><input id="newCategoryName" placeholder="Ex.: Agropecuária, Pet, Sementes"><button class="btn primary" id="addCategoryBtn">${ic('plus')}Adicionar</button></div><div class="stock-category-list">${categories.map(cat=>`<div class="stock-category-row"><span class="stock-cat-badge ${inventoryTone(cat)}">${esc(cat)}</span><small>${data.products.filter(p=>String(p.category||'').trim()===cat).length} produto(s)</small><button class="icon-btn danger" data-remove-category="${esc(cat)}" title="Remover">${ic('trash')}</button></div>`).join('')||'<div class="small-empty">Nenhuma categoria cadastrada.</div>'}</div></div>`);
    $('#addCategoryBtn').onclick=()=>{
      const name=$('#newCategoryName').value.trim();
      if(!name)return toast('Digite o nome da categoria.');
      if(inventoryCategories().some(c=>c.toLowerCase()===name.toLowerCase()))return toast('Essa categoria já existe.');
      data.categories.push(name);
      data.categories=[...new Set(data.categories)];
      save();
      draw();
      if(page==='estoque')renderEstoque();
    };
    $$('[data-remove-category]').forEach(btn=>btn.onclick=()=>{
      const cat=btn.dataset.removeCategory;
      const used=data.products.some(p=>String(p.category||'').trim()===cat);
      if(used&&!confirm(`A categoria "${cat}" está em uso. Ao remover, os produtos ficarão como "Sem categoria". Deseja continuar?`))return;
      if(used){
        data.products.forEach(p=>{if(String(p.category||'').trim()===cat)p.category='Sem categoria'});
        if(!data.categories.includes('Sem categoria'))data.categories.push('Sem categoria');
      }
      data.categories=data.categories.filter(c=>c!==cat);
      save();
      draw();
      if(page==='estoque')renderEstoque();
    });
  };
  draw();
}
function productForm(product=null){
  const editing=!!product;
  const editingId=product?.id||'';
  normalizeInventoryData();

  // normalizeInventoryData recria os objetos; ao editar, precisamos
  // recuperar a referência REAL que está dentro de data.products.
  if(editingId){
    product=data.products.find(p=>String(p.id)===String(editingId))||null;
    if(!product)return toast('Produto não encontrado para edição.');
  }

  let photo=product?.photo||'';
  const categories=inventoryCategories();

  modal(`
    <div class="product-modal-head">
      <div>
        <h3>${editing?'Editar produto':'Novo produto'}</h3>
        <p class="modal-subtitle">${editing?'Altere os dados, estoque e foto deste produto.':'Cadastre o produto com seus dados de estoque e venda.'}</p>
      </div>
      ${editing?`<span class="edit-mode-pill">EDITANDO</span>`:''}
    </div>

    <div class="product-edit-layout">
      <div class="product-photo-panel">
        <span class="field-title">Foto do produto</span>
        <div id="photoBox" class="photo-box product-photo-edit"></div>
        <small class="photo-help">Clique na área acima para escolher ou trocar a foto.</small>
      </div>

      <div class="form-grid stock-form-grid product-edit-fields">
        <label>Código<input id="pCode" value="${esc(product?.code||'')}" placeholder="Ex.: PRD-0012"></label>
        <label>Produto<input id="pName" value="${esc(product?.name||'')}" placeholder="Nome do produto"></label>
        <label>Marca<input id="pBrand" value="${esc(product?.brand||'')}" placeholder="Marca"></label>

        <label>Categoria
          <div class="stock-inline-field">
            <input id="pCategory" list="categoryList" value="${esc(product?.category||'')}" placeholder="Selecione ou digite">
            <datalist id="categoryList">${categories.map(cat=>`<option value="${esc(cat)}"></option>`).join('')}</datalist>
            <button type="button" class="btn soft" id="manageCategoryFromProduct">Categorias</button>
          </div>
        </label>

        <label>Fornecedor<input id="pSupplier" value="${esc(product?.supplier||'')}" placeholder="Fornecedor"></label>
        <label>Unidade principal
          <select id="pUnit">${PRODUCT_UNITS.map(u=>`<option value="${u}" ${u===productUnit(product)?'selected':''}>${u}</option>`).join('')}</select>
        </label>
        <label class="full fraction-toggle-label"><span>Venda fracionada</span><div class="fraction-toggle"><input id="pFractional" type="checkbox" ${product?.fractional?'checked':''}><div><strong>Permitir vender parte da embalagem</strong><small>Ex.: saco por kg ou rolo por metro.</small></div></div></label>
        <div id="pFractionFields" class="full fraction-fields">
          <label>Quantidade por embalagem<input id="pPackageSize" type="number" min="0.001" step="0.001" value="${Number(product?.packageSize||0)}" placeholder="Ex.: 20"></label>
          <label>Unidade fracionada<select id="pFractionUnit">${FRACTION_UNITS.map(u=>`<option value="${u}" ${u===String(product?.fractionUnit||'kg')?'selected':''}>${u}</option>`).join('')}</select></label>
          <label>Saldo aberto<input id="pFractionStock" type="number" min="0" step="0.001" value="${Number(product?.fractionStock||0)}"></label>
          <label>Preço por unidade fracionada<input id="pFractionPrice" type="number" min="0" step="0.01" value="${Number(product?.fractionPrice||0)}" placeholder="Ex.: preço por kg/m"></label>
        </div>

        <label class="stock-highlight-field">
          <span>Estoque atual</span>
          <div class="stock-edit-control">
            <input id="pStock" type="number" min="0" step="${isFractionalUnit(productUnit(product))?'0.001':'1'}" value="${Number(product?.stock||0)}">
            <b id="pStockUnit">${esc(productUnit(product))}</b>
          </div>
          <small>Altere aqui a quantidade disponível.</small>
        </label>

        <label class="stock-highlight-field">
          <span>Estoque mínimo</span>
          <div class="stock-edit-control">
            <input id="pMin" type="number" min="0" step="${isFractionalUnit(productUnit(product))?'0.001':'1'}" value="${Number(product?.min ?? data.settings?.defaultMinStock ?? 0)}">
            <b id="pMinUnit">${esc(productUnit(product))}</b>
          </div>
          <small>Usado para o alerta de estoque baixo.</small>
        </label>

        <label>Custo por unidade<input id="pCost" type="number" min="0" step="0.01" value="${Number(product?.cost||0)}"></label>
        <label>Preço de venda<input id="pPrice" type="number" min="0" step="0.01" value="${Number(product?.price||0)}"></label>
        <label class="full">Descrição<input id="pDescription" value="${esc(product?.description||'')}" placeholder="Descrição curta do item"></label>
      </div>
    </div>

    <div class="stock-modal-actions product-modal-actions">
      <button class="btn outline" id="cancelProduct">Cancelar</button>
      <button class="btn primary" id="saveProduct">${editing?'Salvar alterações':'Salvar produto'}</button>
    </div>
  `);

  photoPicker(photo,v=>photo=v);

  const syncProductUnit=()=>{
    const unit=$('#pUnit').value||'un';
    const step=isFractionalUnit(unit)?'0.001':'1';
    $('#pStock').step=step;
    $('#pMin').step=step;
    $('#pStockUnit').textContent=unit;
    $('#pMinUnit').textContent=unit;
  };
  $('#pUnit').addEventListener('change',syncProductUnit);
  const syncFractionFields=()=>{$('#pFractionFields').hidden=!$('#pFractional').checked;};
  $('#pFractional').addEventListener('change',syncFractionFields); syncFractionFields();

  $('#cancelProduct').onclick=closeModal;

  $('#manageCategoryFromProduct').onclick=e=>{
    e.preventDefault();
    const value=prompt('Digite a categoria do produto:',$('#pCategory').value||'');
    if(value===null)return;
    const category=value.trim();
    if(!category)return toast('Digite uma categoria válida.');
    if(!data.categories.some(c=>String(c).toLowerCase()===category.toLowerCase()))data.categories.push(category);
    $('#pCategory').value=category;
  };

  $('#saveProduct').onclick=async()=>{
    const saveBtn=$('#saveProduct');
    saveBtn.disabled=true;
    saveBtn.textContent='Salvando...';

    const name=$('#pName').value.trim();
    const category=$('#pCategory').value.trim()||'Sem categoria';
    if(!name){saveBtn.disabled=false;saveBtn.textContent=editing?'Salvar alterações':'Salvar produto';return toast('Informe o nome do produto.');}

    const unit=$('#pUnit').value||'un';
    const rawStock=Math.max(0,Number($('#pStock').value||0));
    const rawMin=Math.max(0,Number($('#pMin').value||0));
    const stock=isFractionalUnit(unit)?Number(rawStock.toFixed(3)):Math.round(rawStock);
    const min=isFractionalUnit(unit)?Number(rawMin.toFixed(3)):Math.round(rawMin);

    if(!inventoryCategories().includes(category))data.categories.push(category);
    data.categories=[...new Set(data.categories)];

    const obj=product||{id:uid('PRD')};
    const storedPhoto=await storeProductPhoto(photo,obj.id);
    Object.assign(obj,{
      code:$('#pCode').value.trim()||obj.code||obj.id,
      name,
      brand:$('#pBrand').value.trim(),
      category,
      supplier:canonicalSupplier($('#pSupplier').value),
      unit,
      stock,
      min,
      cost:Math.max(0,Number($('#pCost').value||0)),
      price:Math.max(0,Number($('#pPrice').value||0)),
      photo:storedPhoto,
      description:$('#pDescription').value.trim(),
      fractional:$('#pFractional').checked,
      packageSize:$('#pFractional').checked?Math.max(0,Number($('#pPackageSize').value||0)):0,
      fractionUnit:$('#pFractionUnit').value||'kg',
      fractionStock:$('#pFractional').checked?Math.max(0,Number($('#pFractionStock').value||0)):0,
      fractionPrice:$('#pFractional').checked?Math.max(0,Number($('#pFractionPrice').value||0)):0
    });
    if(obj.fractional&&obj.packageSize<=0){saveBtn.disabled=false;saveBtn.textContent=editing?'Salvar alterações':'Salvar produto';return toast('Informe quanto existe em cada embalagem para permitir venda fracionada.');}

    console.info('[D Chácara] Salvando produto',{id:obj.id,nome:obj.name,estoque:obj.stock,unidade:obj.unit,foto:!!obj.photo});

    if(!editing){
      data.products.push(obj);
    }else{
      const idx=data.products.findIndex(p=>String(p.id)===String(obj.id));
      if(idx>=0)data.products[idx]=obj;
    }

    // Atualiza a tela primeiro, depois confirma a gravação central.
    if(page==='estoque')renderEstoque();
    if(page==='vendas')renderVendas();

    const ok=await persistNow();
    closeModal();

    if(ok){
      toast(editing?`Produto atualizado • Estoque: ${qtyLabel(stock,unit)}`:'Produto cadastrado com sucesso.');
    }else{
      toast('Alteração feita localmente, mas não foi possível sincronizar com o Supabase.');
    }
  };
}
function openInventoryAdjustment(productId=''){
  if(!data.products.length)return toast('Cadastre um produto primeiro.');
  modal(`<h3>Ajuste de estoque</h3><p class="modal-subtitle">Atualize a quantidade do item sem precisar abrir uma nova entrada.</p><div class="form-grid"><label class="full">Produto<select id="adjProduct">${data.products.map(p=>`<option value="${p.id}" ${p.id===productId?'selected':''}>${esc(p.name)} • ${esc(p.code||p.id)}</option>`).join('')}</select></label><label>Tipo<select id="adjType"><option value="entrada">Entrada</option><option value="saida">Saída</option><option value="definir">Definir saldo</option></select></label><label>Quantidade<input id="adjQty" type="number" min="0" step="0.001" value="1"></label><label class="full">Motivo<input id="adjReason" placeholder="Ex.: conferência, quebra, acerto de saldo"></label></div><div class="stock-modal-actions"><button class="btn outline" id="cancelAdj">Cancelar</button><button class="btn primary" id="saveAdj">Aplicar ajuste</button></div>`);
  $('#cancelAdj').onclick=closeModal;
  $('#saveAdj').onclick=async()=>{
    const p=data.products.find(x=>x.id===$('#adjProduct').value);
    const type=$('#adjType').value;
    const qty=Math.max(0,Number($('#adjQty').value||0));
    if(!p)return toast('Selecione um produto válido.');
    if(type!=='definir'&&qty<=0)return toast('Informe a quantidade do ajuste.');
    const snapshot=structuredClone(data);
    if(type==='entrada')p.stock+=qty;
    else if(type==='saida')p.stock=Math.max(0,p.stock-qty);
    else p.stock=qty;
    data.stockAdjustments.push({id:uid('AJE'),date:now(),productId:p.id,product:p.name,type,qty,reason:$('#adjReason').value.trim()});
    const ok=await persistNow();
    if(!ok){
      data=snapshot;
      saveLocalCache(false);
      return toast(cloudConflict?'Ajuste não aplicado: existem dados mais novos em outro computador. Atualize a página.':'Ajuste não aplicado: não foi possível confirmar no Supabase.');
    }
    closeModal();
    renderEstoque();
    toast('Ajuste de estoque salvo com sucesso.');
  };
}
function openInventoryImport(){
  modal(`<h3>Importar produtos</h3><p class="modal-subtitle">Envie um arquivo CSV com colunas como: código, produto, categoria, marca, fornecedor, estoque, mínimo, custo e preço.</p><div class="stock-import-box"><input id="importProductsFile" type="file" accept=".csv,text/csv"><p class="muted">Use ponto e vírgula (;) de preferência. As categorias novas serão criadas automaticamente.</p></div><div class="stock-modal-actions"><button class="btn outline" id="cancelImportProducts">Cancelar</button><button class="btn primary" id="confirmImportProducts">Importar arquivo</button></div>`);
  $('#cancelImportProducts').onclick=closeModal;
  $('#confirmImportProducts').onclick=()=>{
    const file=$('#importProductsFile').files?.[0];
    if(!file)return toast('Selecione um arquivo CSV.');
    const reader=new FileReader();
    reader.onload=()=>{
      try{
        const rows=parseSimpleCSV(String(reader.result||''));
        if(rows.length<2)return toast('Arquivo sem dados para importar.');
        const headers=rows.shift().map(h=>inventorySlug(h));
        const idx=name=>headers.findIndex(h=>h===name||h.includes(name));
        const map={code:idx('codigo'),name:idx('produto'),category:idx('categoria'),brand:idx('marca'),unit:idx('unidade'),supplier:idx('fornecedor'),stock:idx('estoque'),min:idx('minimo'),cost:idx('custo'),price:idx('preco')};
        let count=0;
        rows.forEach(cols=>{
          const name=(cols[map.name]||'').trim();
          if(!name)return;
          const code=(cols[map.code]||'').trim()||uid('PRD');
          const existing=data.products.find(p=>String(p.code||'').trim()===code||String(p.id||'').trim()===code);
          const category=(cols[map.category]||'Sem categoria').trim()||'Sem categoria';
          const obj=existing||{id:uid('PRD'),photo:'',description:''};
          Object.assign(obj,{code,name,category,brand:(cols[map.brand]||'').trim(),unit:(map.unit>=0?(cols[map.unit]||'').trim():'')||'un',supplier:canonicalSupplier(cols[map.supplier]||''),stock:inventoryNumber(cols[map.stock]),min:inventoryNumber(cols[map.min]),cost:inventoryNumber(cols[map.cost]),price:inventoryNumber(cols[map.price])});
          if(!existing)data.products.push(obj);
          if(!data.categories.includes(category))data.categories.push(category);
          count++;
        });
        save();
        closeModal();
        renderEstoque();
        toast(`${count} produto(s) importado(s).`);
      }catch(e){toast('Não foi possível importar o arquivo.');}
    };
    reader.readAsText(file,'utf-8');
  };
}

function bindDelete(selector,arr,onBefore){$$(selector).forEach(b=>b.onclick=()=>{const id=b.getAttribute(selector.match(/data-del-([a-z]+)/)?.[0]||'data-id');if(!confirm('Deseja realmente excluir este registro?'))return;const i=arr.findIndex(x=>String(x.id)===String(id));if(i<0)return;if(onBefore)onBefore(arr[i]);arr.splice(i,1);save();location.reload()})}
function photoPicker(initial='',done){
  let photo=initial||'';
  const box=$('#photoBox');
  if(!box)return;

  const compress=(file,cb)=>{
    const reader=new FileReader();
    reader.onload=e=>{
      const img=new Image();
      img.onload=()=>{
        const max=500;
        const scale=Math.min(1,max/Math.max(img.width,img.height));
        const canvas=document.createElement('canvas');
        canvas.width=Math.max(1,Math.round(img.width*scale));
        canvas.height=Math.max(1,Math.round(img.height*scale));
        canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
        cb(canvas.toDataURL('image/jpeg',0.62));
      };
      img.onerror=()=>cb(e.target.result);
      img.src=e.target.result;
    };
    reader.readAsDataURL(file);
  };

  const render=()=>{
    box.innerHTML=`
      ${photo
        ? `<div class="photo-preview-wrap"><img src="${photo}" alt="Foto do produto"><span class="photo-change-overlay">${ic('camera')} Trocar foto</span></div>`
        : `<div class="photo-empty-state"><div class="photo-placeholder">${ic('camera')}</div><strong>Adicionar foto</strong><span>Clique aqui para selecionar</span></div>`
      }
      <input id="photoInput" type="file" accept="image/*" hidden>
    `;
    const input=$('#photoInput');
    box.onclick=()=>input.click();
    input.onchange=e=>{
      const file=e.target.files?.[0];
      if(!file)return;
      if(!file.type.startsWith('image/'))return toast('Selecione uma imagem válida.');
      compress(file,result=>{
        photo=result;
        done(photo);
        box.dataset.photoReady='true';
        render();
        toast('Foto selecionada. Agora clique em Salvar alterações.');
      });
    };
  };

  render();
  if(photo)box.dataset.photoReady='true';
  done(photo);
}
let homePeriod='month', homeCategory='', homeDay='';
function homeModel(sales,expenses,products,start,end){
  const dates=[]; for(let d=new Date(start+'T12:00:00');isoDay(d)<=end;d.setDate(d.getDate()+1))dates.push({date:isoDay(d),value:0,count:0});
  const days=new Map(dates.map(d=>[d.date,d])), cats=new Map(), productMap=new Map(products.map(p=>[p.id,p]));
  const rows=sales.filter(s=>days.has(String(s.date||'').slice(0,10)));
  const add=(name,value,line)=>{if(!cats.has(name))cats.set(name,{name,value:0,products:new Map()});const c=cats.get(name);c.value+=value;if(line){const n=line.name||productMap.get(line.productId)?.name||'Produto sem nome';c.products.set(n,(c.products.get(n)||0)+value)}};
  let total=0;for(const s of rows){const value=Number(s.total||0),d=days.get(String(s.date).slice(0,10));d.value+=value;d.count++;total+=value;let allocated=0;for(const l of s.lines||[]){const v=analyticsSaleRevenue(l);add(productMap.get(l.productId)?.category||'Sem categoria',v,l);allocated+=v}if(Math.abs(value-allocated)>0.005)add('Ajustes / sem detalhamento',value-allocated)}
  return {dates,rows,total,expenses:expenses.filter(e=>days.has(String(e.date||'').slice(0,10))).reduce((a,e)=>a+Number(e.value||0),0),cats:[...cats.values()].sort((a,b)=>b.value-a.value)};
}
function renderDashboard(){
 const end=today(), now=new Date(end+'T12:00:00'), from=new Date(now);if(homePeriod==='month')from.setDate(1);else from.setDate(from.getDate()-Number(homePeriod)+1);const start=isoDay(from), prev=previousRange(start,end);
 const m=homeModel(data.sales,data.expenses,data.products,start,end), p=homeModel(data.sales,data.expenses,data.products,prev.start,prev.end);
 const todaySales=m.dates.at(-1)?.value||0, low=data.products.filter(x=>Number(x.stock||0)<=Number(x.min||0)).sort((a,b)=>Number(a.stock||0)-Number(b.stock||0)), debts=data.debts.filter(d=>d.status!=='Pago'&&Number(d.balance||0)>0).sort((a,b)=>(a.due||'9999').localeCompare(b.due||'9999')), late=debts.filter(d=>d.due&&d.due<end);
 const max=Math.max(1,...m.dates.map(d=>d.value)), raw=max/4, power=10**Math.floor(Math.log10(raw)), step=([1,2,2.5,5,10].find(n=>n*power>=raw)||10)*power, top=step*4;
 const avg=m.total/m.dates.length, selected=m.dates.find(d=>d.date===homeDay)||m.dates.at(-1), best=m.dates.reduce((a,b)=>a.value>=b.value?a:b);
 const cat=m.cats.find(c=>c.name===homeCategory);const pct=v=>m.total?`${(v/m.total*100).toLocaleString('pt-BR',{maximumFractionDigits:1})}%`:'—';
 const stat=(icon,label,value,sub,tone='green')=>`<article class="card dh-kpi"><span class="stat-icon ${tone}">${ic(icon)}</span><div><small>${label}</small><strong>${value}</strong><div class="dh-sub">${sub}</div></div></article>`;
 const latest=data.sales.slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))).slice(0,5).map(s=>`<tr><td>${esc(dateBR(s.date))}</td><td>${esc(s.client||'Consumidor final')}</td><td>${money(s.total)}</td><td>${esc(s.payment||'-')}</td></tr>`);
 const stockRows=low.slice(0,5).map(x=>`<tr><td>${esc(x.name)}</td><td>${esc(productStockSummary(x))}</td><td>${qtyLabel(x.min,productUnit(x))}</td></tr>`);
 const debtRows=debts.slice(0,5).map(d=>`<tr><td>${esc(clientName(d.clientId))}</td><td>${money(d.balance)}</td><td>${esc(dateBR(d.due))}</td><td>${badge(d.due&&d.due<end?'Vencido':'Em dia')}</td></tr>`);
 $('#page').innerHTML=`<div class="dh-dashboard">
 <div class="dh-toolbar"><div><h2>Visão geral da loja</h2><span>${dateBR(start)} – ${dateBR(end)}</span></div><div class="dh-period" aria-label="Período">${[['month','Este mês'],['7','7 dias'],['30','30 dias'],['90','90 dias']].map(([v,l])=>`<button type="button" data-home-period="${v}" aria-pressed="${homePeriod===v}">${l}</button>`).join('')}</div></div>
 <div class="dh-kpis">${stat('cart','Vendas de hoje',money(todaySales),'Dia atual')}${stat('chart','Faturamento',money(m.total),deltaTag(m.total,p.total,'vs período anterior'))}${stat('receipt','Ticket médio',m.rows.length?money(m.total/m.rows.length):'—',`${m.rows.length} vendas no período`)}${stat('wallet','Despesas',money(m.expenses),deltaTag(m.expenses,p.expenses,'vs período anterior',true),'rose')}${stat('credit','Fiados vencidos',money(late.reduce((a,d)=>a+Number(d.balance||0),0)),`${late.length} pendências · situação atual`,'rose')}${stat('box','Estoque baixo',String(low.length),`${low.filter(x=>Number(x.stock||0)<=0).length} sem embalagem fechada`,'gold')}</div>
 <div class="dh-actions"><a href="vendas.html">${ic('cart')} Nova venda</a><a href="estoque.html">${ic('box')} Cadastrar produto</a><a href="despesas.html">${ic('wallet')} Lançar despesa</a><a href="clientes.html">${ic('users')} Consultar cliente</a></div>
 <div class="dh-charts"><section class="card dh-chart"><div class="dh-heading"><div><h2>Evolução das vendas</h2><span>Faturamento diário · clique ou passe o mouse</span></div><b>${money(m.total)}</b></div><div class="dh-insights"><span>Média diária <b>${money(avg)}</b></span><span>Melhor dia <b>${best.value>0?dateBR(best.date):'—'}</b></span><span class="dh-key"><i></i> Média</span></div><div class="dh-plot"><div class="dh-axis">${[4,3,2,1,0].map(n=>`<span>${(n*step).toLocaleString('pt-BR',{maximumFractionDigits:2})}</span>`).join('')}</div><div class="dh-bars"><div class="dh-average" style="bottom:${Math.max(0,Math.min(100,avg/top*100))}%"></div>${m.dates.map((d,i)=>`<button type="button" class="dh-bar ${d.date===selected.date?'active':''} ${d.value===best.value&&d.value>0?'best':''}" data-home-day="${i}" aria-label="${dateBR(d.date)}: ${money(d.value)}, ${d.count} vendas" title="${dateBR(d.date)} · ${money(d.value)} · ${d.count} vendas"><i style="height:${Math.max(0,d.value/top*100)}%"></i></button>`).join('')}</div></div><div class="dh-x"><span>${dateBR(start).slice(0,5)}</span><span>${dateBR(m.dates[Math.floor(m.dates.length/2)].date).slice(0,5)}</span><span>${dateBR(end).slice(0,5)}</span></div><div class="dh-detail" id="dhDay" aria-live="polite"><span>${dateBR(selected.date)}</span><strong>${money(selected.value)}</strong><span>${selected.count} vendas</span></div></section>
 <section class="card dh-chart"><div class="dh-heading"><div><h2>Vendas por categoria</h2><span>Participação no faturamento · selecione uma categoria</span></div><b>${money(m.total)}</b></div><div class="dh-cats">${m.cats.length?m.cats.map((c,i)=>`<button type="button" data-home-cat="${i}" aria-pressed="${c===cat}" class="dh-cat"><span><b>${esc(c.name)}</b><small>${money(c.value)} · ${pct(c.value)}</small></span><i><em style="width:${Math.max(0,Math.min(100,m.total?c.value/m.total*100:0))}%;background:${['#23854f','#d4a21c','#397b9b','#6a8b69','#98764c'][i%5]}"></em></i></button>`).join(''):'<div class="small-empty">Sem vendas no período.</div>'}</div><div class="dh-detail dh-cat-detail">${cat?`<strong>${esc(cat.name)}</strong><button type="button" id="dhClear">Limpar</button><div>${[...cat.products].sort((a,b)=>b[1]-a[1]).slice(0,5).map(([n,v])=>`<p>${esc(n)} <b>${money(v)}</b></p>`).join('')||'Sem detalhamento por produto.'}</div>`:'<span>Selecione uma categoria para visualizar seus principais produtos.</span>'}</div></section></div>
 <div class="dh-tables">${[['Últimas vendas','vendas.html',['Data','Cliente','Total','Pgto.'],latest],['Estoque prioritário','estoque.html',['Produto','Saldo','Mínimo'],stockRows],['Fiados pendentes','fiados.html',['Cliente','Saldo','Vencimento','Status'],debtRows]].map(([title,href,heads,rows])=>`<section class="card"><div class="dh-heading"><h2>${title}</h2><a href="${href}">Ver todos →</a></div>${table(heads,rows)}</section>`).join('')}</div></div>`;
 $$('[data-home-period]').forEach(b=>b.onclick=()=>{homePeriod=b.dataset.homePeriod;homeCategory='';homeDay='';renderDashboard()});
 const showDay=d=>{$('#dhDay').innerHTML=`<span>${dateBR(d.date)}</span><strong>${money(d.value)}</strong><span>${d.count} vendas</span>`};
 $$('[data-home-day]').forEach(b=>{const d=m.dates[Number(b.dataset.homeDay)];b.onpointerenter=()=>showDay(d);b.onfocus=()=>showDay(d);b.onclick=()=>{homeDay=d.date;$$('[data-home-day]').forEach(x=>x.classList.toggle('active',x===b));showDay(d)};b.onpointerleave=()=>showDay(m.dates.find(x=>x.date===homeDay)||selected)});
 $$('[data-home-cat]').forEach(b=>b.onclick=()=>{const n=m.cats[Number(b.dataset.homeCat)].name;homeCategory=homeCategory===n?'':n;renderDashboard()});if($('#dhClear'))$('#dhClear').onclick=()=>{homeCategory='';renderDashboard()};
}
function salePaymentLabel(s){return s?.payment||'-'}
function saleFinancialStatus(s){if(!s)return'-';if(s.payment!=='Fiado')return 'Recebida';return s.financialStatus||'Em aberto'}
function saleDebt(saleId){return data.debts.find(d=>d.saleId===saleId)||null}
function syncSaleFromDebt(d){if(!d?.saleId)return;const s=data.sales.find(x=>x.id===d.saleId);if(!s)return;const paid=Math.max(0,Number(d.value||0)-Number(d.balance||0));s.receivedAmount=paid;s.financialStatus=Number(d.balance||0)<=0?'Recebida':paid>0?'Parcial':'Em aberto';}

function restoreSaleStock(sale){
  (sale?.lines||[]).forEach(restoreSaleLineStock);
}
function applySaleStock(lines){
 const used=new Map();for(const l of lines||[]){const p=data.products.find(x=>x.id===l.productId);if(!p)continue;const bucket=lineUsesFraction(l,p)?'fractionStock':'stock';const key=p.id+'|'+bucket;const q=(used.get(key)||0)+Number(l.qty||0);used.set(key,q);if(q>Number(p[bucket]||0)+1e-9)return {ok:false,name:p.name,available:p[bucket],unit:l.unit};}for(const l of lines||[])deductSaleLineStock(l);return {ok:true};
}
function saleDebt(saleId){return data.debts.find(d=>d.saleId===saleId)}
function saleHasPayments(saleId){
  const d=saleDebt(saleId);
  return !!(d && data.payments.some(p=>p.debtId===d.id));
}
function debtPayments(debtId){
  return (data.payments||[]).filter(p=>p.debtId===debtId);
}
function debtPaidTotal(debtId){
  return debtPayments(debtId).reduce((sum,p)=>sum+Number(p.value||0),0);
}
function trimDebtPaymentsToTotal(debtId,maxTotal){
  let remaining=Math.max(0,Number(maxTotal||0));
  const linked=(data.payments||[]).filter(p=>p.debtId===debtId);
  const keepIds=new Set();
  for(const p of linked){
    if(remaining<=0)continue;
    const old=Math.max(0,Number(p.value||0));
    const next=Math.min(old,remaining);
    if(next>0){p.value=next;keepIds.add(p.id);remaining-=next;}
  }
  data.payments=(data.payments||[]).filter(p=>p.debtId!==debtId||keepIds.has(p.id));
}
function deleteSaleRecord(saleId){
  const sale=data.sales.find(s=>s.id===saleId);
  if(!sale)return;
  const d=saleDebt(saleId);
  const paid=d?debtPaidTotal(d.id):0;
  if(paid>0)return toast('Venda com pagamentos registrados: exclusão bloqueada para proteger o financeiro.');
  const extra=paid>0?`\n\nEssa venda possui ${money(paid)} em pagamento(s) registrado(s). Esses pagamentos e o fiado vinculado também serão excluídos.`:'';
  if(!confirm(`Excluir esta venda? O estoque dos produtos será devolvido.${extra}\n\nEsta ação não pode ser desfeita.`))return;
  restoreSaleStock(sale);
  if(d){
    data.payments=data.payments.filter(p=>p.debtId!==d.id);
    data.debts=data.debts.filter(x=>x.id!==d.id);
  }
  data.sales=data.sales.filter(x=>x.id!==saleId);
  save();
  toast('Venda excluída, estoque restaurado e financeiro vinculado removido.');
  if(page==='vendas')renderVendas(); else location.reload();
}
function editSaleModal(saleId){
  const sale=data.sales.find(s=>s.id===saleId);
  if(!sale)return;
  const originalLines=(sale.lines||[]).map(x=>({...x}));
  if(saleHasPayments(saleId))return toast("Venda com pagamentos registrados: edição bloqueada para proteger o financeiro.");
  const draft=originalLines.map(l=>({...l}));
  const lineRows=draft.map((line,i)=>`<tr><td>${esc(line.name||'-')}</td><td><div class="edit-sale-qty"><input class="mini-input" data-edit-sale-qty="${i}" type="number" min="${isFractionalUnit(line.unit)?'0.001':'1'}" step="${isFractionalUnit(line.unit)?'0.001':'1'}" value="${Number(line.qty||1)}"><span>${esc(line.unit||'un')}</span></div></td><td><input class="mini-input" data-edit-sale-price="${i}" type="number" min="0" step="0.01" value="${Number(line.price||0)}"></td><td><input class="mini-input" data-edit-sale-discount="${i}" type="number" min="0" step="0.01" value="${Number(line.discount||0)}"></td></tr>`).join('');
  const currentType=sale.paymentType||(String(sale.payment||'').startsWith('Cartão')?'Cartão':sale.payment||'PIX');
  const currentCard=sale.cardType||(/Débito/i.test(sale.payment||'')?'Débito':'Crédito');
  modal(`<h3>Editar venda</h3><p class="modal-subtitle">Ajuste cliente, pagamento e quantidades. O estoque será recalculado automaticamente.</p><div class="form-grid"><label>Data da venda<input id="editSaleDate" type="date" max="${today()}" value="${esc(String(sale.date||today()).slice(0,10))}" required></label><label>Cliente<select id="editSaleClient"><option value="">Venda sem cliente</option>${data.clients.map(c=>`<option value="${c.id}" ${c.id===sale.clientId?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label><label>Forma de pagamento<select id="editSalePayment">${['PIX','Cartão','Dinheiro','Boleto','Fiado'].map(x=>`<option ${x===currentType?'selected':''}>${x}</option>`).join('')}</select></label><label id="editSaleCardBox">Tipo do cartão<select id="editSaleCard"><option ${currentCard==='Crédito'?'selected':''}>Crédito</option><option ${currentCard==='Débito'?'selected':''}>Débito</option></select></label><label id="editSaleDueBox">Vencimento<input id="editSaleDue" type="date" value="${saleDebt(sale.id)?.due||new Date(Date.now()+30*86400000).toISOString().slice(0,10)}"></label><label class="full">Observações<input id="editSaleObs" value="${esc(sale.obs||'')}"></label></div><div class="table-wrap"><table class="table"><thead><tr><th>Produto</th><th>Qtd.</th><th>Valor unit.</th><th>Desconto</th><th>Ações</th></tr></thead><tbody id="dcEditRows">${lineRows}</tbody></table></div><div class="form-grid"><label>Adicionar produto<select id="dcSaleAdd"><option value="">Selecione</option>${data.products.flatMap(p=>productSaleUnits(p).map(u=>`<option value="${esc(p.id)}|${u.mode}">${esc(p.name)} (${esc(u.unit)})</option>`)).join('')}</select></label><button class="btn outline" id="dcSaleAddBtn">Adicionar item</button></div><div class="stock-modal-actions"><button class="btn outline" id="cancelEditSale">Cancelar</button><button class="btn primary" id="saveEditSale">Salvar alterações</button></div>`);
  const addRemove=(row,i)=>{const td=document.createElement('td');const b=document.createElement('button');b.type='button';b.className='btn outline';b.textContent='Remover';b.onclick=()=>{draft[i]=null;row.remove();};td.append(b);row.append(td);};
  [...$('#dcEditRows').rows].forEach(addRemove);
  $('#dcSaleAddBtn').onclick=()=>{const [id,mode]=$('#dcSaleAdd').value.split('|');const p=data.products.find(x=>x.id===id),u=p&&productSaleUnits(p).find(x=>x.mode===mode);if(!u)return toast('Selecione um produto.');const i=draft.length,cost=Number(p.cost||0),size=Number(p.packageSize||0);draft.push({productId:p.id,name:p.name,unit:u.unit,stockMode:u.mode,qty:1,price:u.price,discount:0,photo:p.photo||'',unitCostSnapshot:mode==='fraction'&&size>0?cost/size:cost,packageCostSnapshot:cost,packageSizeSnapshot:size});const row=$('#dcEditRows').insertRow();row.innerHTML=`<td>${esc(p.name)} (${esc(u.unit)})</td><td><input class="mini-input" type="number" step="0.001" data-edit-sale-qty="${i}" value="1"></td><td><input class="mini-input" type="number" step="0.01" data-edit-sale-price="${i}" value="${u.price}"></td><td><input class="mini-input" type="number" step="0.01" data-edit-sale-discount="${i}" value="0"></td>`;addRemove(row,i);};
  const toggleExtras=()=>{
    const pay=$('#editSalePayment').value;
    $('#editSaleCardBox').hidden=pay!=='Cartão';
    $('#editSaleDueBox').hidden=pay!=='Fiado';
  };
  $('#editSalePayment').onchange=toggleExtras;
  toggleExtras();
  $('#cancelEditSale').onclick=closeModal;
  $('#saveEditSale').onclick=()=>{
    const editDate=$('#editSaleDate').value;
    if(!validMovementDate(editDate))return toast('Informe uma data válida, até hoje.');
    const paymentType=$('#editSalePayment').value;
    if(paymentType==='Fiado'&&(!$('#editSaleDue').value||$('#editSaleDue').value<editDate))return toast('Vencimento deve ser igual ou posterior à venda.');
    const linkedDebt=saleDebt(sale.id);
    if(linkedDebt&&data.payments.some(p=>p.debtId===linkedDebt.id&&String(p.date).slice(0,10)<editDate))return toast('A venda não pode ficar depois de um pagamento já registrado.');
    const clientId=$('#editSaleClient').value;
    if(paymentType==='Fiado'&&!clientId)return toast('Venda fiada precisa de cliente cadastrado.');
    const newLines=draft.map((line,i)=>line?({...line,qty:Number($(`[data-edit-sale-qty="${i}"]`).value),price:Number($(`[data-edit-sale-price="${i}"]`).value),discount:Number($(`[data-edit-sale-discount="${i}"]`).value)}):null).filter(Boolean);
    if(!newLines.length)return toast('Mantenha pelo menos um produto ou exclua a venda.');
    if(newLines.some(l=>!Number.isFinite(l.qty)||l.qty<=0||(!isFractionalUnit(l.unit)&&!Number.isInteger(l.qty))||!Number.isFinite(l.price)||l.price<0||!Number.isFinite(l.discount)||l.discount<0||l.discount>l.qty*l.price))return toast('Confira quantidades, preços e descontos.');
    const stockChanged=newLines.length!==originalLines.length||newLines.some((l,i)=>l.productId!==originalLines[i]?.productId||l.stockMode!==originalLines[i]?.stockMode||Number(l.qty)!==Number(originalLines[i]?.qty));
    if(stockChanged)restoreSaleStock(sale);
    const applied=stockChanged?applySaleStock(newLines):{ok:true};
    if(!applied.ok){
      applySaleStock(originalLines);
      return toast(`Estoque insuficiente para ${applied.name}. Disponível: ${applied.available}.`);
    }
    const newTotal=newLines.reduce((s,l)=>s+(l.qty*l.price)-Number(l.discount||0),0);
    const cardType=$('#editSaleCard').value;
    sale.registeredAt=sale.registeredAt||sale.date;
    sale.date=movementTimestamp(editDate,sale.date);
    sale.lines=newLines;
    sale.items=newLines.reduce((s,l)=>s+Number(l.qty||0),0);
    sale.total=newTotal;
    sale.clientId=clientId;
    sale.client=clientId?clientName(clientId):'';
    sale.paymentType=paymentType;
    sale.cardType=paymentType==='Cartão'?cardType:'';
    sale.payment=paymentType==='Cartão'?`Cartão - ${cardType}`:paymentType;
    sale.obs=$('#editSaleObs').value.trim();
    let debt=saleDebt(sale.id);
    if(paymentType==='Fiado'){
      if(!debt){
        debt={id:uid('FIA'),clientId,saleId:sale.id,description:`Venda fiada • ${newLines.map(x=>`${x.qty}x ${x.name}`).join(', ')}`,value:newTotal,balance:newTotal,due:$('#editSaleDue').value,status:'Em aberto',createdAt:sale.date,registeredAt:now()};
        data.debts.push(debt);
      }else{
        // Mantém os pagamentos existentes, mas nunca permite que o total pago
        // fique maior do que o novo valor da venda.
        const paidBefore=debtPaidTotal(debt.id);
        if(paidBefore>newTotal)trimDebtPaymentsToTotal(debt.id,newTotal);
        debt.clientId=clientId;
        debt.description=`Venda fiada • ${newLines.map(x=>`${x.qty}x ${x.name}`).join(', ')}`;
        debt.value=newTotal;
        debt.due=$('#editSaleDue').value;
        debt.registeredAt=debt.registeredAt||debt.createdAt;
        debt.createdAt=sale.date;
      }
      const paidNow=debtPaidTotal(debt.id);
      debt.balance=Math.max(0,newTotal-paidNow);
      debt.status=debt.balance<=0?'Pago':'Em aberto';
      sale.receivedAmount=Math.min(newTotal,paidNow);
      sale.financialStatus=debt.balance<=0?'Recebida':paidNow>0?'Parcial':'Em aberto';
    }else{
      // Se uma venda que era fiada passar para pagamento imediato, o histórico
      // de pagamentos do fiado deixa de existir e a venda passa a ser recebida integralmente.
      if(debt){
        data.payments=data.payments.filter(p=>p.debtId!==debt.id);
        data.debts=data.debts.filter(d=>d.id!==debt.id);
      }
      sale.financialStatus='Recebida';
      sale.receivedAmount=newTotal;
    }
    save();
    closeModal();
    toast('Venda atualizada com sucesso.');
    if(page==='fiados')renderFiados();else renderVendas();
  };
}


function pdfLatin1(text){
  return String(text??'')
    .replace(/[–—]/g,'-')
    .replace(/[“”]/g,'"')
    .replace(/[‘’]/g,"'")
    .replace(/•/g,'-')
    .replace(/[^\x00-\xFF]/g,'?');
}
function pdfEsc(text){
  return pdfLatin1(text).replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)');
}
function pdfBytes(str){
  const out=new Uint8Array(str.length);
  for(let i=0;i<str.length;i++)out[i]=str.charCodeAt(i)&255;
  return out;
}
function pdfMoney(v){
  return `R$ ${Number(v||0).toFixed(2).replace('.',',')}`;
}
function pdfDateTime(value){
  const raw=String(value||now());
  const [d,t=''] = raw.split(' ');
  const parts=d.split('-');
  return parts.length===3?`${parts[2]}/${parts[1]}/${parts[0]}${t?' '+t:''}`:raw;
}
function pdfTruncate(text,max=34){
  const s=pdfLatin1(text);
  return s.length>max?s.slice(0,max-3)+'...':s;
}
function makeSimplePdf(pages){
  const objects=[];
  objects[1]='<< /Type /Catalog /Pages 2 0 R >>';
  objects[3]='<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4]='<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  const pageRefs=[];
  let obj=5;
  pages.forEach(content=>{
    const pageObj=obj++;
    const contentObj=obj++;
    pageRefs.push(`${pageObj} 0 R`);
    objects[pageObj]=`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>`;
    objects[contentObj]=`<< /Length ${pdfBytes(content).length} >>\nstream\n${content}\nendstream`;
  });
  objects[2]=`<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pages.length} >>`;

  let output='%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets=[0];
  for(let i=1;i<objects.length;i++){
    offsets[i]=pdfBytes(output).length;
    output+=`${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset=pdfBytes(output).length;
  output+=`xref\n0 ${objects.length}\n`;
  output+='0000000000 65535 f \n';
  for(let i=1;i<objects.length;i++)output+=`${String(offsets[i]).padStart(10,'0')} 00000 n \n`;
  output+=`trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Blob([pdfBytes(output)],{type:'application/pdf'});
}
function downloadBudgetPdf(cart,clientId,obs=''){
  if(!cart?.length)return toast('Adicione produtos antes de gerar o orçamento.');
  const s={...blank.settings,...(data.settings||{})};
  const client=data.clients.find(c=>c.id===clientId);
  const subtotal=cart.reduce((a,x)=>a+Number(x.qty||0)*Number(x.price||0),0);
  const discount=cart.reduce((a,x)=>a+Number(x.discount||0),0);
  const total=Math.max(0,subtotal-discount);
  const budgetId=`ORC-${Date.now().toString().slice(-8)}`;
  const lines=cart.map(x=>({
    name:x.name||'Produto',
    qty:Number(x.qty||0),
    unit:productUnit(x),
    price:Number(x.price||0),
    discount:Number(x.discount||0),
    total:(Number(x.qty||0)*Number(x.price||0))-Number(x.discount||0)
  }));

  const pages=[];
  const perPage=18;
  const chunks=[];
  for(let i=0;i<lines.length;i+=perPage)chunks.push(lines.slice(i,i+perPage));
  if(!chunks.length)chunks.push([]);

  chunks.forEach((chunk,pageIndex)=>{
    let c='';
    c+='0.04 0.43 0.27 rg 0 792 595 50 re f\n';
    c+=`BT /F2 19 Tf 1 1 1 rg 42 815 Td (${pdfEsc(s.store||'D Chácara Empório')}) Tj ET\n`;
    c+=`BT /F1 9 Tf 1 1 1 rg 42 799 Td (ORCAMENTO ${pdfEsc(budgetId)}) Tj ET\n`;
    c+='0 0 0 rg\n';

    if(pageIndex===0){
      let y=770;
      const info=[
        `CNPJ: ${s.cnpj||'-'}   Telefone: ${s.phone||'-'}`,
        `E-mail: ${s.email||'-'}`,
        `Endereco: ${s.address||'-'} - ${s.city||'-'}/${s.state||'-'}`,
        `Data: ${pdfDateTime(now())}`
      ];
      info.forEach(t=>{c+=`BT /F1 9 Tf 0.15 0.2 0.17 rg 42 ${y} Td (${pdfEsc(t)}) Tj ET\n`;y-=14});
      y-=3;
      c+=`0.84 0.9 0.86 RG 42 ${y} m 553 ${y} l S\n`;
      y-=19;
      c+=`BT /F2 11 Tf 0.04 0.43 0.27 rg 42 ${y} Td (DADOS DO CLIENTE) Tj ET\n`;
      y-=16;
      const clientLines=[
        `Cliente: ${client?.name||'Nao informado'}`,
        `CPF/CNPJ: ${client?.document||'-'}   Telefone: ${client?.phone||'-'}`,
        `E-mail: ${client?.email||'-'}   Cidade: ${client?.city||'-'}`
      ];
      clientLines.forEach(t=>{c+=`BT /F1 9 Tf 0.15 0.2 0.17 rg 42 ${y} Td (${pdfEsc(t)}) Tj ET\n`;y-=14});
      y-=5;
      c+=`0.84 0.9 0.86 RG 42 ${y} m 553 ${y} l S\n`;
      y-=22;

      c+=`0.94 0.97 0.95 rg 42 ${y-5} 511 22 re f\n`;
      c+=`BT /F2 8 Tf 0.1 0.28 0.19 rg 48 ${y+2} Td (PRODUTO) Tj ET\n`;
      c+=`BT /F2 8 Tf 0.1 0.28 0.19 rg 310 ${y+2} Td (QTD) Tj ET\n`;
      c+=`BT /F2 8 Tf 0.1 0.28 0.19 rg 355 ${y+2} Td (UNIT.) Tj ET\n`;
      c+=`BT /F2 8 Tf 0.1 0.28 0.19 rg 425 ${y+2} Td (DESC.) Tj ET\n`;
      c+=`BT /F2 8 Tf 0.1 0.28 0.19 rg 490 ${y+2} Td (TOTAL) Tj ET\n`;
      y-=25;

      chunk.forEach(item=>{
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 48 ${y} Td (${pdfEsc(pdfTruncate(item.name,38))}) Tj ET\n`;
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 315 ${y} Td (${pdfEsc(qtyLabel(item.qty,item.unit))}) Tj ET\n`;
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 355 ${y} Td (${pdfEsc(pdfMoney(item.price))}) Tj ET\n`;
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 425 ${y} Td (${pdfEsc(pdfMoney(item.discount))}) Tj ET\n`;
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 490 ${y} Td (${pdfEsc(pdfMoney(item.total))}) Tj ET\n`;
        c+=`0.9 0.93 0.91 RG 42 ${y-6} m 553 ${y-6} l S\n`;
        y-=24;
      });

      if(pageIndex===chunks.length-1){
        y-=8;
        c+=`BT /F1 9 Tf 0.2 0.25 0.22 rg 385 ${y} Td (Subtotal:) Tj ET\n`;
        c+=`BT /F2 9 Tf 0.1 0.2 0.15 rg 485 ${y} Td (${pdfEsc(pdfMoney(subtotal))}) Tj ET\n`;
        y-=16;
        c+=`BT /F1 9 Tf 0.2 0.25 0.22 rg 385 ${y} Td (Descontos:) Tj ET\n`;
        c+=`BT /F2 9 Tf 0.7 0.15 0.15 rg 485 ${y} Td (${pdfEsc(pdfMoney(discount))}) Tj ET\n`;
        y-=22;
        c+=`0.04 0.43 0.27 rg 365 ${y-8} 188 28 re f\n`;
        c+=`BT /F2 12 Tf 1 1 1 rg 380 ${y+1} Td (TOTAL: ${pdfEsc(pdfMoney(total))}) Tj ET\n`;
        y-=42;
        if(obs){
          c+=`BT /F2 9 Tf 0.04 0.43 0.27 rg 42 ${y} Td (OBSERVACOES) Tj ET\n`;
          y-=15;
          const text=pdfTruncate(obs,95);
          c+=`BT /F1 8.5 Tf 0.2 0.25 0.22 rg 42 ${y} Td (${pdfEsc(text)}) Tj ET\n`;
        }
      }
    }else{
      let y=755;
      c+=`BT /F2 11 Tf 0.04 0.43 0.27 rg 42 ${y} Td (CONTINUACAO DOS PRODUTOS) Tj ET\n`;
      y-=24;
      chunk.forEach(item=>{
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 48 ${y} Td (${pdfEsc(pdfTruncate(item.name,38))}) Tj ET\n`;
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 315 ${y} Td (${pdfEsc(qtyLabel(item.qty,item.unit))}) Tj ET\n`;
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 355 ${y} Td (${pdfEsc(pdfMoney(item.price))}) Tj ET\n`;
        c+=`BT /F1 8.5 Tf 0.12 0.18 0.15 rg 490 ${y} Td (${pdfEsc(pdfMoney(item.total))}) Tj ET\n`;
        c+=`0.9 0.93 0.91 RG 42 ${y-6} m 553 ${y-6} l S\n`;
        y-=24;
      });
      if(pageIndex===chunks.length-1){
        y-=15;
        c+=`0.04 0.43 0.27 rg 365 ${y-8} 188 28 re f\n`;
        c+=`BT /F2 12 Tf 1 1 1 rg 380 ${y+1} Td (TOTAL: ${pdfEsc(pdfMoney(total))}) Tj ET\n`;
      }
    }

    c+=`BT /F1 7.5 Tf 0.4 0.5 0.44 rg 42 24 Td (Documento gerado pelo AgroGestao D Chacara - Pagina ${pageIndex+1}/${chunks.length}) Tj ET\n`;
    pages.push(c);
  });

  const blob=makeSimplePdf(pages);
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=`orcamento_${budgetId}_${today()}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),1500);
  toast('Orçamento em PDF gerado com sucesso.');
}
function printSaleReceipt(sale){
  if(!sale)return toast('Nenhuma venda disponível para imprimir.');
  const s={...blank.settings,...(data.settings||{})};
  const client=data.clients.find(c=>c.id===sale.clientId);
  const lines=(sale.lines||[]);
  const subtotal=lines.reduce((a,x)=>a+Number(x.qty||0)*Number(x.price||0),0);
  const discount=lines.reduce((a,x)=>a+Number(x.discount||0),0);
  const total=Number(sale.total||Math.max(0,subtotal-discount));
  const win=window.open('','_blank','width=820,height=900');
  if(!win)return toast('O navegador bloqueou a janela de impressão.');
  const itemRows=lines.map(x=>`<tr><td><strong>${esc(x.name||'Produto')}</strong><small>${esc(x.productId||'')}</small></td><td>${esc(qtyLabel(x.qty,x.unit||'un'))}</td><td>${money(x.price||0)}</td><td>${Number(x.discount||0)>0?money(x.discount):'-'}</td><td>${money((Number(x.qty||0)*Number(x.price||0))-Number(x.discount||0))}</td></tr>`).join('');
  win.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Comprovante de venda</title><style>
  *{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#17251e;margin:0;background:#f2f4f1}.paper{width:760px;margin:24px auto;background:#fff;padding:28px 34px;border:1px solid #d8e1da;border-radius:16px}.head{display:flex;justify-content:space-between;gap:20px;border-bottom:3px solid #087649;padding-bottom:16px}.brand h1{margin:0;color:#075f3c;font-size:25px}.brand p,.meta p{margin:4px 0;font-size:12px;color:#58695f}.meta{text-align:right}.title{margin:22px 0 8px;font-size:20px}.client{display:grid;grid-template-columns:1fr 1fr;gap:8px 20px;padding:12px;background:#f4f8f5;border-radius:10px;font-size:12px}.client strong{display:block;font-size:10px;text-transform:uppercase;color:#718078;margin-bottom:3px}table{width:100%;border-collapse:collapse;margin-top:18px}th{background:#eaf4ed;color:#1b4b34;text-align:left;font-size:10px;padding:9px}td{font-size:11px;padding:10px 9px;border-bottom:1px solid #e5e9e6}td small{display:block;color:#849087;margin-top:3px}.totals{width:320px;margin:18px 0 0 auto}.totals div{display:flex;justify-content:space-between;padding:6px 0;font-size:12px}.totals .final{font-size:18px;font-weight:800;color:#087649;border-top:2px solid #dbe8df;margin-top:4px;padding-top:10px}.foot{margin-top:24px;padding-top:14px;border-top:1px dashed #cfd8d2;text-align:center;font-size:10px;color:#6f7d75}.print{display:block;margin:16px auto 0;border:0;background:#087649;color:#fff;padding:11px 18px;border-radius:9px;font-weight:700}@media print{body{background:#fff}.paper{margin:0;width:100%;border:0;border-radius:0}.print{display:none}}</style></head><body><div class="paper">
  <div class="head"><div class="brand"><h1>${esc(s.store||'D Chácara Empório')}</h1><p>CNPJ: ${esc(s.cnpj||'-')}</p><p>${esc(s.email||'')} ${s.phone?' • '+esc(s.phone):''}</p><p>${esc(s.address||'')} ${s.city?' - '+esc(s.city):''}${s.state?'/'+esc(s.state):''}</p></div><div class="meta"><strong>COMPROVANTE DE VENDA</strong><p>Venda: ${esc(sale.id||'-')}</p><p>${esc(pdfDateTime(sale.date))}</p><p>Vendedor: ${esc(sale.seller||'-')}</p></div></div>
  <h2 class="title">Dados da venda</h2>
  <div class="client"><div><strong>Cliente</strong>${esc(client?.name||sale.client||'Venda sem cliente')}</div><div><strong>CPF/CNPJ</strong>${esc(client?.document||'-')}</div><div><strong>Telefone</strong>${esc(client?.phone||'-')}</div><div><strong>Pagamento</strong>${esc(salePaymentLabel(sale))}</div></div>
  <table><thead><tr><th>Produto</th><th>Qtd.</th><th>Unit.</th><th>Desc.</th><th>Total</th></tr></thead><tbody>${itemRows||'<tr><td colspan="5">Itens não disponíveis.</td></tr>'}</tbody></table>
  <div class="totals"><div><span>Subtotal</span><b>${money(subtotal)}</b></div><div><span>Descontos</span><b>${money(discount)}</b></div><div class="final"><span>Total</span><span>${money(total)}</span></div></div>
  ${sale.obs?`<p style="font-size:11px;margin-top:18px"><strong>Observações:</strong> ${esc(sale.obs)}</p>`:''}
  <div class="foot">Obrigado pela preferência. Este comprovante foi gerado pelo AgroGestão D Chácara.</div>
  <button class="print" onclick="window.print()">Imprimir comprovante</button>
  </div><script>window.onload=()=>setTimeout(()=>window.print(),250)<\/script></body></html>`);
  win.document.close();
}

function renderVendas(){
  const saleSettings={...blank.settings,...(data.settings||{})};
  const paymentDefs=[
    saleSettings.payPix!==false&&{name:'PIX',icon:'check',desc:'Aprovação imediata'},
    saleSettings.payCard!==false&&{name:'Cartão',icon:'credit',desc:'Crédito ou débito'},
    saleSettings.payCash!==false&&{name:'Dinheiro',icon:'wallet',desc:'Registro manual'},
    saleSettings.payBoleto!==false&&{name:'Boleto',icon:'report',desc:'Compensação bancária'},
    saleSettings.payFiado!==false&&{name:'Fiado',icon:'users',desc:'Cria conta a receber'}
  ].filter(Boolean);
  let cart=[];
  let selectedClient='';
  let payment=paymentDefs[0]?.name||'';
  let cardType='Crédito';
  let quickSaleMode='package';
  const productsAvailable=()=>data.products.filter(p=>Number(p.stock||0)>0||(productHasFraction(p)&&Number(p.fractionStock||0)>0));
  const findProduct=(term)=>{term=String(term||'').trim().toLowerCase();if(!term)return null;const list=productsAvailable();const exact=list.find(p=>String(p.code||'').toLowerCase()===term)||list.find(p=>String(p.name||'').toLowerCase()===term);const matches=list.filter(p=>String(p.name||'').toLowerCase().includes(term));return exact||(matches.length===1?matches[0]:null)};
  const productOptions=()=>productsAvailable().map(p=>`<option value="${esc(p.name)}"></option>`).join('');
  const subtotal=()=>cart.reduce((s,x)=>s+Number(x.qty||0)*Number(x.price||0),0);
  const discounts=()=>cart.reduce((s,x)=>s+Number(x.discount||0),0);
  const grandTotal=()=>Math.max(0,subtotal()-discounts());
  const discountDisplay=x=>x.discountMode==='percent'?Number(x.discountPercent||0):Number(x.discount||0);
  const updateTotals=()=>{ $('#pdvSubtotal').textContent=money(subtotal());$('#pdvDiscount').textContent='- '+money(discounts());$('#pdvTotal').textContent=money(grandTotal());const received=Number($('#received')?.value||0);if($('#pdvChange'))$('#pdvChange').textContent=money(Math.max(0,received-grandTotal())); };
  const salesToday=()=>data.sales.filter(s=>(s.date||'').slice(0,10)===today());
  const draw=()=>{
    cart.forEach(x=>{if(x.discountMode==='percent')x.discount=Number((x.qty*x.price*Math.min(100,Math.max(0,Number(x.discountPercent||0)))/100).toFixed(2));else x.discount=Math.min(x.qty*x.price,Math.max(0,Number(x.discount||0)));});
    const rows=cart.map((x,i)=>`<tr><td><div class="product-sale-cell">${x.photo?`<img class="thumb sale-photo" src="${x.photo}">`:`<span class="sale-thumb-fallback">${ic('box')}</span>`}<div><strong>${esc(x.name)}</strong><small>${esc(x.code||x.id)}</small></div></div></td><td class="${Number(x.available)<=10?'txt-warn':'txt-ok'}">${qtyLabel(x.available,x.unit||productUnit(x))}</td><td><div class="qty kg-qty"><button data-dec="${i}" title="Diminuir">−</button><div class="qty-input-wrap"><input class="qty-value" data-cart-qty="${i}" type="number" min="${isFractionalUnit(x.unit||productUnit(x))?'0.001':'1'}" step="${isFractionalUnit(x.unit||productUnit(x))?'0.001':'1'}" value="${x.qty}"><span class="qty-unit">${esc(x.unit||productUnit(x))}</span></div><button data-inc="${i}" title="Aumentar">+</button></div></td><td><input class="mini-input" data-price="${i}" type="number" min="0" step="0.01" value="${x.price}"></td><td><div class="pdv-discount-editor"><input aria-label="Valor do desconto" data-discount="${i}" type="number" inputmode="decimal" min="0" step="0.01" value="${discountDisplay(x)}"><select aria-label="Tipo de desconto" data-discount-mode="${i}"><option value="amount" ${x.discountMode!=='percent'?'selected':''}>R$</option><option value="percent" ${x.discountMode==='percent'?'selected':''}>%</option></select></div></td><td><strong>${money((x.qty*x.price)-Number(x.discount||0))}</strong></td><td><button class="icon-btn danger" data-rm="${i}">${ic('trash')}</button></td></tr>`).join('');
    $('#pdvCart').innerHTML=cart.length?`<div class="table-wrap sales-table-wrap"><table class="table sales-table"><thead><tr><th>Produto</th><th>Estoque</th><th>Quantidade</th><th>Valor unit.</th><th>Desconto</th><th>Total</th><th>Ações</th></tr></thead><tbody>${rows}</tbody></table></div>`:`<div class="pdv-empty-cart">${ic('cart')}<strong>Carrinho vazio</strong></div>`;
    const itemCount=cart.reduce((s,x)=>s+Number(x.qty||0),0);
    $('#pdvItemCount').textContent=`${cart.length} produto${cart.length===1?'':'s'}`;
    $('#summaryItemCount').textContent=`Subtotal (${cart.length} produto${cart.length===1?'':'s'})`;
    $('#pdvSubtotal').textContent=money(subtotal());
    $('#pdvDiscount').textContent='- '+money(discounts());
    $('#pdvTotal').textContent=money(grandTotal());
    const received=Number($('#received')?.value||0);
    if($('#pdvChange'))$('#pdvChange').textContent=money(Math.max(0,received-grandTotal()));
    if($('#clientSelected'))$('#clientSelected').innerHTML=selectedClient?`<div class="selected-client compact"><div class="selected-client-icon">${ic('users')}</div><div><strong>${esc(clientName(selectedClient))}</strong><small>Cliente selecionado para esta venda</small></div><button class="icon-btn" id="clearSaleClient">${ic('x')}</button></div>`:'';
    if($('#clearSaleClient'))$('#clearSaleClient').onclick=()=>{selectedClient='';$('#clientSelect').value='';draw()};
    $$('#pdvCart [data-rm]').forEach(b=>b.onclick=()=>{cart.splice(Number(b.dataset.rm),1);draw()});
    $$('#pdvCart [data-inc]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.inc),item=cart[i];const step=isFractionalUnit(item.unit)?0.1:1;const desired=Number((item.qty+step).toFixed(3));const apply=()=>{const p=data.products.find(x=>x.id===item.id);const choice=productSaleUnits(p).find(x=>x.mode===item.stockMode);item.available=choice?.available??item.available;if(desired<=item.available+1e-9){item.qty=desired;draw()}};if(item.stockMode==='fraction'&&desired>item.available+1e-9){requestOpenPackagesForSale(item.id,desired,apply);return}apply()});
    $$('#pdvCart [data-dec]').forEach(b=>b.onclick=()=>{const i=Number(b.dataset.dec);const step=isFractionalUnit(cart[i].unit)?0.1:1;const min=isFractionalUnit(cart[i].unit)?0.001:1;if(cart[i].qty-step>=min-1e-9)cart[i].qty=Number((cart[i].qty-step).toFixed(3));draw()});
    $$('#pdvCart [data-cart-qty]').forEach(el=>el.onchange=()=>{
      const i=Number(el.dataset.cartQty),item=cart[i],min=isFractionalUnit(item.unit)?0.001:1;
      const q=Number(Math.max(min,Number(el.value||min)).toFixed(3));
      const apply=()=>{const p=data.products.find(x=>x.id===item.id);const choice=productSaleUnits(p).find(x=>x.mode===item.stockMode);item.available=choice?.available??item.available;if(q>Number(item.available||0)+1e-9){toast('Quantidade maior que o estoque disponível.');el.value=item.qty;return}item.qty=q;draw()};
      if(item.stockMode==='fraction'&&q>Number(item.available||0)+1e-9){el.value=item.qty;requestOpenPackagesForSale(item.id,q,apply);return}
      apply();
    });
    const refreshLine=(i)=>{const x=cart[i];const gross=Number(x.qty||0)*Number(x.price||0);if(x.discountMode==='percent'){x.discountPercent=Math.min(100,Math.max(0,Number(x.discountPercent||0)));x.discount=Number((gross*x.discountPercent/100).toFixed(2));}else{x.discount=Math.min(gross,Math.max(0,Number(x.discount||0)));}const tr=$$('#pdvCart tbody tr')[i];if(tr){const cells=tr.querySelectorAll('td');if(cells[5])cells[5].querySelector('strong').textContent=money(Math.max(0,gross-x.discount));}updateTotals();};
    $$('#pdvCart [data-price]').forEach(el=>el.oninput=()=>{const i=Number(el.dataset.price);cart[i].price=Math.max(0,Number(el.value||0));refreshLine(i)});
    $$('#pdvCart [data-discount]').forEach(el=>el.oninput=()=>{const i=Number(el.dataset.discount),x=cart[i];if(x.discountMode==='percent')x.discountPercent=Number(el.value||0);else x.discount=Number(el.value||0);refreshLine(i)});
    $$('#pdvCart [data-discount-mode]').forEach(el=>el.onchange=()=>{const i=Number(el.dataset.discountMode),x=cart[i],gross=Number(x.qty||0)*Number(x.price||0);x.discountMode=el.value;x.discountPercent=x.discountMode==='percent'&&gross?Number((Number(x.discount||0)/gross*100).toFixed(2)):0;const field=$(`[data-discount=\"${i}\"]`);if(field)field.value=discountDisplay(x);refreshLine(i)});
    $$('.pdv-pay').forEach(b=>{b.classList.toggle('active',b.dataset.pay===payment);b.onclick=()=>{payment=b.dataset.pay;draw()}});
    const cardBox=$('#cardTypeBox'),fiadoBox=$('#fiadoBox'),receivedRow=$('#receivedRow');
    if(cardBox)cardBox.hidden=payment!=='Cartão';
    if(fiadoBox)fiadoBox.hidden=payment!=='Fiado';
    if(receivedRow)receivedRow.hidden=payment==='Fiado';
    if($('#cashShortcuts'))$('#cashShortcuts').hidden=payment!=='Dinheiro';
    if($('#cardType'))$('#cardType').value=cardType;
  };
  const addProduct=()=>{
    const p=findProduct($('#productSearch').value);
    if(!p)return toast('Selecione um produto da lista ou informe o código exato.');
    const initialChoices=productSaleUnits(p);
    const initialChoice=initialChoices.find(x=>x.mode===quickSaleMode)||initialChoices[0];
    const mode=initialChoice.mode;
    const minQty=isFractionalUnit(initialChoice.unit)?0.001:1;
    const qty=Math.max(minQty,Number($('#quickQty').value||minQty));
    const key=`${p.id}:${mode}`;
    const current=cart.find(x=>x.cartKey===key),already=current?current.qty:0;
    const desired=already+qty;
    const commit=()=>{
      const choice=productSaleUnits(p).find(x=>x.mode===mode)||productSaleUnits(p)[0];
      if(desired>Number(choice.available||0)+1e-9)return toast(`Quantidade maior que o estoque disponível (${qtyLabel(choice.available,choice.unit)}).`);
      if(current){current.qty=Number(desired.toFixed(3));current.available=choice.available;}
      else cart.push({...p,cartKey:key,stockMode:choice.mode,unit:choice.unit,available:choice.available,qty:Number(qty.toFixed(3)),price:choice.price,discount:0,discountMode:'amount',discountPercent:0});
      $('#productSearch').value='';$('#quickQty').value=1;quickSaleMode='package';draw();syncQuickUnit();if(matchMedia('(pointer: fine)').matches)$('#productSearch').focus();suggestionBox.hidden=true;
    };
    if(mode==='fraction'&&desired>Number(initialChoice.available||0)+1e-9){requestOpenPackagesForSale(p.id,desired,commit);return}
    commit();
  };
  $('#page').innerHTML=`<div class="pdv-layout"><section class="pdv-main">
  <div class="pdv-welcome-strip"><div class="pdv-welcome-icon">${ic('cart')}</div><div><span>PAINEL DE ATENDIMENTO</span><h2>Caixa & Vendas</h2><p>Atendimento rápido, controle de estoque e pagamento em um só lugar.</p></div><div class="pdv-welcome-status">F2 Buscar · F4 Finalizar · Esc Fechar busca</div></div>
  <div class="card pdv-toolbar-card">
    <div class="pdv-toolbar-title"><div class="pdv-icon-title">${ic('cart')}</div><div><h2>01 · Nova venda</h2><p>Selecione os produtos, confira os valores e finalize o atendimento.</p></div></div>
    <div class="pdv-movement-date"><label for="saleDate">Data da venda</label><input id="saleDate" type="date" value="${today()}" max="${today()}" required><small>Selecione a data em que a venda aconteceu.</small></div><div class="pdv-product-line">
      <label class="pdv-product-field"><span>Produto</span><div class="pdv-search pdv-search-custom"><i>${ic('report')}</i><input id="productSearch" autocomplete="off" placeholder="Buscar produto ou código de barras (F2)"></div><div id="productSuggestions" class="product-suggestions" hidden></div></label>
      <div class="pdv-quick-qty"><span>Quantidade / forma de venda</span><div class="pdv-qty-control"><input id="quickQty" aria-label="Quantidade" type="number" min="0.001" step="0.001" value="1"><select id="quickSaleUnit" aria-label="Forma de venda" class="pdv-unit-select"><option value="package">un</option></select></div><div id="quickUnitInfo" class="pdv-unit-info"></div><div id="quickFractionShortcuts" class="pdv-fraction-shortcuts" hidden><button type="button" data-fraction-qty="0.25">250 g</button><button type="button" data-fraction-qty="0.5">500 g</button><button type="button" data-fraction-qty="1">1 kg</button><button type="button" data-fraction-qty="2">2 kg</button></div></div>
      <button id="addProductBtn" class="pdv-launch-product">${ic('plus')}Lançar produto</button>
    </div>
    <div class="pdv-customer-row">
      <label><span>${ic('users')} Cliente</span><select id="clientSelect"><option value="">Venda sem cliente</option>${data.clients.map(c=>`<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
      <a href="clientes.html" class="pdv-new-client">${ic('plus')} Novo cliente</a>
      <label class="pdv-seller"><span>${ic('users')} Vendedor</span><input id="seller" value="${esc(saleSettings.defaultSeller||'Luiz Silva')}"></label>
    </div><div id="clientSelected"></div>
  </div>

  <div class="card pdv-items"><div class="pdv-section-head"><div><h2>${ic('tray')} 02 · Carrinho de compras</h2><span id="pdvItemCount">0 produtos</span></div><div><button id="clearCart" class="pdv-btn subtle danger">${ic('trash')} Limpar carrinho</button></div></div><div id="pdvCart"></div><div class="pdv-note-row pdv-note-row-clean"><label><span>${ic('report')} Observações</span><input id="saleObs" placeholder="Informações adicionais sobre a venda..."></label></div></div>

  </section>
  <aside class="pdv-side">
    <div class="card pdv-summary"><div class="pdv-side-title">${ic('chart')} <h2>Resumo da venda</h2></div><div class="pdv-summary-row"><span id="summaryItemCount">Subtotal (0 itens)</span><b id="pdvSubtotal">R$ 0,00</b></div><div class="pdv-summary-row red"><span>Descontos</span><b id="pdvDiscount">- R$ 0,00</b></div><div class="pdv-summary-total"><span>Total final</span><strong id="pdvTotal">R$ 0,00</strong></div>  <div class="pdv-payment"><div class="pdv-section-head"><div><h2>${ic('wallet')} Forma de pagamento</h2></div></div>
    <div class="pdv-pay-grid ${paymentDefs.length>=5?'pdv-pay-grid-five':''}">
      ${paymentDefs.map((p,i)=>`<button class="pdv-pay ${i===0?'active':''} ${p.name==='Fiado'?'fiado':''}" data-pay="${p.name}"><span>${ic(p.icon)}</span><b>${p.name}</b><small>${p.desc}</small></button>`).join('')||'<div class="small-empty">Nenhuma forma de pagamento habilitada. Ative uma opção em Configurações.</div>'}
    </div>
    <div class="pdv-payment-options">
      <label id="cardTypeBox" class="pdv-card-type" hidden><span>Tipo do cartão</span><select id="cardType"><option>Crédito</option><option>Débito</option></select></label>
      <div id="fiadoBox" class="pdv-fiado-box" hidden><div>${ic('users')}<div><strong>Venda fiada</strong><small>É obrigatório selecionar um cliente cadastrado.</small></div></div><label><span>Vencimento</span><input id="fiadoDue" type="date" value="${dueFromDate(today(),Math.max(1,Number(saleSettings.defaultFiadoDays||30)))}"></label></div>
    </div>
    <div class="pdv-received-row" id="receivedRow"><label><span>Valor recebido</span><input id="received" type="number" min="0" step="0.01" value="0"></label><div class="pdv-change"><span>Troco</span><strong id="pdvChange">R$ 0,00</strong></div></div>
    <div class="pdv-cash-shortcuts" id="cashShortcuts"><button type="button" data-cash="exact">Valor exato</button>${[20,50,100].map(n=>`<button type="button" data-cash="${n}">R$ ${n}</button>`).join('')}</div>
  </div>
<button id="finishSale" class="pdv-finish">${ic('check')} Finalizar venda <kbd>F4</kbd></button><button id="saveBudget" class="pdv-side-action">${ic('report')} Salvar orçamento</button><button id="printReceipt" class="pdv-side-action">${ic('report')} Imprimir comprovante</button></div>
  </aside></div><details class="pdv-history" open><summary>Histórico e movimentações</summary><div class="pdv-secondary">
    <div class="card pdv-today"><div class="pdv-side-title small">${ic('chart')} <h2>Vendas de hoje</h2></div><div class="pdv-today-grid"><div><strong id="todayRevenue">${money(salesToday().reduce((s,x)=>s+Number(x.total||0),0))}</strong><small>Faturamento</small></div><div><strong id="todayCount">${salesToday().length}</strong><small>Vendas realizadas</small></div></div></div>
    <div class="card pdv-recent"><div class="pdv-side-title small">${ic('report')} <h2>Histórico de vendas</h2></div><div class="form-grid"><label>De<input type="date" id="histStart" value="${today()}"></label><label>Até<input type="date" id="histEnd" value="${today()}"></label><label>Buscar<input type="search" id="histSearch" placeholder="Cliente ou produto..." value=""></label><button class="btn outline" id="histNew">Adicionar venda na data</button></div><div class="pp-presets hist-presets"><button type="button" class="pp-preset" data-hist-preset="today">Hoje</button><button type="button" class="pp-preset" data-hist-preset="7">Últimos 7 dias</button><button type="button" class="pp-preset" data-hist-preset="30">Últimos 30 dias</button><button type="button" class="pp-preset" data-hist-preset="all">Todo o período</button></div><p id="histSummary"></p><div class="pdv-recent-wrap"><table><thead><tr><th>Data</th><th>Cliente</th><th>Itens</th><th>Total</th><th>Pgto.</th><th>Ações</th></tr></thead><tbody id="histRows"><tr><td colspan="6">Nenhuma venda ainda.</td></tr></tbody></table></div></div>
  </div></details>`;
  const history=renderVendas.history||(renderVendas.history={start:today(),end:today(),search:''});
  $('#histStart').value=history.start;$('#histEnd').value=history.end;if($('#histSearch'))$('#histSearch').value=history.search||'';
  const drawHistory=()=>{history.start=$('#histStart').value;history.end=$('#histEnd').value;const term=(history.search||'').trim().toLowerCase();const rows=data.sales.filter(x=>{const d=String(x.date||'').slice(0,10);if((history.start&&d<history.start)||(history.end&&d>history.end))return false;if(term){const hay=`${x.client||''} ${(x.lines||[]).map(l=>l.name||'').join(' ')}`.toLowerCase();if(!hay.includes(term))return false}return true}).sort((a,b)=>String(b.date).localeCompare(String(a.date)));$('#histSummary').textContent=`${rows.length} venda(s) · ${money(rows.reduce((a,x)=>a+Number(x.total||0),0))}`;$('#histRows').innerHTML=rows.map(x=>`<tr><td>${esc(dateBR(String(x.date).slice(0,10)))}</td><td>${esc(x.client||'Sem cliente')}<small style="display:block">${esc((x.lines||[]).map(l=>`${l.qty} ${l.unit||''} ${l.name}`).join(', '))}</small></td><td>${x.items||0}</td><td>${money(x.total)}</td><td>${esc(x.payment)}</td><td><button class="btn outline" data-history-edit="${esc(x.id)}">Editar</button> <button class="btn outline" data-history-delete="${esc(x.id)}">Excluir</button> <button class="btn outline" data-history-print="${esc(x.id)}">Comprovante</button></td></tr>`).join('')||'<tr><td colspan="6">Nenhuma venda no período.</td></tr>';$$('[data-history-edit]').forEach(b=>b.onclick=()=>{if(cart.length&&!confirm('Descartar carrinho em andamento?'))return;editSaleModal(b.dataset.historyEdit)});$$('[data-history-delete]').forEach(b=>b.onclick=()=>{if(cart.length)return toast('Finalize ou limpe o carrinho antes de excluir.');deleteSaleRecord(b.dataset.historyDelete)});$$('[data-history-print]').forEach(b=>b.onclick=()=>printSaleReceipt(data.sales.find(x=>x.id===b.dataset.historyPrint)));};
  $('#histStart').onchange=drawHistory;$('#histEnd').onchange=drawHistory;const histSearchEl=$('#histSearch');if(histSearchEl)histSearchEl.oninput=()=>{history.search=histSearchEl.value;drawHistory()};$$('[data-hist-preset]').forEach(b=>b.onclick=()=>{const p=b.dataset.histPreset;if(p==='all'){history.start='';history.end='';}else if(p==='today'){history.start=today();history.end=today();}else{const n=Number(p);const s=new Date();s.setDate(s.getDate()-(n-1));history.start=isoDay(s);history.end=today();}$$('#histStart').value=history.start;$('#histEnd').value=history.end;$$('[data-hist-preset]').forEach(x=>x.classList.toggle('active',x===b));drawHistory()});$('#histNew').onclick=()=>{if(validMovementDate(history.start)){$('#saleDate').value=history.start;$('#saleDate').dispatchEvent(new Event('change'));$('#productSearch').scrollIntoView({behavior:'smooth'});$('#productSearch').focus()}else toast('Selecione uma data válida.');};drawHistory();
  $('#addProductBtn').onclick=addProduct;
  const syncQuickUnit=()=>{
    const p=findProduct($('#productSearch').value),sel=$('#quickSaleUnit'),info=$('#quickUnitInfo'),shortcuts=$('#quickFractionShortcuts');
    if(!p){sel.innerHTML='<option value="package">Embalagem (un)</option>';info.textContent='Selecione um produto para ver preço e estoque.';shortcuts.hidden=true;quickSaleMode='package';return;}
    const choices=productSaleUnits(p);sel.innerHTML=choices.map(c=>`<option value="${c.mode}">${c.mode==='fraction'?`Fracionado (${esc(c.unit)})`:`Embalagem (${esc(c.unit)})`}</option>`).join('');
    const c=choices.find(x=>x.mode===quickSaleMode)||choices.find(x=>x.available>0)||choices[0];quickSaleMode=c.mode;sel.value=c.mode;
    $('#quickQty').step=isFractionalUnit(c.unit)?'0.001':'1';$('#quickQty').min=isFractionalUnit(c.unit)?'0.001':'1';$('#quickQty').value=isFractionalUnit(c.unit)?'0.5':'1';
    info.innerHTML=`<span class="pdv-unit-price">${money(c.price)} / ${esc(c.unit)}</span><span>Disponível: ${esc(qtyLabel(c.available,c.unit))}</span>`;
    const isKg=c.mode==='fraction'&&c.unit==='kg';shortcuts.hidden=!isKg;
  };
  $$('#quickFractionShortcuts [data-fraction-qty]').forEach(b=>b.onclick=()=>{if(quickSaleMode!=='fraction')return;$('#quickQty').value=b.dataset.fractionQty;$$('#quickFractionShortcuts button').forEach(n=>n.classList.toggle('active',n===b));});

  const suggestionBox=$('#productSuggestions');
  const renderProductSuggestions=()=>{
    const term=$('#productSearch').value.trim().toLowerCase();
    const matches=productsAvailable().filter(p=>{
      if(!term)return true;
      return String(p.name||'').toLowerCase().includes(term)||
             String(p.code||'').toLowerCase().includes(term)||
             String(p.brand||'').toLowerCase().includes(term);
    }).slice(0,7);

    suggestionBox.innerHTML=matches.length?matches.map(p=>`
      <button type="button" class="product-suggestion" data-product-pick="${p.id}">
        ${p.photo?`<img src="${p.photo}" alt="">`:`<span class="product-suggestion-icon">${ic('box')}</span>`}
        <span class="product-suggestion-main"><strong>${esc(p.name)}</strong><small>${esc(p.code||p.id)}${p.brand?' • '+esc(p.brand):''}</small></span>
        <span class="product-suggestion-meta"><b>${money(p.price)} / ${esc(productUnit(p))}</b><small>Estoque: ${esc(productStockSummary(p))}</small></span>
      </button>`).join(''):'<div class="product-suggestion-empty">Nenhum produto encontrado.</div>';
    suggestionBox.hidden=false;

    $$('[data-product-pick]').forEach(btn=>btn.onmousedown=e=>{
      e.preventDefault();
      const p=data.products.find(x=>x.id===btn.dataset.productPick);
      if(!p)return;
      $('#productSearch').value=p.name;
      quickSaleMode='package';
      syncQuickUnit();
      suggestionBox.hidden=true;
    });
  };

  $('#quickSaleUnit').addEventListener('change',e=>{quickSaleMode=e.target.value;syncQuickUnit()});
  $('#productSearch').addEventListener('focus',renderProductSuggestions);
  $('#productSearch').addEventListener('input',()=>{syncQuickUnit();renderProductSuggestions()});
  $('#productSearch').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();suggestionBox.hidden=true;addProduct()}if(e.key==='Escape')suggestionBox.hidden=true;});
  $('#productSearch').addEventListener('blur',()=>setTimeout(()=>suggestionBox.hidden=true,120));
  $('#clientSelect').onchange=e=>{selectedClient=e.target.value;draw()};
  $('#received').oninput=updateTotals;
  $$('[data-cash]').forEach(btn=>btn.onclick=()=>{ $('#received').value=btn.dataset.cash==='exact'?grandTotal().toFixed(2):btn.dataset.cash;updateTotals(); });
  document.onkeydown=e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||$('#modal')?.classList.contains('show'))return;
    if(e.key==='F2'){e.preventDefault();$('#productSearch').focus();$('#productSearch').select();}
    if(e.key==='F4'){e.preventDefault();$('#finishSale').click();}
    if(e.key==='Escape'&&!suggestionBox.hidden){suggestionBox.hidden=true;$('#productSearch').blur();}
  };
  $('#cardType').onchange=e=>{cardType=e.target.value};
  $('#clearCart').onclick=()=>{if(cart.length&&confirm('Limpar todos os itens do carrinho?')){cart=[];draw()}};
  $('#saveBudget').onclick=()=>downloadBudgetPdf(cart,selectedClient,$('#saleObs').value.trim());
  $('#printReceipt').onclick=()=>{const preferred=sessionStorage.getItem('dchacara_last_sale_id');const sale=(preferred&&data.sales.find(s=>s.id===preferred))||data.sales[data.sales.length-1];if(!sale)return toast('Finalize uma venda antes de imprimir o comprovante.');printSaleReceipt(sale);};
  $('#saleDate').onchange=()=>{if(validMovementDate($('#saleDate').value))$('#fiadoDue').value=dueFromDate($('#saleDate').value,Math.max(1,Number(saleSettings.defaultFiadoDays||30)));};
  $('#finishSale').onclick=async()=>{
    const finishBtn=$('#finishSale');
    if(finishBtn?.disabled)return;
    if(!validMovementDate($('#saleDate').value))return toast('Informe uma data de venda válida, até hoje.');
    if(!cart.length)return toast('Adicione pelo menos um produto.');
    if(!paymentDefs.length||!payment)return toast('Ative uma forma de pagamento em Configurações antes de finalizar a venda.');
    if(payment==='Fiado'&&!selectedClient)return toast('Para vender fiado, selecione um cliente cadastrado.');
    if(payment==='Fiado'&&(!$('#fiadoDue').value||$('#fiadoDue').value<$('#saleDate').value))return toast('Informe o vencimento do fiado.');

    if(payment==='Dinheiro'&&Number($('#received').value||0)+0.005<grandTotal())return toast('Informe um valor recebido suficiente ou use Valor exato.');
    let snapshot=null;
    const oldHtml=finishBtn?.innerHTML||'';
    if(finishBtn){finishBtn.disabled=true;finishBtn.innerHTML=`${ic('clock')} Salvando venda...`;}

    try{
      if(!await prepareSaleCloud())return;
      if(!cart.length)return toast('Adicione pelo menos um produto.');
      if(cart.some(x=>!data.products.some(p=>p.id===x.id)))return toast('Um produto não existe mais no estoque. Revise o carrinho.');
      if(selectedClient&&!data.clients.some(c=>c.id===selectedClient))return toast('Cliente não encontrado nos dados atualizados.');
      if(payment==='Dinheiro'&&Number($('#received').value||0)+0.005<grandTotal())return toast('Informe um valor recebido suficiente.');
      if(payment==='Fiado'&&(!selectedClient||!$('#fiadoDue').value||$('#fiadoDue').value<$('#saleDate').value))return toast('Revise o cliente e o vencimento do fiado.');
      if(!validMovementDate($('#saleDate').value))return toast('Informe uma data válida.');
      if(!confirm(`Confirmar venda de ${money(grandTotal())} via ${payment}?`))return;
      snapshot=structuredClone(data);
      const stockLines=cart.map(x=>({productId:x.id,qty:x.qty,unit:x.unit,stockMode:x.stockMode}));
      const stockApplied=applySaleStock(stockLines);
      if(!stockApplied.ok){
        data=snapshot;
        saveLocalCache(false);
        toast(`Venda não concluída: estoque insuficiente para ${stockApplied.name}. Disponível: ${qtyLabel(stockApplied.available,stockApplied.unit)}.`);
        return;
      }

      const payLabel=payment==='Cartão'?`Cartão - ${cardType}`:payment;
      const sale={id:uid('VEN'),date:movementTimestamp($('#saleDate').value),registeredAt:now(),client:selectedClient?clientName(selectedClient):'',clientId:selectedClient,items:cart.reduce((s,x)=>s+x.qty,0),total:grandTotal(),payment:payLabel,paymentType:payment,cardType:payment==='Cartão'?cardType:'',obs:$('#saleObs').value,seller:$('#seller').value,financialStatus:payment==='Fiado'?'Em aberto':'Recebida',receivedAmount:payment==='Fiado'?0:grandTotal(),lines:cart.map(x=>{const p=data.products.find(prod=>prod.id===x.id)||x;const packageCost=Number(p.cost||0);const packageSize=Number(p.packageSize||0);const isFraction=(x.stockMode||'package')==='fraction';const unitCost=isFraction&&packageSize>0?packageCost/packageSize:packageCost;return {productId:x.id,name:x.name,qty:x.qty,unit:x.unit||productUnit(x),stockMode:x.stockMode||'package',price:x.price,discount:x.discount||0,photo:x.photo||'',unitCostSnapshot:unitCost,packageCostSnapshot:packageCost,packageSizeSnapshot:packageSize};})};
      data.sales.push(sale);
      if(payment==='Fiado'){
        const itemDesc=cart.map(x=>`${qtyLabel(x.qty,x.unit||productUnit(x))} de ${x.name}`).join(', ');
        data.debts.push({id:uid('FIA'),clientId:selectedClient,saleId:sale.id,description:`Venda fiada • ${itemDesc}`,value:sale.total,balance:sale.total,due:$('#fiadoDue').value,status:'Em aberto',createdAt:sale.date,registeredAt:now()});
      }

      const ok=await persistNow();
      if(!ok){
        if(!cloudConflict&&hasPending()&&localStorage.getItem(OWNER_KEY)===tabOwner){
          toast('Venda registrada localmente, sincronização pendente. Não lance novamente.');
          renderVendas();
        }else{
          data=snapshot;
          if(localStorage.getItem(OWNER_KEY)===tabOwner)saveLocalCache(false);
          toast('Venda não confirmada: confira o indicador de sincronização antes de tentar novamente.');
        }
        return;
      }

      sessionStorage.setItem('dchacara_last_sale_id',sale.id);
      toast(payment==='Fiado'?'Venda fiada salva com sucesso e conta criada em Fiados.':'Venda salva com sucesso.');
      setTimeout(()=>renderVendas(),350);
    }catch(err){
      console.error('Erro ao finalizar venda:',err);
      if(snapshot){data=snapshot;saveLocalCache();}
      toast('Venda não concluída: ocorreu um erro inesperado. Tente novamente.');
    }finally{
      if(finishBtn&&document.body.contains(finishBtn)){finishBtn.disabled=false;finishBtn.innerHTML=oldHtml;}
    }
  };
  $$('[data-print-sale]').forEach(b=>b.onclick=()=>printSaleReceipt(data.sales.find(s=>s.id===b.dataset.printSale)));
  
  $$('[data-delete-sale]').forEach(b=>b.onclick=()=>deleteSaleRecord(b.dataset.deleteSale));
  draw();
  if(matchMedia('(pointer: fine)').matches){$('#productSearch').focus({preventScroll:true});suggestionBox.hidden=true;}
}

function renderEstoque(){
  normalizeInventoryData();
  const state=renderEstoque.state||{search:'',status:'Todos',supplier:'Todos',category:'Todos',page:1};
  renderEstoque.state=state;
  const value=data.products.reduce((a,b)=>{const closed=Number(b.stock||0)*Number(b.cost||0);const open=productHasFraction(b)&&Number(b.packageSize||0)>0?(Number(b.fractionStock||0)/Number(b.packageSize||1))*Number(b.cost||0):0;return a+closed+open},0);
  const low=data.products.filter(p=>Number(p.stock||0)<=Number(p.min||0)).length;
  const categories=['Todos',...inventoryCategories()];
  const suppliers=['Todos',...inventorySuppliers()];
  const perPage=10;
  let filtered=data.products.filter(p=>{
    const term=state.search.trim().toLowerCase();
    const hit=!term||[p.name,p.code,p.brand,p.supplier,p.category].some(v=>String(v||'').toLowerCase().includes(term));
    const statusHit=state.status==='Todos'||inventoryStatus(p)===state.status;
    const supplierHit=state.supplier==='Todos'||sameName(p.supplier,state.supplier);
    const categoryHit=state.category==='Todos'||String(p.category||'')===state.category;
    return hit&&statusHit&&supplierHit&&categoryHit;
  });
  filtered=filtered.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'pt-BR'));
  const pages=Math.max(1,Math.ceil(filtered.length/perPage));
  if(state.page>pages)state.page=pages;
  const start=(state.page-1)*perPage;
  const view=filtered.slice(start,start+perPage);
  const pageButtons=Array.from({length:pages},(_,i)=>i+1).map(n=>`<button class="${n===state.page?'active':''}" data-stock-page="${n}">${n}</button>`).join('');
  const rows=view.map((p,idx)=>`<tr><td><div class="stock-check"></div></td><td>${esc(p.code||p.id)}</td><td><div class="stock-product-cell">${p.photo?`<img class="stock-thumb" src="${p.photo}" alt="${esc(p.name)}">`:`<div class="stock-thumb empty">${ic('camera')}</div>`}<div><strong>${esc(p.name)}</strong><small>${esc(p.description||p.brand||'Produto cadastrado')}</small></div></div></td><td><span class="stock-cat-badge ${inventoryTone(p.category)}">${esc(p.category||'Sem categoria')}</span></td><td>${esc(p.brand||'-')}</td><td class="stock-unit-cell"><span class="stock-unit-badge">${esc(productUnit(p))}</span></td><td class="stock-num-cell"><span class="${Number(p.stock||0)<=Number(p.min||0)?'stock-low':'stock-ok'}">${Number(p.stock||0).toLocaleString('pt-BR',{maximumFractionDigits:3})}</span>${productHasFraction(p)?`<small class="fraction-stock-note">+ ${qtyLabel(p.fractionStock,p.fractionUnit)} aberto</small>`:''}</td><td class="stock-num-cell"><span class="stock-min-value">${Number(p.min||0).toLocaleString('pt-BR',{maximumFractionDigits:3})}</span></td><td>${esc(p.supplier||'-')}</td><td class="stock-money-cell">${money(p.cost)}</td><td class="stock-money-cell">${money(p.price)}</td><td><span class="stock-status ${inventoryStatus(p)==='Baixo Estoque'?'low':'normal'}">${inventoryStatus(p)}</span></td><td><div class="stock-actions">${productHasFraction(p)?`<button class="stock-open-pack" data-open-package="${p.id}" title="Abrir embalagem: transfere 1 ${esc(productUnit(p))} para ${esc(p.fractionUnit)}">${ic('layers')}<span>Abrir</span></button>`:''}<button class="icon-btn" data-adjust-product="${p.id}" title="Ajuste de estoque">${ic('tray')}</button><button class="icon-btn" data-edit-product="${p.id}" title="Editar">${ic('edit')}</button><button class="icon-btn danger" data-del-product="${p.id}" title="Excluir">${ic('trash')}</button></div></td></tr>`).join('')||`<tr><td colspan="13"><div class="empty stock-empty-inline">Nenhum produto encontrado para os filtros selecionados.</div></td></tr>`;
  $('#page').innerHTML=`
  <div class="grid stock-kpis">
    <article class="card hover stock-stat-card"><div class="stock-stat-icon green">${ic('box')}</div><div class="stock-stat-copy"><small>Itens Cadastrados</small><strong>${data.products.length}</strong><div class="trend">${data.products.length?'+ cadastro(s) disponíveis':'Sem produtos cadastrados'}</div></div><div class="stock-stat-bars"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon amber">${ic('bell')}</div><div class="stock-stat-copy"><small>Produtos em Baixo Estoque</small><strong>${low}</strong><div class="trend ${low?'warn':'neutral'}">${low?'+ itens exigem reposição':'Sem alertas no estoque'}</div></div><div class="stock-stat-bars amber"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon emerald">${ic('wallet')}</div><div class="stock-stat-copy"><small>Valor do Estoque</small><strong>${money(value)}</strong><div class="trend">Baseado no custo dos itens</div></div><div class="stock-stat-bars green"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon rose">${ic('tray')}</div><div class="stock-stat-copy"><small>Movimentações Hoje</small><strong>${inventoryMovesToday()}</strong><div class="trend">Entradas, vendas e ajustes</div></div><div class="stock-stat-bars rose"></div></article>
  </div>
  <div class="card stock-category-card"><div class="stock-category-head"><strong>Filtrar por categoria</strong><button class="btn soft" id="manageCategoriesBtn">${ic('settings')}Gerenciar categorias</button></div><div class="stock-category-row">${categories.map(cat=>`<button class="stock-chip ${state.category===cat?'active':''}" data-stock-category="${esc(cat)}"><span>${esc(cat==='Todos'?`Todos (${data.products.length})`:`${cat} (${data.products.filter(p=>String(p.category||'')===cat).length})`)}</span></button>`).join('')}</div></div>
  <div class="card stock-toolbar-card">
    <div class="stock-toolbar-grid">
      <label class="stock-search"><span>${ic('report')}</span><input id="stockSearch" value="${esc(state.search)}" placeholder="Pesquisar por nome, código, marca ou fornecedor..."></label>
      <label class="stock-select"><small>Status</small><select id="stockStatus"><option ${state.status==='Todos'?'selected':''}>Todos</option><option ${state.status==='Normal'?'selected':''}>Normal</option><option ${state.status==='Baixo Estoque'?'selected':''}>Baixo Estoque</option></select></label>
      <label class="stock-select"><small>Fornecedor</small><select id="stockSupplier"><option ${state.supplier==='Todos'?'selected':''}>Todos</option>${suppliers.filter(s=>s!=='Todos').map(s=>`<option ${state.supplier===s?'selected':''}>${esc(s)}</option>`).join('')}</select></label>
      <div class="stock-toolbar-actions"><button class="btn primary" id="newProduct">${ic('plus')}Novo Produto</button><button class="btn outline" id="adjustStockBtn">${ic('tray')}Ajuste de Estoque</button><button class="btn outline" id="importStockBtn">${ic('download')}Importar</button></div>
    </div>
  </div>
  <div class="card stock-table-card">
    <div class="stock-table-head"><div><h2>Produtos (${filtered.length})</h2><p>Controle detalhado do estoque com busca, filtros e paginação.</p></div><button class="btn soft" id="exportStockBtn">${ic('download')}Exportar</button></div>
    <div class="table-wrap stock-table-wrap"><table class="table stock-table"><thead><tr><th></th><th>Código</th><th>Produto</th><th>Categoria</th><th>Marca</th><th class="th-center">Unid.</th><th class="th-number">Estoque Atual</th><th class="th-number">Estoque Mínimo</th><th>Fornecedor</th><th>Custo Unit.</th><th>Preço Venda</th><th>Status</th><th>Ações</th></tr></thead><tbody>${rows}</tbody></table></div>
    <div class="stock-pagination"><span>Exibindo ${filtered.length?start+1:0} a ${Math.min(start+perPage,filtered.length)} de ${filtered.length} produto(s)</span><div class="stock-page-buttons">${pageButtons}</div></div>
  </div>`;

  let stockSearchTimer=null;
  $('#stockSearch').oninput=e=>{
    state.search=e.target.value;
    state.page=1;
    clearTimeout(stockSearchTimer);
    const cursor=e.target.selectionStart;
    stockSearchTimer=setTimeout(()=>{
      renderEstoque();
      const input=$('#stockSearch');
      if(input){
        input.focus({preventScroll:true});
        const pos=Math.min(cursor??input.value.length,input.value.length);
        input.setSelectionRange(pos,pos);
      }
    },350);
  };
  $('#stockStatus').onchange=e=>{state.status=e.target.value;state.page=1;renderEstoque()};
  $('#stockSupplier').onchange=e=>{state.supplier=e.target.value;state.page=1;renderEstoque()};
  $('#newProduct').onclick=()=>productForm();
  $('#adjustStockBtn').onclick=()=>openInventoryAdjustment();
  $('#manageCategoriesBtn').onclick=()=>manageCategoriesModal();
  $('#importStockBtn').onclick=()=>openInventoryImport();
  $('#exportStockBtn').onclick=()=>exportInventoryCSV(filtered);
  $$('[data-stock-category]').forEach(btn=>btn.onclick=()=>{state.category=btn.dataset.stockCategory;state.page=1;renderEstoque()});
  $$('[data-stock-page]').forEach(btn=>btn.onclick=()=>{state.page=Number(btn.dataset.stockPage);renderEstoque()});
  
  $$('[data-open-package]').forEach(btn=>btn.onclick=()=>openPackage(btn.dataset.openPackage));
  $$('[data-adjust-product]').forEach(btn=>btn.onclick=()=>openInventoryAdjustment(btn.dataset.adjustProduct));
  $$('[data-del-product]').forEach(btn=>btn.onclick=()=>{
    const p=data.products.find(x=>x.id===btn.dataset.delProduct);
    if(!p||!confirm(`Excluir ${p.name}?`))return;
    if(data.sales.some(s=>(s.lines||[]).some(l=>l.productId===p.id))||data.entries.some(e=>e.productId===p.id))return toast('Produto possui movimentações e não pode ser excluído.');
    data.products=data.products.filter(x=>x.id!==p.id);
    save();
    renderEstoque();
  });
}


function entrySuppliers(){return uniqueNames([...(data.products||[]).map(p=>p.supplier),...(data.entries||[]).map(e=>e.supplier)])}
const entryTotal=e=>Number(e.qty||0)*Number(e.cost||0);
const entryStatusCount=s=>(data.entries||[]).filter(e=>String(e.status||'')===s).length;
const entryPendingCount=()=> (data.entries||[]).filter(e=>String(e.status||'')!=='Recebida').length;
function entryCategory(entry){return data.products.find(p=>p.id===entry.productId)?.category||'Outros'}


const ENTRY_DOC_TYPES=['Nota Fiscal','Recibo','Compra sem documento','Outro'];
const ENTRY_PAYMENT_TYPES=['PIX','Dinheiro','Cartão de Débito','Cartão de Crédito','Boleto','Transferência','Prazo'];
function entryDraftDefault(){return {supplier:'',docType:'Nota Fiscal',nf:'',date:today(),payment:'PIX',obs:'',items:[],selectedProductId:'',itemQty:'1',itemCost:'0',freight:'0',freightMethod:'weight',itemWeight:'',freightPaymentIncluded:true}}
function entryInferredWeight(name=''){
  const match=String(name).replace(',', '.').match(/(\d+(?:\.\d+)?)\s*kg\b/i);
  return match?Number(match[1]):0;
}
function entryFreightAllocation(items,freight,method='weight'){
  const cents=Math.round(Math.max(0,Number(freight)||0)*100);
  const bases=items.map(item=>method==='quantity'?Number(item.qty||0):method==='value'?Number(item.qty||0)*Number(item.cost||0):Number(item.qty||0)*Number(item.weight||0));
  const sum=bases.reduce((a,b)=>a+b,0);
  if(cents>0&&(!sum||bases.some(n=>!Number.isFinite(n)||n<0)))throw new Error('Informe o peso por unidade de todos os produtos ou escolha rateio por valor/quantidade.');
  const raw=bases.map(n=>sum?n/sum*cents:0);
  const portions=raw.map(n=>Math.floor(n));
  let remainder=cents-portions.reduce((a,b)=>a+b,0);
  const priority=raw.map((n,i)=>({i,remainder:n-portions[i]})).sort((a,b)=>b.remainder-a.remainder||a.i-b.i);
  for(let k=0;k<remainder;k++)portions[priority[k].i]++;
  return items.map((item,i)=>({...item,freightShare:portions[i]/100,realCost:Number(item.cost||0)+(portions[i]/100)/Number(item.qty||1)}));
}
function entryDocumentCode(date=today()){
  const d=String(date||today()).replace(/-/g,'');
  const seq=String(((data.entries||[]).filter(e=>String(e.date||'')===String(date||'')).length+1)).padStart(3,'0');
  return `ENT-${d}-${seq}`;
}
function entryHasLaterMovement(entry){
  if(!entry?.productId)return false;
  const d=String(entry.date||'');
  const saleLater=(data.sales||[]).some(s=>String(s.date||'').slice(0,10)>=d&&(s.lines||[]).some(l=>l.productId===entry.productId));
  const adjustmentLater=(data.stockAdjustments||[]).some(a=>a.productId===entry.productId&&String(a.date||'').slice(0,10)>=d);
  const idx=(data.entries||[]).indexOf(entry);
  const laterEntry=(data.entries||[]).some((e,i)=>i>idx&&e.productId===entry.productId&&e.status==='Recebida');
  return saleLater||adjustmentLater||laterEntry;
}
function entryCanReverse(entry){
  if(!entry||entry.status!=='Recebida')return {ok:true};
  const p=data.products.find(x=>x.id===entry.productId);
  if(!p)return {ok:false,msg:'O produto desta entrada não foi encontrado no estoque.'};
  if(Number(p.stock||0)+1e-9<Number(entry.qty||0))return {ok:false,msg:'Não é possível desfazer esta entrada porque parte da mercadoria já saiu do estoque.'};
  if(entryHasLaterMovement(entry))return {ok:false,msg:'Não é possível alterar/excluir esta entrada recebida porque o produto já possui venda, ajuste ou recebimento posterior. Faça um ajuste de estoque para manter o histórico correto.'};
  return {ok:true};
}
function applyReceivedEntryToProduct(entry){
  const p=data.products.find(x=>x.id===entry.productId);
  if(!p)return;
  const qty=Math.max(0,Number(entry.qty||0));
  const incomingCost=Math.max(0,Number(entry.cost||0));
  const oldStock=Math.max(0,Number(p.stock||0));
  const oldCost=Math.max(0,Number(p.cost||0));
  const openEquivalent=p.fractional&&Number(p.packageSize||0)>0?Math.max(0,Number(p.fractionStock||0))/Number(p.packageSize||1):0;
  const oldCostQty=oldStock+openEquivalent;
  const newStock=oldStock+qty;
  const newCostQty=oldCostQty+qty;
  if(qty>0){
    p.cost=newCostQty>0?Number((((oldCostQty*oldCost)+(qty*incomingCost))/newCostQty).toFixed(6)):incomingCost;
    p.stock=Number(newStock.toFixed(3));
  }
  entry.stockBeforeReceive=oldStock;
  entry.costBeforeReceive=oldCost;
  entry.appliedAverageCost=Number(p.cost||0);
  entry.receivedAt=entry.receivedAt||new Date().toISOString();
}
function reverseReceivedEntryFromProduct(entry){
  const p=data.products.find(x=>x.id===entry.productId);
  if(!p)return;
  p.stock=Number(Math.max(0,Number(p.stock||0)-Number(entry.qty||0)).toFixed(3));
  if(Number.isFinite(Number(entry.costBeforeReceive)))p.cost=Math.max(0,Number(entry.costBeforeReceive||0));
}
function syncEntryLinkedExpense(entry,oldTotal=null){
  if(!entry?.expenseId)return;
  const exp=(data.expenses||[]).find(x=>x.id===entry.expenseId);
  if(!exp)return;
  const groupEntries=(data.entries||[]).filter(x=>x.expenseId===entry.expenseId);
  const total=groupEntries.reduce((s,x)=>s+entryTotal(x),0);
  exp.value=Number(total.toFixed(2));
  exp.date=entry.date||exp.date;
  exp.supplier=entry.supplier||exp.supplier;
  exp.payment=entry.payment||exp.payment;
  exp.status=String(entry.payment||'')==='Prazo'?'Pendente':'Paga';
  exp.description=`Compra de mercadorias${entry.documentDisplay?` • ${entry.documentDisplay}`:''}`;
}
function removeEntryLinkedExpense(entry){
  if(!entry?.expenseId)return;
  const expenseId=entry.expenseId;
  const remaining=(data.entries||[]).filter(x=>x.id!==entry.id&&x.expenseId===expenseId);
  const exp=(data.expenses||[]).find(x=>x.id===expenseId);
  if(!exp)return;
  if(!remaining.length)data.expenses=data.expenses.filter(x=>x.id!==expenseId);
  else exp.value=Number(remaining.reduce((s,x)=>s+entryTotal(x),0).toFixed(2));
}

function captureEntryDraftFields(){
  const state=renderEntradas.state||entryDraftDefault();
  renderEntradas.state=state;
  const supplier=$('#entrySupplier'),docType=$('#entryDocType'),nf=$('#entryNf'),date=$('#entryDate'),payment=$('#entryPayment'),obs=$('#entryObs');
  const product=$('#entryProduct'),qty=$('#entryQty'),cost=$('#entryCost');
  if(supplier)state.supplier=canonicalSupplier(supplier.value);
  if(docType)state.docType=docType.value;
  if(nf)state.nf=nf.value.trim();
  if(date)state.date=date.value;
  if(payment)state.payment=payment.value;
  if(obs)state.obs=obs.value.trim();
  if(product)state.selectedProductId=product.value;
  if(qty)state.itemQty=qty.value;
  if(cost)state.itemCost=cost.value;
  const freight=$('#entryFreight'),method=$('#entryFreightMethod'),weight=$('#entryItemWeight');
  if(freight)state.freight=freight.value;
  if(method)state.freightMethod=method.value;
  if(weight)state.itemWeight=weight.value;
  return state;
}

function entryNewProductForm(){
  const state=captureEntryDraftFields();
  let photo='';
  const categories=inventoryCategories();
  const supplier=state.supplier||'';
  const suggestedCost=Math.max(0,Number(state.itemCost||0));
  modal(`
    <div class="product-modal-head">
      <div><h3>Novo produto pela Entrada</h3><p class="modal-subtitle">Cadastre o item sem sair da nota. O estoque inicial ficará zerado e será atualizado somente quando a mercadoria for recebida.</p></div>
      <span class="edit-mode-pill">NOVO</span>
    </div>
    <div class="product-edit-layout">
      <div class="product-photo-panel">
        <span class="field-title">Foto do produto</span>
        <div id="photoBox" class="photo-box product-photo-edit"></div>
        <small class="photo-help">Opcional. Clique para escolher uma imagem.</small>
      </div>
      <div class="form-grid stock-form-grid product-edit-fields">
        <label>Código<input id="epCode" placeholder="Ex.: PRD-0012"></label>
        <label>Produto *<input id="epName" placeholder="Nome do produto"></label>
        <label>Marca<input id="epBrand" placeholder="Marca"></label>
        <label>Categoria
          <div class="stock-inline-field">
            <input id="epCategory" list="entryProductCategoryList" placeholder="Selecione ou digite">
            <datalist id="entryProductCategoryList">${categories.map(cat=>`<option value="${esc(cat)}"></option>`).join('')}</datalist>
            <button type="button" class="btn soft" id="entryProductCategoryBtn">Categorias</button>
          </div>
        </label>
        <label>Fornecedor<input id="epSupplier" value="${esc(supplier)}" placeholder="Fornecedor"></label>
        <label>Unidade principal<select id="epUnit">${PRODUCT_UNITS.map(u=>`<option value="${u}">${u}</option>`).join('')}</select></label>
        <label class="full fraction-toggle-label"><span>Venda fracionada</span><div class="fraction-toggle"><input id="epFractional" type="checkbox"><div><strong>Permitir vender parte da embalagem</strong><small>Ex.: saco por kg ou rolo por metro.</small></div></div></label>
        <div id="epFractionFields" class="full fraction-fields" hidden>
          <label>Quantidade por embalagem<input id="epPackageSize" type="number" min="0.001" step="0.001" value="0" placeholder="Ex.: 20"></label>
          <label>Unidade fracionada<select id="epFractionUnit">${FRACTION_UNITS.map(u=>`<option value="${u}">${u}</option>`).join('')}</select></label>
          <label>Preço por unidade fracionada<input id="epFractionPrice" type="number" min="0" step="0.01" value="0"></label>
        </div>
        <label>Estoque mínimo<input id="epMin" type="number" min="0" step="1" value="${Number(data.settings?.defaultMinStock??0)}"></label>
        <label>Custo por unidade<input id="epCost" type="number" min="0" step="0.01" value="${suggestedCost}"></label>
        <label>Preço de venda<input id="epPrice" type="number" min="0" step="0.01" value="0"></label>
        <label class="full">Descrição<input id="epDescription" placeholder="Descrição curta do item"></label>
      </div>
    </div>
    <div class="stock-modal-actions product-modal-actions">
      <button class="btn outline" id="cancelEntryProduct">Cancelar</button>
      <button class="btn primary" id="saveEntryProduct">Cadastrar e usar na entrada</button>
    </div>
  `);
  photoPicker('',v=>photo=v);
  const syncUnit=()=>{
    const u=$('#epUnit').value||'un';
    $('#epMin').step=isFractionalUnit(u)?'0.001':'1';
  };
  $('#epUnit').addEventListener('change',syncUnit);
  $('#epFractional').addEventListener('change',()=>{$('#epFractionFields').hidden=!$('#epFractional').checked});
  $('#cancelEntryProduct').onclick=()=>{closeModal();renderEntradas()};
  $('#entryProductCategoryBtn').onclick=e=>{
    e.preventDefault();
    const value=prompt('Digite a categoria do produto:',$('#epCategory').value||'');
    if(value===null)return;
    const category=value.trim();
    if(!category)return toast('Digite uma categoria válida.');
    if(!data.categories.some(c=>String(c).toLowerCase()===category.toLowerCase()))data.categories.push(category);
    $('#epCategory').value=category;
  };
  $('#saveEntryProduct').onclick=async()=>{
    const name=$('#epName').value.trim();
    if(!name)return toast('Informe o nome do produto.');
    const unit=$('#epUnit').value||'un';
    const category=$('#epCategory').value.trim()||'Sem categoria';
    const rawMin=Math.max(0,Number($('#epMin').value||0));
    const min=isFractionalUnit(unit)?Number(rawMin.toFixed(3)):Math.round(rawMin);
    const cost=Math.max(0,Number($('#epCost').value||0));
    const product={
      id:uid('PRD'),
      code:$('#epCode').value.trim(),
      name,
      brand:$('#epBrand').value.trim(),
      category,
      supplier:canonicalSupplier($('#epSupplier').value),
      unit,
      stock:0,
      min,
      cost,
      price:Math.max(0,Number($('#epPrice').value||0)),
      photo,
      description:$('#epDescription').value.trim(),
      fractional:$('#epFractional').checked,
      packageSize:$('#epFractional').checked?Math.max(0,Number($('#epPackageSize').value||0)):0,
      fractionUnit:$('#epFractionUnit').value||'kg',
      fractionStock:0,
      fractionPrice:$('#epFractional').checked?Math.max(0,Number($('#epFractionPrice').value||0)):0
    };
    if(product.fractional&&product.packageSize<=0)return toast('Informe quanto existe em cada embalagem.');
    if(!product.code)product.code=product.id;
    if(!data.categories.some(c=>String(c).toLowerCase()===category.toLowerCase()))data.categories.push(category);
    data.categories=[...new Set(data.categories)];
    data.products.push(product);
    state.selectedProductId=product.id;
    state.itemCost=String(cost);
    const ok=await persistNow();
    closeModal();
    renderEntradas();
    const select=$('#entryProduct');
    const search=$('#entryProductSearch');
    if(select)select.value=product.id;
    if(search)search.value=product.name;
    toast(ok?'Produto cadastrado. Informe a quantidade e adicione-o à entrada.':'Produto criado localmente, mas a sincronização com o Supabase falhou.');
  };
}
function entryForm(e=null){
  if(!data.products.length)return toast('Cadastre um produto primeiro.');
  const initialProduct=data.products.find(p=>p.id===e?.productId)||data.products[0];
  const initialUnit=productUnit(initialProduct);
  const currentDocType=e?.docType||((e?.nf&&String(e.nf)!=='-')?'Nota Fiscal':'Compra sem documento');
  modal(`<h3>${e?'Editar':'Nova'} entrada</h3><p class="modal-subtitle">Altere os dados da compra. Entradas já recebidas são protegidas quando existem movimentações posteriores.</p><div class="form-grid">
    <label class="full">Fornecedor *<input id="eSup" list="entrySupplierList" value="${esc(e?.supplier||'')}" placeholder="Nome do fornecedor ou vendedor"><datalist id="entrySupplierList">${entrySuppliers().map(s=>`<option value="${esc(s)}"></option>`).join('')}</datalist></label>
    <label>Tipo de documento<select id="eDocType">${ENTRY_DOC_TYPES.map(x=>`<option ${x===currentDocType?'selected':''}>${x}</option>`).join('')}</select></label>
    <label>Documento / Nota (opcional)<input id="eNf" value="${esc(e?.nf&&e.nf!=='-'?e.nf:'')}" placeholder="Deixe vazio se não houver"></label>
    <label>Data<input id="eDate" type="date" value="${e?.date||today()}"></label>
    <label>Pagamento<select id="ePayment">${ENTRY_PAYMENT_TYPES.map(x=>`<option ${x===(e?.payment||'PIX')?'selected':''}>${x}</option>`).join('')}</select></label>
    <label>Status<select id="eStatus"><option ${e?.status==='Recebida'?'selected':''}>Recebida</option><option ${e?.status==='Pendente'?'selected':''}>Pendente</option></select></label>
    <label class="full">Produto<select id="eProd">${data.products.map(p=>`<option value="${p.id}" ${p.id===e?.productId?'selected':''}>${esc(p.name)} • ${esc(productUnit(p))}</option>`).join('')}</select></label>
    <label>Quantidade<div class="edit-unit-control"><input id="eQty" type="number" min="${isFractionalUnit(initialUnit)?'0.001':'1'}" step="${isFractionalUnit(initialUnit)?'0.001':'1'}" value="${e?.qty??1}"><span id="eUnit">${esc(initialUnit)}</span></div></label>
    <label>Custo unitário<input id="eCost" type="number" step="0.01" min="0" value="${e?.cost??0}"></label>
    <label class="full">Observações<input id="eObs" value="${esc(e?.obs||'')}" placeholder="Observações internas..."></label>
  </div><div class="stock-modal-actions"><button class="btn outline" id="cancelEntry">Cancelar</button><button class="btn primary" id="saveEntry">Salvar entrada</button></div>`);
  const syncEntryUnit=()=>{
    const p=data.products.find(x=>x.id===$('#eProd').value);if(!p)return;
    const u=productUnit(p), fractional=isFractionalUnit(u);
    $('#eQty').min=fractional?'0.001':'1';$('#eQty').step=fractional?'0.001':'1';$('#eUnit').textContent=u;
  };
  $('#eProd').onchange=syncEntryUnit;
  $('#cancelEntry').onclick=closeModal;
  $('#saveEntry').onclick=async()=>{
    const p=data.products.find(x=>x.id===$('#eProd').value);if(!p)return toast('Selecione um produto.');
    const min=isFractionalUnit(productUnit(p))?0.001:1;
    const q=Math.max(min,Number($('#eQty').value||min));
    const cost=Math.max(0,Number($('#eCost').value||0));
    const supplier=canonicalSupplier($('#eSup').value);
    const status=$('#eStatus').value;
    const date=$('#eDate').value;
    if(!supplier||!date)return toast('Informe fornecedor e data.');
    if(q<=0)return toast('Informe uma quantidade válida.');
    const docType=$('#eDocType').value;
    const nf=$('#eNf').value.trim()||entryDocumentCode(date);
    const payment=$('#ePayment').value;
    if(e){
      const stockChanged=e.productId!==p.id||Number(e.qty||0)!==Number(q)||Number(e.cost||0)!==Number(cost)||e.status!==status;
      if(e.status==='Recebida'&&stockChanged){
        const check=entryCanReverse(e);if(!check.ok)return toast(check.msg);
        reverseReceivedEntryFromProduct(e);
      }
      Object.assign(e,{nf,docType,documentDisplay:docType==='Compra sem documento'?nf:`${docType}: ${nf}`,date,supplier,payment,product:p.name,productId:p.id,unit:productUnit(p),qty:Number(q.toFixed(3)),cost,status,obs:$('#eObs').value.trim()});
      if(status==='Recebida'&&stockChanged)applyReceivedEntryToProduct(e);
      syncEntryLinkedExpense(e);
    }else{
      const obj={id:uid('ENT'),groupId:uid('CMP'),nf,docType,documentDisplay:docType==='Compra sem documento'?nf:`${docType}: ${nf}`,date,supplier,payment,product:p.name,productId:p.id,unit:productUnit(p),qty:Number(q.toFixed(3)),cost,status,obs:$('#eObs').value.trim()};
      if(status==='Recebida')applyReceivedEntryToProduct(obj);
      data.entries.push(obj);
    }
    const ok=await persistNow();closeModal();renderEntradas();toast(ok?(e?'Entrada atualizada com sucesso.':'Entrada cadastrada com sucesso.'):'Alteração feita localmente, mas houve falha ao sincronizar com o Supabase.');
  };
}
async function receiveEntry(entry){
  if(!entry||entry.status==='Recebida')return;
  applyReceivedEntryToProduct(entry);
  entry.status='Recebida';
  const ok=await persistNow();renderEntradas();toast(ok?'Mercadoria recebida, estoque e custo médio atualizados.':'Recebimento salvo localmente, mas houve falha ao sincronizar.');
}

function expenseForm(e=null){
  const categories=(data.expenseCategories&&data.expenseCategories.length?data.expenseCategories:[...blank.expenseCategories]).slice().sort((a,b)=>a.localeCompare(b,'pt-BR'));
  modal(`<h3>${e?'Editar':'Nova'} despesa</h3><div class="form-grid"><label>Data<input id="xDate" type="date" value="${e?.date||today()}"></label><label>Tipo<select id="xType"><option ${e?.type==='Fixa'?'selected':''}>Fixa</option><option ${e?.type!=='Fixa'?'selected':''}>Variável</option></select></label><label>Categoria<select id="xCat">${categories.map(x=>`<option ${x===e?.category?'selected':''}>${x}</option>`).join('')}</select></label><label>Status<select id="xStatus"><option ${e?.status==='Paga'?'selected':''}>Paga</option><option ${e?.status==='Pendente'?'selected':''}>Pendente</option><option ${e?.status==='Vencida'?'selected':''}>Vencida</option></select></label><label class="full">Descrição<input id="xDesc" value="${esc(e?.description||'')}" placeholder="Ex.: Conta de energia elétrica - Maio/2025"></label><label>Fornecedor<input id="xSup" value="${esc(e?.supplier||'')}" placeholder="Fornecedor ou favorecido"></label><label>Pagamento<select id="xPay">${['PIX','Transferência','Cartão de Débito','Cartão de Crédito','Dinheiro','Boleto','Prazo'].map(x=>`<option ${x===e?.payment?'selected':''}>${x}</option>`).join('')}</select></label><label class="full">Valor<input id="xValue" type="number" step="0.01" value="${e?.value??0}"></label></div><div class="stock-modal-actions"><button class="btn outline" id="cancelExpense">Cancelar</button><button class="btn primary" id="saveExpense">Salvar despesa</button></div>`);
  $('#cancelExpense').onclick=closeModal;
  $('#saveExpense').onclick=()=>{
    if(!$('#xDate').value)return toast('Informe a data da despesa.');
    const v=+$('#xValue').value||0;
    if(v<=0)return toast('Informe o valor.');
    const obj=e||{id:uid('DES'),registeredAt:now()};
    Object.assign(obj,{date:$('#xDate').value,type:$('#xType').value,category:$('#xCat').value,description:$('#xDesc').value.trim(),supplier:canonicalSupplier($('#xSup').value),payment:$('#xPay').value,value:v,status:$('#xStatus').value});
    if(!e)data.expenses.push(obj);
    if(obj.category&&!data.expenseCategories.includes(obj.category))data.expenseCategories.push(obj.category);
    save();closeModal();toast(e?'Despesa atualizada com sucesso.':'Despesa cadastrada com sucesso.');
    if(page==='despesas')renderDespesas(); else location.reload();
  }
}
function renderEntradas(){
  const state=renderEntradas.state||entryDraftDefault();
  renderEntradas.state={...entryDraftDefault(),...state};
  const entryFormOpen=renderEntradas.formOpen===true;
  const totalValue=(data.entries||[]).reduce((a,b)=>a+entryTotal(b),0);
  const activeSuppliers=new Set((data.entries||[]).map(e=>nameKey(e.supplier)).filter(Boolean)).size;
  const pendingNotes=entryPendingCount();
  const recent=(data.entries||[]).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.id).localeCompare(String(a.id))).slice(0,8);
  const cutoff=new Date(Date.now()-29*86400000);
  const recentEntries=(data.entries||[]).filter(e=>{const dt=e.date?new Date(e.date+'T00:00:00'):null;return dt&&dt>=cutoff});
  const topSuppliers=groupByName(recentEntries,e=>e.supplier,entryTotal).map(x=>[x.label,x.value]).sort((a,b)=>b[1]-a[1]).slice(0,5);const supplierMax=Math.max(1,...topSuppliers.map(x=>x[1]),1);
  const categoryTotals={};(data.entries||[]).forEach(e=>{const c=entryCategory(e);categoryTotals[c]=(categoryTotals[c]||0)+entryTotal(e)});
  let categoryEntries=Object.entries(categoryTotals).sort((a,b)=>b[1]-a[1]);if(categoryEntries.length>6){const head=categoryEntries.slice(0,5);const rest=categoryEntries.slice(5).reduce((s,x)=>s+x[1],0);categoryEntries=[...head,['Outros',rest]]}
  const catTotal=Math.max(0,categoryEntries.reduce((s,x)=>s+x[1],0));const catColors=['#23854F','#F0B429','#2B7BB9','#C2412D','#7A4FB5','#BFC8C1'];let acc=0;
  const conic=categoryEntries.length?categoryEntries.map((x,i)=>{const start=acc;acc+=catTotal?x[1]/catTotal*100:0;return `${catColors[i%catColors.length]} ${start}% ${acc}%`}).join(', '):'#e9efeb 0 100%';
  const draftTotal=(state.items||[]).reduce((s,item)=>s+Number(item.qty||0)*Number(item.cost||0),0);
  const freightValue=Math.max(0,Number(state.freight||0));
  let allocated=[];try{allocated=entryFreightAllocation(state.items||[],freightValue,state.freightMethod)}catch(_){allocated=(state.items||[]).map(x=>({...x,freightShare:0,realCost:x.cost}))}
  const draftRows=allocated.map((item,i)=>`<tr><td><div class="entry-draft-product">${item.photo?`<img src="${item.photo}" class="stock-thumb" alt="${esc(item.name)}">`:`<div class="stock-thumb empty">${ic('camera')}</div>`}<div><strong>${esc(item.name)}</strong><small>${esc(item.code||item.id)}</small></div></div></td><td>${qtyLabel(item.qty,item.unit||'un')}</td><td>${money(item.cost)}</td><td>${money(item.freightShare)}</td><td><strong>${money(item.realCost)}</strong></td><td><strong>${money(item.qty*item.realCost)}</strong></td><td><button class="icon-btn danger" data-draft-remove="${i}">${ic('trash')}</button></td></tr>`).join('')||`<tr><td colspan="7"><div class="small-empty">Nenhum produto adicionado à entrada.</div></td></tr>`;
  $('#page').innerHTML=`
  <div class="entry-screen ${entryFormOpen?'entry-screen-form':'entry-screen-list'}">
  <div class="entry-screen-top"><div><h2>${entryFormOpen?'Registrar nova entrada':'Entradas de mercadorias'}</h2><p>${entryFormOpen?'Inclua vários produtos, confira o frete e finalize a compra.':'Acompanhe compras, recebimentos e fornecedores.'}</p></div>${entryFormOpen?`<button type="button" class="btn outline" id="backEntriesBtn">${ic('arrow-left')} Voltar às entradas</button>`:`<button type="button" class="btn primary" id="openEntryFormBtn">${ic('plus')} Adicionar Entrada</button>`}</div>
  <div class="grid entry-kpis">
    <article class="card hover stock-stat-card"><div class="stock-stat-icon green">${ic('tray')}</div><div class="stock-stat-copy"><small>Entradas Registradas</small><strong>${money(totalValue)}</strong><div class="trend">Valor das mercadorias lançadas</div></div><div class="stock-stat-bars"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon emerald">${ic('users')}</div><div class="stock-stat-copy"><small>Fornecedores Ativos</small><strong>${activeSuppliers}</strong><div class="trend neutral">Baseado nas entradas lançadas</div></div><div class="stock-stat-bars green"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon amber">${ic('wallet')}</div><div class="stock-stat-copy"><small>Compra em Digitação</small><strong>${money(draftTotal+freightValue)}</strong><div class="trend neutral">${state.items.length} item(ns) no lançamento</div></div><div class="stock-stat-bars amber"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon rose">${ic('report')}</div><div class="stock-stat-copy"><small>Pendentes de Recebimento</small><strong>${pendingNotes}</strong><div class="trend ${pendingNotes?'warn':'neutral'}">${pendingNotes?'Aguardando chegada da mercadoria':'Nenhuma compra pendente'}</div></div><div class="stock-stat-bars rose"></div></article>
  </div>
  <div class="entry-layout">
    <div class="card entry-table-card">
      <div class="entry-section-head"><div><h2>Últimas Entradas</h2><p>Compras e recebimentos que movimentam o estoque.</p></div><a href="#" id="viewAllEntries">Ver todas →</a></div>
      <div class="table-wrap entry-table-wrap"><table class="table entry-table"><thead><tr><th>Documento</th><th>Data</th><th>Fornecedor</th><th>Produto</th><th>Qtd</th><th>Custo Unit.</th><th>Total</th><th>Pagamento</th><th>Status</th><th>Ações</th></tr></thead><tbody>${recent.map(e=>`<tr><td><strong>${esc(e.nf||'-')}</strong><small class="entry-doc-type">${esc(e.docType||'Documento')}</small></td><td>${esc(dateBR(e.date))}</td><td>${esc(e.supplier||'-')}</td><td>${esc(e.product||'-')}</td><td>${esc(qtyLabel(e.qty,e.unit||productUnit(data.products.find(p=>p.id===e.productId))))}</td><td>${money(e.cost)}</td><td><strong>${money(entryTotal(e))}</strong></td><td>${esc(e.payment||'-')}${e.expenseId?'<small class="entry-expense-linked">Despesa vinculada</small>':''}</td><td>${badge(e.status||'Recebida')}</td><td><div class="stock-actions">${e.status!=='Recebida'?`<button class="icon-btn" data-receive-entry="${e.id}" title="Receber mercadoria">${ic('check')}</button>`:''}<button class="icon-btn" data-edit-entry="${e.id}" title="Editar">${ic('edit')}</button><button class="icon-btn danger" data-del-entry="${e.id}" title="Excluir">${ic('trash')}</button></div></td></tr>`).join('')||`<tr><td colspan="10"><div class="empty stock-empty-inline">Nenhuma entrada registrada ainda.</div></td></tr>`}</tbody></table></div>
    </div>
    <section class="card entry-form-card">
      <div class="entry-form-head"><div class="entry-form-title"><span class="entry-form-icon">${ic('plus')}</span><div><h2>Nova Entrada</h2><p>Registre uma compra, mesmo quando não houver nota fiscal.</p></div></div></div>
      <div class="entry-form-grid">
        <label class="full"><span>Fornecedor / vendedor *</span><div class="entry-inline-input"><input id="entrySupplier" list="entrySuppliersList" value="${esc(state.supplier)}" placeholder="Ex.: João, Tambasa..."><datalist id="entrySuppliersList">${entrySuppliers().map(s=>`<option value="${esc(s)}"></option>`).join('')}</datalist><button class="btn soft" id="addSupplierBtn">${ic('plus')}Novo</button></div></label>
        <label><span>Tipo de documento</span><select id="entryDocType">${ENTRY_DOC_TYPES.map(x=>`<option ${x===state.docType?'selected':''}>${x}</option>`).join('')}</select></label>
        <label><span>Documento / Nota <em class="entry-optional">opcional</em></span><input id="entryNf" value="${esc(state.nf)}" placeholder="Se vazio, o sistema gera um código"></label>
        <label><span>Data *</span><input id="entryDate" type="date" value="${esc(state.date)}"></label>
        <label><span>Forma de pagamento</span><select id="entryPayment">${ENTRY_PAYMENT_TYPES.map(x=>`<option ${x===state.payment?'selected':''}>${x}</option>`).join('')}</select></label>
        <label class="full"><span>Observações (opcional)</span><textarea id="entryObs" rows="2" placeholder="Informações adicionais...">${esc(state.obs)}</textarea></label>
      </div>
      <div class="entry-draft-box">
        <div class="entry-draft-head"><h3>Itens da Compra</h3><strong>${money(draftTotal)}</strong></div>
        <div class="entry-items-grid">
          <label class="full"><span>Produto *</span><div class="entry-inline-input entry-product-picker"><div class="entry-product-search-wrap"><input id="entryProductSearch" autocomplete="off" placeholder="Pesquise pelo nome do produto..." value="${esc((data.products.find(p=>p.id===state.selectedProductId)||{}).name||'')}"><input id="entryProduct" type="hidden" value="${esc(state.selectedProductId||'')}"><div id="entryProductSuggestions" class="product-suggestions" hidden></div></div><button type="button" class="btn soft" id="newEntryProductBtn">${ic('plus')} Novo produto</button></div><small class="entry-field-help">Digite parte do nome para pesquisar. Produto novo pode ser cadastrado aqui com estoque inicial zero.</small></label>
          <label><span>Quantidade *</span><input id="entryQty" type="number" min="0.001" step="0.001" value="${esc(state.itemQty??'1')}"></label>
          <label><span>Custo do fornecedor / un. *</span><input id="entryCost" type="number" min="0" step="0.01" value="${esc(state.itemCost??'0')}"></label>
          <label><span>Peso por unidade (kg)</span><input id="entryItemWeight" type="number" min="0" step="0.001" value="${esc(state.itemWeight??'')}" placeholder="Ex.: 25"></label>
          <div class="entry-add-btn-wrap"><button class="btn soft entry-add-btn" id="addEntryItemBtn">${ic('plus')}Adicionar Produto</button></div>
        </div>
        <div class="table-wrap entry-draft-table-wrap"><table class="table entry-draft-table"><thead><tr><th>Produto</th><th>Quantidade</th><th>Custo fornecedor</th><th>Frete</th><th>Custo real/un.</th><th>Total real</th><th>Ações</th></tr></thead><tbody>${draftRows}</tbody></table></div>
      </div>
      <div class="entry-freight-panel">
        <h3>Frete da compra</h3>
        <div class="entry-freight-fields"><label>Frete total (R$)<input id="entryFreight" type="number" min="0" step="0.01" value="${esc(state.freight??'0')}"></label>
        <label>Distribuir frete por<select id="entryFreightMethod"><option value="weight" ${state.freightMethod==='weight'?'selected':''}>Peso (kg)</option><option value="value" ${state.freightMethod==='value'?'selected':''}>Valor dos produtos</option><option value="quantity" ${state.freightMethod==='quantity'?'selected':''}>Quantidade</option></select></label></div>
        <div class="entry-freight-summary"><span>Produtos: <strong>${money(draftTotal)}</strong></span><span>Frete: <strong>${money(freightValue)}</strong></span><span>Total da compra: <strong>${money(draftTotal+freightValue)}</strong></span></div>
        <small>O frete será incorporado ao custo dos produtos. Em “Receber + registrar despesa”, a despesa inclui o frete, sem lançamento duplicado.</small>
      </div>
      <div class="entry-help-box"><strong>Como funciona?</strong><span><b>Salvar pendente:</b> registra a compra sem alterar o estoque. <b>Receber:</b> acrescenta ao estoque e recalcula o custo médio. <b>Receber + despesa:</b> faz tudo isso e registra a saída financeira.</span></div>
      <div class="entry-form-actions entry-actions-v124"><button class="btn primary" id="launchEntryBtn">${ic('report')}Salvar pendente</button><button class="btn primary alt" id="receiveEntryBtn">${ic('check')}Receber mercadoria</button><button class="btn primary entry-expense-btn" id="receiveExpenseEntryBtn">${ic('wallet')}Receber + registrar despesa</button><button class="btn outline" id="clearEntryDraftBtn">${ic('trash')}Limpar</button></div>
    </section>
  </div>
  <div class="entry-bottom-grid">
    <div class="card entry-supplier-card"><div class="entry-section-head"><div><h2>Entradas por Fornecedor (Últimos 30 dias)</h2></div></div><div class="entry-supplier-list">${topSuppliers.map(([name,val])=>`<div class="entry-supplier-row"><div class="entry-supplier-label">${esc(name)}</div><div class="entry-supplier-bar"><span style="width:${Math.max(10,val/supplierMax*100)}%"></span></div><strong>${money(val)}</strong></div>`).join('')||'<div class="small-empty">Sem dados suficientes para o gráfico.</div>'}</div></div>
    <div class="card entry-category-card"><div class="entry-section-head"><div><h2>Entradas por Categoria (Valor)</h2></div></div>${categoryEntries.length?`<div class="entry-donut-wrap"><div class="entry-donut" style="background:conic-gradient(${conic})"><div class="entry-donut-center"><strong>${money(catTotal)}</strong><small>em entradas</small></div></div><div class="entry-donut-legend">${categoryEntries.map((x,i)=>`<div class="legend-row"><span><i class="dot" style="background:${catColors[i%catColors.length]}"></i>${esc(x[0])}</span><b>${catTotal?((x[1]/catTotal)*100).toFixed(1).replace('.',',')+'%':'0%'}</b></div>`).join('')}</div></div>`:'<div class="small-empty">Sem dados suficientes para o gráfico.</div>'}</div>
  </div>
  </div>`;

  const openEntryFormBtn=$('#openEntryFormBtn');
  if(openEntryFormBtn)openEntryFormBtn.onclick=()=>{renderEntradas.formOpen=true;renderEntradas();window.scrollTo(0,0)};
  const backEntriesBtn=$('#backEntriesBtn');
  if(backEntriesBtn)backEntriesBtn.onclick=()=>{captureEntryDraftFields();renderEntradas.formOpen=false;renderEntradas();window.scrollTo(0,0)};

  $('#viewAllEntries').onclick=(e)=>{e.preventDefault();toast('A tabela já mostra as entradas mais recentes.');};
  $('#addSupplierBtn').onclick=(e)=>{e.preventDefault();const name=prompt('Digite o nome do novo fornecedor ou vendedor:');if(name){$('#entrySupplier').value=name.trim()}};
  $('#newEntryProductBtn').onclick=(e)=>{e.preventDefault();entryNewProductForm()};

  const entryProductInput=$('#entryProductSearch');
  const entryProductHidden=$('#entryProduct');
  const entrySuggestionBox=$('#entryProductSuggestions');
  const chooseEntryProduct=(p)=>{
    if(!p)return;
    entryProductHidden.value=p.id;
    entryProductInput.value=p.name;
    const state=captureEntryDraftFields();
    state.selectedProductId=p.id;
    if(Number($('#entryCost').value||0)===0&&Number(p.cost||0)>0){$('#entryCost').value=Number(p.cost||0);state.itemCost=$('#entryCost').value}
    if(!$('#entryItemWeight').value){$('#entryItemWeight').value=entryInferredWeight(p.name)||'';state.itemWeight=$('#entryItemWeight').value}
    entrySuggestionBox.hidden=true;
  };
  const renderEntryProductSuggestions=()=>{
    const term=(entryProductInput.value||'').trim().toLowerCase();
    const selected=entryProductHidden.value;
    const list=(data.products||[]).filter(p=>{
      if(!term)return true;
      return String(p.name||'').toLowerCase().includes(term)||String(p.code||'').toLowerCase().includes(term)||String(p.brand||'').toLowerCase().includes(term);
    }).slice(0,12);
    if(!list.length){
      entrySuggestionBox.innerHTML='<div class="small-empty">Nenhum produto encontrado.</div>';
      entrySuggestionBox.hidden=false;
      return;
    }
    entrySuggestionBox.innerHTML=list.map(p=>`<button type="button" class="product-suggestion ${p.id===selected?'active':''}" data-entry-product-id="${p.id}"><div class="product-suggestion-main"><strong>${esc(p.name)}</strong><small>${esc(p.code||p.id)} • ${esc(productUnit(p))}</small></div><span>${money(Number(p.cost||0))}</span></button>`).join('');
    entrySuggestionBox.hidden=false;
    $$('[data-entry-product-id]').forEach(btn=>btn.onclick=()=>{
      const p=data.products.find(x=>x.id===btn.dataset.entryProductId);
      chooseEntryProduct(p);
    });
  };
  entryProductInput.addEventListener('focus',renderEntryProductSuggestions);
  entryProductInput.addEventListener('input',()=>{
    const current=(data.products||[]).find(x=>x.id===entryProductHidden.value);
    if(!current||current.name!==entryProductInput.value)entryProductHidden.value='';
    captureEntryDraftFields();
    renderEntryProductSuggestions();
  });
  entryProductInput.addEventListener('keydown',e=>{
    if(e.key==='Escape'){entrySuggestionBox.hidden=true;return;}
    if(e.key==='Enter'){
      e.preventDefault();
      const first=(data.products||[]).filter(p=>{
        const term=(entryProductInput.value||'').trim().toLowerCase();
        return !term||String(p.name||'').toLowerCase().includes(term)||String(p.code||'').toLowerCase().includes(term)||String(p.brand||'').toLowerCase().includes(term);
      })[0];
      if(first)chooseEntryProduct(first);
    }
  });
  entryProductInput.addEventListener('blur',()=>setTimeout(()=>entrySuggestionBox.hidden=true,120));
  if(entryProductHidden.value){
    const selected=(data.products||[]).find(x=>x.id===entryProductHidden.value);
    if(selected)entryProductInput.value=selected.name;
  }

  $('#addEntryItemBtn').onclick=()=>{
    const p=data.products.find(x=>x.id===$('#entryProduct').value);const qty=Math.max(0,Number($('#entryQty').value||0));const cost=Math.max(0,Number($('#entryCost').value||0));
    Object.assign(state,captureEntryDraftFields());
    if(!p||qty<=0)return toast('Selecione o produto e informe a quantidade.');
    if(cost<0)return toast('Informe um custo válido.');
    const weight=Number(state.itemWeight||entryInferredWeight(p.name)||0);if(weight<0||!Number.isFinite(weight))return toast('Informe um peso válido.');
    const found=state.items.find(x=>x.id===p.id&&Number(x.cost)===cost&&Number(x.weight||0)===weight);if(found)found.qty=Number((Number(found.qty||0)+qty).toFixed(3));else state.items.push({id:p.id,code:p.code,name:p.name,photo:p.photo||'',unit:productUnit(p),qty:Number(qty.toFixed(3)),cost,weight});
    state.selectedProductId='';state.itemQty='1';state.itemCost='0';state.itemWeight='';renderEntradas();
  };
  $$('[data-draft-remove]').forEach(btn=>btn.onclick=()=>{state.items.splice(Number(btn.dataset.draftRemove),1);renderEntradas()});
  const saveDraft=async(status,registerExpense=false)=>{
    Object.assign(state,captureEntryDraftFields());
    if(!state.supplier||!state.date)return toast('Informe fornecedor/vendedor e data.');
    if(!state.items.length)return toast('Adicione ao menos um produto à entrada.');
    let items;try{items=entryFreightAllocation(state.items,Number(state.freight||0),state.freightMethod)}catch(err){return toast(err.message)}
    const groupId=uid('CMP');const nf=state.nf||entryDocumentCode(state.date);const docType=state.docType||'Compra sem documento';
    const created=[];
    items.forEach(item=>{
      const p=data.products.find(x=>x.id===item.id);
      const entry={id:uid('ENT'),groupId,nf,docType,documentDisplay:docType==='Compra sem documento'?nf:`${docType}: ${nf}`,date:state.date,supplier:state.supplier,payment:state.payment||'PIX',product:item.name,productId:item.id,unit:item.unit||productUnit(p),qty:Number(item.qty||0),cost:Number(item.realCost||0),baseCost:Number(item.cost||0),freightShare:Number(item.freightShare||0),freightMethod:state.freightMethod,weightPerUnit:Number(item.weight||0),status,obs:state.obs};
      if(status==='Recebida')applyReceivedEntryToProduct(entry);data.entries.push(entry);created.push(entry);
    });
    if(registerExpense){
      const expenseId=uid('DES');const total=Number(created.reduce((s,e)=>s+entryTotal(e),0).toFixed(2));
      data.expenses.push({id:expenseId,date:state.date,type:'Variável',category:'Fornecedores',description:`Compra de mercadorias • ${nf}`,supplier:state.supplier,payment:state.payment||'PIX',value:total,status:String(state.payment||'')==='Prazo'?'Pendente':'Paga',source:'entrada',entryGroupId:groupId});
      created.forEach(e=>e.expenseId=expenseId);
    }
    const ok=await persistNow();
    renderEntradas.state=entryDraftDefault();renderEntradas.formOpen=false;renderEntradas();
    const msg=registerExpense?'Mercadorias recebidas, estoque/custo médio atualizados e despesa registrada.':status==='Recebida'?'Mercadorias recebidas e estoque/custo médio atualizados.':'Compra salva como pendente, sem alterar o estoque.';
    toast(ok?msg:'Lançamento feito localmente, mas houve falha ao sincronizar com o Supabase.');
  };
  $('#entryFreight').onchange=()=>{captureEntryDraftFields();renderEntradas()};
  $('#entryFreightMethod').onchange=()=>{captureEntryDraftFields();renderEntradas()};
  $('#launchEntryBtn').onclick=()=>saveDraft('Pendente',false);
  $('#receiveEntryBtn').onclick=()=>saveDraft('Recebida',false);
  $('#receiveExpenseEntryBtn').onclick=()=>saveDraft('Recebida',true);
  $('#clearEntryDraftBtn').onclick=()=>{renderEntradas.state=entryDraftDefault();renderEntradas()};
  $$('[data-receive-entry]').forEach(b=>b.onclick=()=>receiveEntry(data.entries.find(e=>e.id===b.dataset.receiveEntry)));
  $$('[data-del-entry]').forEach(b=>b.onclick=async()=>{
    const e=data.entries.find(x=>x.id===b.dataset.delEntry);if(!e)return;
    if(e.status==='Recebida'){
      const check=entryCanReverse(e);if(!check.ok)return toast(check.msg);
      if(!confirm('Esta entrada já aumentou o estoque. Excluir irá desfazer essa quantidade. Deseja continuar?'))return;
      reverseReceivedEntryFromProduct(e);
    }else if(!confirm('Excluir esta entrada pendente?'))return;
    removeEntryLinkedExpense(e);data.entries=data.entries.filter(x=>x.id!==e.id);
    const ok=await persistNow();renderEntradas();toast(ok?'Entrada excluída com segurança.':'Entrada excluída localmente, mas houve falha ao sincronizar.');
  });
}

function expenseCategoryMeta(category='Outros'){
  const map={
    'Fornecedores':{icon:'layers',className:'blue'},
    'Folha':{icon:'users',className:'green'},
    'Impostos':{icon:'receipt',className:'rose'},
    'Energia':{icon:'bolt',className:'amber'},
    'Frete':{icon:'truck',className:'purple'},
    'Manutenção':{icon:'wrench',className:'orange'},
    'Outros':{icon:'wallet',className:'gray'}
  };
  return map[category]||{icon:'wallet',className:'gray'};
}
function expensePaymentMeta(payment=''){
  if(/pix/i.test(payment))return {icon:'credit',label:'PIX'};
  if(/transfer/i.test(payment))return {icon:'bank',label:'Transferência'};
  if(/cart/i.test(payment))return {icon:'credit',label:'Cartão'};
  if(/boleto/i.test(payment))return {icon:'report',label:'Boleto'};
  return {icon:'wallet',label:payment||'Dinheiro'};
}
function expenseStatusClass(status=''){
  if(/venc/i.test(status))return 'danger';
  if(/pend/i.test(status))return 'warn';
  return 'success';
}
function formatDateBR(value=''){
  if(!value)return '-';
  const [y,m,d]=String(value).slice(0,10).split('-');
  return y&&m&&d?`${d}/${m}/${y}`:value;
}
function openExpenseCategoriesManager(){
  if(!Array.isArray(data.expenseCategories)||!data.expenseCategories.length)data.expenseCategories=[...blank.expenseCategories];
  modal(`<h3>Categorias de despesa</h3><p class="modal-subtitle">Adicione novas categorias ou remova as que ainda não possuem lançamentos.</p><div class="stock-category-manager"><div class="stock-category-add"><input id="newExpenseCategory" placeholder="Ex.: Combustível"><button class="btn primary" id="addExpenseCategory">${ic('plus')}Adicionar</button></div><div class="stock-category-list">${data.expenseCategories.slice().sort((a,b)=>a.localeCompare(b,'pt-BR')).map(cat=>{const meta=expenseCategoryMeta(cat);return `<div class="stock-category-row"><span class="expense-cat-badge ${meta.className}"><i>${ic(meta.icon)}</i>${esc(cat)}</span><small>${data.expenses.filter(e=>e.category===cat).length} lançamento(s)</small><button class="icon-btn danger" data-remove-expense-category="${esc(cat)}" title="Remover">${ic('trash')}</button></div>`}).join('')}</div></div>`);
  $('#addExpenseCategory').onclick=()=>{
    const name=$('#newExpenseCategory').value.trim();
    if(!name)return toast('Informe o nome da categoria.');
    if(data.expenseCategories.some(c=>c.toLowerCase()===name.toLowerCase()))return toast('Essa categoria já existe.');
    data.expenseCategories.push(name);save();openExpenseCategoriesManager();
  };
  $$('[data-remove-expense-category]').forEach(btn=>btn.onclick=()=>{
    const name=btn.dataset.removeExpenseCategory;
    if(data.expenses.some(e=>e.category===name))return toast('Existem despesas usando essa categoria.');
    data.expenseCategories=data.expenseCategories.filter(c=>c!==name);save();openExpenseCategoriesManager();
  });
}
function openExpenseAttachmentModal(expense=null){
  const list=expense?[expense]:(data.expenses||[]).slice().reverse();
  if(!list.length)return toast('Cadastre uma despesa antes de anexar comprovantes.');
  modal(`<h3>Anexar comprovante</h3><p class="modal-subtitle">Associe uma imagem ou PDF ao lançamento selecionado.</p><div class="form-grid"><label class="full">Despesa<select id="expenseReceiptTarget">${list.map(e=>`<option value="${e.id}">${formatDateBR(e.date)} • ${esc(e.description||e.category||'Despesa')} • ${money(e.value||0)}</option>`).join('')}</select></label><label class="full">Arquivo<input id="expenseReceiptFile" type="file" accept="image/*,.pdf"></label></div><div class="stock-modal-actions"><button class="btn outline" id="cancelExpenseReceipt">Cancelar</button><button class="btn primary" id="saveExpenseReceipt">Salvar anexo</button></div>`);
  $('#cancelExpenseReceipt').onclick=closeModal;
  $('#saveExpenseReceipt').onclick=()=>{
    const exp=data.expenses.find(x=>x.id===$('#expenseReceiptTarget').value);
    const file=$('#expenseReceiptFile').files?.[0];
    if(!exp||!file)return toast('Selecione o arquivo do comprovante.');
    const reader=new FileReader();
    reader.onload=()=>{exp.receiptName=file.name;exp.receiptData=String(reader.result||'');save();closeModal();toast('Comprovante anexado com sucesso.');if(page==='despesas')renderDespesas();};
    reader.readAsDataURL(file);
  };
}

function renderDespesas(){
  const now=new Date();
  const defaults={start:new Date(now.getFullYear(),now.getMonth(),1).toISOString().slice(0,10),end:today(),category:'Todas',status:'Todos',search:''};
  const state=renderDespesas.state={...defaults,...(renderDespesas.state||{})};
  const categories=(data.expenseCategories&&data.expenseCategories.length?data.expenseCategories:[...blank.expenseCategories]).slice().sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const all=(data.expenses||[]).slice().sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))||String(b.id||'').localeCompare(String(a.id||'')));
  const filtered=all.filter(e=>{
    if(state.start&&String(e.date||'')<state.start)return false;
    if(state.end&&String(e.date||'')>state.end)return false;
    if(state.category!=='Todas'&&e.category!==state.category)return false;
    if(state.status!=='Todos'&&e.status!==state.status)return false;
    const q=state.search.trim().toLowerCase();
    if(q&&!`${e.description||''} ${e.supplier||''} ${e.category||''} ${e.payment||''}`.toLowerCase().includes(q))return false;
    return true;
  });
  const fixed=filtered.filter(e=>e.type==='Fixa').reduce((s,e)=>s+Number(e.value||0),0);
  const variable=filtered.filter(e=>e.type!=='Fixa').reduce((s,e)=>s+Number(e.value||0),0);
  const total=fixed+variable;
  const revenue=(data.sales||[]).filter(s=>{const d=String(s.date||'').slice(0,10);return (!state.start||d>=state.start)&&(!state.end||d<=state.end)}).reduce((s,e)=>s+Number(e.total||0),0);
  const cash=revenue-total;
  const months=[];
  const monthNames=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  for(let i=5;i>=0;i--){const d=new Date(now.getFullYear(),now.getMonth()-i,1);months.push({key:`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`,label:`${monthNames[d.getMonth()]}/${String(d.getFullYear()).slice(-2)}`,fixed:0,variable:0,total:0})}
  filtered.forEach(e=>{const b=months.find(m=>m.key===String(e.date||'').slice(0,7));if(!b)return;const v=Number(e.value||0);if(e.type==='Fixa')b.fixed+=v;else b.variable+=v;b.total+=v});
  const maxMonth=Math.max(1,...months.map(m=>m.total));
  const categoryTotals={};filtered.forEach(e=>categoryTotals[e.category||'Outros']=(categoryTotals[e.category||'Outros']||0)+Number(e.value||0));
  let cats=Object.entries(categoryTotals).sort((a,b)=>b[1]-a[1]);if(cats.length>6){cats=[...cats.slice(0,5),['Outros',cats.slice(5).reduce((s,x)=>s+x[1],0)]]}
  const catTotal=Math.max(0,cats.reduce((s,x)=>s+x[1],0));
  const palette=['#23854F','#F0B429','#2B7BB9','#C2412D','#7A4FB5','#1F8F8A','#BFC8C1'];
  let acc=0;const conic=cats.length?cats.map((x,i)=>{const a=acc;acc+=x[1]/catTotal*100;return `${palette[i%palette.length]} ${a}% ${acc}%`}).join(', '):'#e8efea 0 100%';
  const rows=filtered.map(e=>{const meta=expenseCategoryMeta(e.category);const pay=expensePaymentMeta(e.payment);return `<tr><td>${formatDateBR(e.date)}</td><td><span class="expense-cat-badge ${meta.className}"><i>${ic(meta.icon)}</i>${esc(e.category||'Outros')}</span></td><td><div class="expense-description"><strong>${esc(e.description||'-')}</strong>${e.receiptName?`<small>${ic('paperclip')} ${esc(e.receiptName)}</small>`:''}</div></td><td>${esc(e.supplier||'-')}</td><td><span class="expense-pay-badge"><i>${ic(pay.icon)}</i>${esc(pay.label)}</span></td><td><strong>${money(e.value||0)}</strong></td><td><span class="expense-status ${expenseStatusClass(e.status)}">${esc(e.status||'-')}</span></td><td><div class="stock-actions"><button class="icon-btn" data-edit-expense="${e.id}" title="Editar">${ic('edit')}</button><button class="icon-btn" data-receipt-expense="${e.id}" title="Comprovante">${ic('paperclip')}</button><button class="icon-btn danger" data-del-expense="${e.id}" title="Excluir">${ic('trash')}</button></div></td></tr>`}).join('');
  $('#page').innerHTML=`
  <section class="card expense-filter-card v2"><div class="expense-filters-grid v2"><label><span>Período</span><div class="expense-period-group"><input id="expenseStart" type="date" value="${state.start}"><b>→</b><input id="expenseEnd" type="date" value="${state.end}"></div></label><label><span>Categoria</span><select id="expenseCategoryFilter"><option ${state.category==='Todas'?'selected':''}>Todas</option>${categories.map(c=>`<option ${state.category===c?'selected':''}>${esc(c)}</option>`).join('')}</select></label><label><span>Status</span><select id="expenseStatusFilter"><option ${state.status==='Todos'?'selected':''}>Todos</option>${['Paga','Pendente','Vencida'].map(s=>`<option ${state.status===s?'selected':''}>${s}</option>`).join('')}</select></label><div class="expense-filter-actions"><button class="btn outline" id="expenseClearFilters">${ic('filter')}Limpar filtros</button><button class="btn primary" id="expenseApplyFilters">Aplicar filtros</button></div></div></section>
  <div class="grid expense-kpis v2">
    <article class="card hover expense-stat v2 rose"><div class="expense-stat-icon">${ic('wallet')}</div><div><small>Despesas Fixas</small><strong>${money(fixed)}</strong><p>Custo fixo do período</p></div><div class="expense-mini-bars"><i></i><i></i><i></i></div></article>
    <article class="card hover expense-stat v2 amber"><div class="expense-stat-icon">${ic('chart')}</div><div><small>Despesas Variáveis</small><strong>${money(variable)}</strong><p>Custos operacionais variáveis</p></div><div class="expense-mini-bars"><i></i><i></i><i></i></div></article>
    <article class="card hover expense-stat v2 green"><div class="expense-stat-icon">${ic('layers')}</div><div><small>Total do Período</small><strong>${money(total)}</strong><p>${filtered.length} lançamento(s)</p></div><div class="expense-mini-bars"><i></i><i></i><i></i></div></article>
    <article class="card hover expense-stat v2 blue"><div class="expense-stat-icon">${ic('bank')}</div><div><small>Fluxo de Caixa</small><strong>${money(cash)}</strong><p>Receitas ${money(revenue)}</p></div><div class="expense-mini-bars"><i></i><i></i><i></i></div></article>
  </div>
  <div class="expense-main-grid v2">
    <section class="card expense-chart-card v2"><div class="expense-section-head"><div><h2>${ic('chart')} Despesas Mensais</h2><p>Fixas e variáveis nos últimos 6 meses</p></div><span class="period-chip">Últimos 6 meses</span></div><div class="expense-chart-shell"><div class="expense-y-axis"><span>${money(maxMonth)}</span><span>${money(maxMonth*.75)}</span><span>${money(maxMonth*.5)}</span><span>${money(maxMonth*.25)}</span><span>R$ 0</span></div><div class="expense-bars-grid v2">${months.map(m=>`<div class="expense-bar-col"><div class="expense-bar-value">${money(m.total)}</div><div class="expense-bar-track" data-tip="${m.label}: ${money(m.total)}"><div class="expense-bar-stack" style="height:${m.total?Math.max(18,m.total/maxMonth*100):3}%"><span class="expense-bar fixed" style="height:${m.total?m.fixed/m.total*100:0}%"></span><span class="expense-bar variable" style="height:${m.total?m.variable/m.total*100:0}%"></span></div></div><small>${m.label}</small></div>`).join('')}</div></div><div class="expense-chart-legend"><span><i class="dot fixed"></i>Fixas</span><span><i class="dot variable"></i>Variáveis</span></div></section>
    <section class="card expense-donut-card v2"><div class="expense-section-head"><div><h2>${ic('layers')} Despesas por Categoria</h2><p>Participação no período</p></div><span class="period-chip">Período</span></div>${cats.length?`<div class="expense-donut-wrap v2"><div class="expense-donut" style="background:conic-gradient(${conic})"><div class="expense-donut-center"><div class="expense-donut-center-inner"><strong>${money(catTotal)}</strong><small>Total do período</small></div></div></div><div class="expense-donut-legend">${cats.map((x,i)=>`<div class="legend-row"><span><i class="dot" style="background:${palette[i%palette.length]}"></i>${esc(x[0])}</span><b>${catTotal?((x[1]/catTotal)*100).toFixed(1).replace('.',',')+'%':'0%'}</b></div>`).join('')}</div></div>`:'<div class="expense-empty-chart">Sem despesas no período.</div>'}</section>
    <aside class="card expense-quick-card v2"><div class="expense-section-head"><div><h2>${ic('bolt')} Ações Rápidas</h2><p>Atalhos do financeiro</p></div></div><button class="expense-action primary" id="expenseNewQuick"><span>${ic('plus')}</span><b>Nova Despesa</b><em>›</em></button><button class="expense-action" id="expenseAttachQuick"><span>${ic('paperclip')}</span><b>Anexar Comprovante</b><em>›</em></button><button class="expense-action" id="expenseExportQuick"><span>${ic('download')}</span><b>Exportar Despesas</b><em>›</em></button><button class="expense-action" id="expenseCategoriesQuick"><span>${ic('layers')}</span><b>Categorias</b><em>›</em></button></aside>
  </div>
  <section class="card expense-table-card v2"><div class="expense-table-head"><div><h2>${ic('report')} Lista de Despesas</h2><p>Edite, exclua e acompanhe cada lançamento</p></div><div class="expense-inline-search"><i>${ic('report')}</i><input id="expenseSearch" value="${esc(state.search)}" placeholder="Buscar descrição, fornecedor ou categoria..."></div></div>${rows?`<div class="table-wrap stock-table-wrap"><table class="table stock-table expense-table v2"><thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th>Fornecedor</th><th>Pagamento</th><th>Valor</th><th>Status</th><th>Ações</th></tr></thead><tbody>${rows}</tbody></table></div>`:'<div class="empty">Nenhuma despesa encontrada.</div>'}</section>`;
  const applyExpenseFilters=()=>{renderDespesas.state={...state,start:$('#expenseStart').value,end:$('#expenseEnd').value,category:$('#expenseCategoryFilter').value,status:$('#expenseStatusFilter').value,search:$('#expenseSearch').value};renderDespesas()};
  $('#expenseApplyFilters').onclick=applyExpenseFilters;
  $('#expenseClearFilters').onclick=()=>{renderDespesas.state={...defaults};renderDespesas()};
  $('#expenseStart').onchange=applyExpenseFilters;
  $('#expenseEnd').onchange=applyExpenseFilters;
  $('#expenseCategoryFilter').onchange=applyExpenseFilters;
  $('#expenseStatusFilter').onchange=applyExpenseFilters;
  let expenseSearchTimer;
  $('#expenseSearch').oninput=e=>{
    const value=e.target.value;
    const cursor=e.target.selectionStart??value.length;
    clearTimeout(expenseSearchTimer);
    expenseSearchTimer=setTimeout(()=>{
      renderDespesas.state={...state,search:value};
      renderDespesas();
      requestAnimationFrame(()=>{
        const input=$('#expenseSearch');
        if(!input)return;
        input.focus({preventScroll:true});
        const pos=Math.min(cursor,input.value.length);
        try{input.setSelectionRange(pos,pos)}catch{}
      });
    },250);
  };
  $('#expenseNewQuick').onclick=()=>expenseForm();
  $('#expenseAttachQuick').onclick=()=>openExpenseAttachmentModal();
  $('#expenseExportQuick').onclick=()=>downloadCSV('despesas.csv',['Data','Categoria','Descrição','Fornecedor','Pagamento','Valor','Status'],filtered.map(e=>[e.date,e.category,e.description,e.supplier,e.payment,e.value,e.status]));
  $('#expenseCategoriesQuick').onclick=()=>openExpenseCategoriesManager();
  
  $$('[data-receipt-expense]').forEach(b=>b.onclick=()=>openExpenseAttachmentModal(data.expenses.find(e=>e.id===b.dataset.receiptExpense)));
  $$('[data-del-expense]').forEach(b=>b.onclick=()=>{const e=data.expenses.find(x=>x.id===b.dataset.delExpense);if(!e||!confirm('Excluir esta despesa?'))return;data.expenses=data.expenses.filter(x=>x!==e);save();renderDespesas()});
}


function formatPhoneBR(v=''){return String(v||'').trim()||'-'}
function debtIsLate(d){return d.status!=='Pago'&&d.due&&new Date(d.due+'T23:59:59')<new Date()}
function debtIsSoon(d){if(d.status==='Pago'||!d.due||debtIsLate(d))return false;const diff=Math.ceil((new Date(d.due+'T23:59:59')-new Date())/86400000);return diff<=7}
function debtStatusLabel(d){if(d.status==='Pago'||Number(d.balance||0)<=0)return 'Pago';if(debtIsLate(d))return 'Em atraso';if(debtIsSoon(d))return 'A vencer';return 'Em dia'}
function debtStatusClass(d){const s=debtStatusLabel(d);return s==='Em atraso'?'danger':s==='A vencer'?'warn':s==='Pago'?'success':'normal'}
function clientInitials(name=''){return String(name).trim().split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase()||'CL'}
function clientOpenDebts(clientId){return data.debts.filter(d=>d.clientId===clientId&&d.status!=='Pago'&&Number(d.balance||0)>0)}
function clientPayments(clientId){const debtIds=new Set(data.debts.filter(d=>d.clientId===clientId).map(d=>d.id));return data.payments.filter(p=>debtIds.has(p.debtId)).slice().sort((a,b)=>String(b.date).localeCompare(String(a.date)))}
function clientForm(c=null){
  modal(`<h3>${c?'Editar':'Novo'} cliente</h3><p class="modal-subtitle">Cadastre apenas os dados necessários para identificar e acompanhar o cliente.</p><div class="form-grid client-form-grid"><label class="full">Nome / Razão social<input id="cName" value="${esc(c?.name||'')}" placeholder="Nome do cliente"></label><label>Telefone<input id="cPhone" value="${esc(c?.phone||'')}" placeholder="(64) 99999-9999"></label><label>E-mail<input id="cEmail" value="${esc(c?.email||'')}" placeholder="cliente@email.com"></label><label>CPF / CNPJ<input id="cDoc" value="${esc(c?.document||'')}" placeholder="CPF ou CNPJ"></label><label>Cidade<input id="cCity" value="${esc(c?.city||'')}" placeholder="Cidade"></label><label class="full">Observações<input id="cObs" value="${esc(c?.obs||'')}" placeholder="Informações adicionais"></label></div><div class="stock-modal-actions"><button class="btn outline" id="cancelClient">Cancelar</button><button class="btn primary" id="saveClient">Salvar cliente</button></div>`);
  $('#cancelClient').onclick=closeModal;
  $('#saveClient').onclick=()=>{
    const name=$('#cName').value.trim();
    if(!name)return toast('Informe o nome do cliente.');
    const obj=c||{id:uid('CLI'),createdAt:now()};
    Object.assign(obj,{name,phone:$('#cPhone').value.trim(),email:$('#cEmail').value.trim(),document:$('#cDoc').value.trim(),city:$('#cCity').value.trim(),obs:$('#cObs').value.trim()});
    if(!c)data.clients.push(obj);
    save();closeModal();toast(c?'Cliente atualizado com sucesso.':'Cliente cadastrado com sucesso.');
    if(page==='clientes')renderClientes(); else if(page==='fiados')renderFiados();
  }
}
function debtForm(d=null,clientId=''){
  if(!data.clients.length)return toast('Cadastre um cliente primeiro.');
  const saleLinked=!!d?.saleId;
  modal(`<h3>${d?'Editar':'Novo'} fiado</h3><p class="modal-subtitle">${saleLinked?'Fiado vinculado a uma venda: altere somente descrição e vencimento.':'Escolha o cliente, informe o valor e defina o vencimento.'}</p><div class="form-grid"><label class="full">Cliente<select id="dClient" ${saleLinked?'disabled':''}>${data.clients.slice().sort((a,b)=>a.name.localeCompare(b.name,'pt-BR')).map(c=>`<option value="${c.id}" ${(c.id===(d?.clientId||clientId))?'selected':''}>${esc(c.name)}</option>`).join('')}</select></label><label class="full">Descrição<input id="dDesc" value="${esc(d?.description||'')}" placeholder="Ex.: Compra de ração, sementes, medicamento..."></label><label>Valor<input id="dValue" type="number" step="0.01" min="0.01" value="${d?.value??0}" ${saleLinked?'disabled':''}></label><label>Data do fiado<input id="dDate" type="date" max="${today()}" value="${esc(String(d?.createdAt||today()).slice(0,10))}" ${saleLinked?'disabled':''}></label><label>Vencimento<input id="dDue" type="date" value="${d?.due||today()}"></label></div><div class="stock-modal-actions"><button class="btn outline" id="cancelDebt">Cancelar</button><button class="btn primary" id="saveDebt">Salvar fiado</button></div>`);
  $('#cancelDebt').onclick=closeModal;
  $('#saveDebt').onclick=()=>{
    const debtDate=$('#dDate').value;
    if(!saleLinked&&!validMovementDate(debtDate))return toast('Informe uma data válida, até hoje.');
    if(!$('#dDue').value||$('#dDue').value<debtDate)return toast('Confira o vencimento do fiado.');
    if(!saleLinked&&d&&data.payments.some(p=>p.debtId===d.id&&String(p.date).slice(0,10)<debtDate))return toast('A data não pode ficar depois de um pagamento.');
    const v=saleLinked?Number(d.value||0):(+$('#dValue').value||0);
    if(v<=0)return toast('Informe o valor do fiado.');
    const obj=d||{id:uid('FIA'),balance:v,status:'Em aberto',createdAt:now()};
    if(!saleLinked){obj.registeredAt=obj.registeredAt||obj.createdAt;obj.createdAt=movementTimestamp(debtDate,obj.createdAt);}
    const oldValue=Number(d?.value||v), oldBalance=Number(d?.balance||v);
    Object.assign(obj,{clientId:saleLinked?d.clientId:$('#dClient').value,description:$('#dDesc').value.trim()||'Venda fiada',value:v,due:$('#dDue').value});
    if(d){
      const paid=Math.max(0,oldValue-oldBalance);
      obj.balance=Math.max(0,v-paid);
      obj.status=obj.balance<=0?'Pago':'Em aberto';
    }else data.debts.push(obj);
    save();closeModal();toast(d?'Fiado atualizado com sucesso.':'Fiado cadastrado com sucesso.');
    if(page==='fiados')renderFiados(); else if(page==='clientes')renderClientes();
  }
}
function paymentForm(d){
  if(!d)return;
  const client=data.clients.find(c=>c.id===d.clientId);
  modal(`<h3>Registrar pagamento</h3><p class="modal-subtitle">Baixe total ou parcialmente o saldo do fiado.</p><div class="mini-grid"><div class="mini"><small>Cliente</small><strong>${esc(client?.name||'Cliente')}</strong></div><div class="mini"><small>Saldo atual</small><strong>${money(d.balance)}</strong></div></div><div class="form-grid"><label>Valor recebido<input id="payValue" type="number" step="0.01" min="0.01" max="${d.balance}" value="${d.balance}"></label><label>Forma de pagamento<select id="payMethod"><option>PIX</option><option>Dinheiro</option><option>Cartão - Crédito</option><option>Cartão - Débito</option><option>Transferência</option></select></label><label>Data<input id="payDate" type="date" value="${today()}"></label><label class="full">Observação<input id="payObs" placeholder="Opcional"></label></div><div class="stock-modal-actions"><button class="btn outline" id="cancelPay">Cancelar</button><button class="btn primary" id="savePay">Registrar pagamento</button></div>`);
  $('#cancelPay').onclick=closeModal;
  $('#savePay').onclick=()=>{
    if(!validMovementDate($('#payDate').value)||$('#payDate').value<String(d.createdAt||'').slice(0,10))return toast('Informe uma data entre a compra e hoje.');
    const v=+$('#payValue').value||0;
    if(v<=0||v>Number(d.balance||0))return toast('Informe um valor válido.');
    d.balance=Math.max(0,Number(d.balance||0)-v);
    d.status=d.balance===0?'Pago':'Em aberto';
    data.payments.push({id:uid('PAG'),registeredAt:now(),debtId:d.id,saleId:d.saleId||'',date:$('#payDate').value,value:v,method:$('#payMethod').value,obs:$('#payObs').value.trim()});
    syncSaleFromDebt(d);
    save();closeModal();renderFiados();
  }
}
function renderClientes(){
  const state=renderClientes.state||{search:'',page:1};
  renderClientes.state=state;
  const withOpen=new Set(data.debts.filter(d=>d.status!=='Pago'&&Number(d.balance||0)>0).map(d=>d.clientId)).size;
  const totalOpen=data.debts.filter(d=>d.status!=='Pago').reduce((a,b)=>a+Number(b.balance||0),0);
  const received=data.payments.reduce((a,b)=>a+Number(b.value||0),0);

  $('#page').innerHTML=`
  <div class="grid client-kpis">
    <article class="card hover stock-stat-card"><div class="stock-stat-icon green">${ic('users')}</div><div class="stock-stat-copy"><small>Clientes Cadastrados</small><strong>${data.clients.length}</strong><div class="trend neutral">Base atual de clientes</div></div><div class="stock-stat-bars"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon amber">${ic('credit')}</div><div class="stock-stat-copy"><small>Com Fiados em Aberto</small><strong>${withOpen}</strong><div class="trend ${withOpen?'warn':'neutral'}">Clientes com saldo pendente</div></div><div class="stock-stat-bars amber"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon emerald">${ic('wallet')}</div><div class="stock-stat-copy"><small>Total a Receber</small><strong>${money(totalOpen)}</strong><div class="trend neutral">Saldo dos fiados em aberto</div></div><div class="stock-stat-bars green"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon blue">${ic('chart')}</div><div class="stock-stat-copy"><small>Pagamentos Recebidos</small><strong>${money(received)}</strong><div class="trend neutral">Histórico de recebimentos</div></div><div class="stock-stat-bars blue"></div></article>
  </div>
  <div class="card clients-main-card">
    <div class="client-page-head"><div><h2>Clientes</h2><p>Cadastre os clientes que compram fiado e acompanhe quem possui saldo em aberto.</p></div><button class="btn primary" id="newClient">${ic('plus')}Novo Cliente</button></div>
    <div class="client-toolbar"><label class="client-search"><i>${ic('report')}</i><input id="clientSearch" value="${esc(state.search)}" autocomplete="off" placeholder="Buscar por nome, telefone, CPF/CNPJ ou cidade..."></label><a class="btn outline" href="fiados.html">${ic('credit')}Ir para Fiados</a></div>
    <div class="table-wrap stock-table-wrap"><table class="table stock-table clients-table"><thead><tr><th>Cliente</th><th>Telefone</th><th>E-mail</th><th>CPF/CNPJ</th><th>Cidade</th><th>Fiados em Aberto</th><th>Ações</th></tr></thead><tbody id="clientsTableBody"></tbody></table></div>
    <div class="stock-pagination" id="clientsPagination"></div>
  </div>`;

  const refreshClientList=()=>{
    const term=state.search.trim().toLowerCase();
    const filtered=data.clients.slice().filter(c=>!term||`${c.name} ${c.phone||''} ${c.email||''} ${c.document||''} ${c.city||''}`.toLowerCase().includes(term)).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
    const perPage=10,pages=Math.max(1,Math.ceil(filtered.length/perPage));
    if(state.page>pages)state.page=pages;
    const start=(state.page-1)*perPage, view=filtered.slice(start,start+perPage);
    const body=$('#clientsTableBody');
    const pagination=$('#clientsPagination');
    if(!body||!pagination)return;
    body.innerHTML=view.map(c=>{const open=clientOpenDebts(c.id).reduce((a,b)=>a+Number(b.balance||0),0);return `<tr><td><div class="client-name-cell"><span class="client-avatar-sm">${clientInitials(c.name)}</span><div><strong>${esc(c.name)}</strong><small>${open>0?'Possui fiado':'Sem pendências'}</small></div></div></td><td>${esc(formatPhoneBR(c.phone))}</td><td>${esc(c.email||'-')}</td><td>${esc(c.document||'-')}</td><td>${esc(c.city||'-')}</td><td><strong class="${open>0?'client-debt-value':''}">${money(open)}</strong></td><td><div class="stock-actions"><button class="icon-btn" data-new-debt-client="${c.id}" title="Nova venda fiada">${ic('cart')}</button><button class="icon-btn" data-edit-client="${c.id}" title="Editar">${ic('edit')}</button><button class="icon-btn danger" data-del-client="${c.id}" title="Excluir">${ic('trash')}</button></div></td></tr>`}).join('')||`<tr><td colspan="7"><div class="empty stock-empty-inline">Nenhum cliente encontrado.</div></td></tr>`;
    pagination.innerHTML=`<span>Exibindo ${filtered.length?start+1:0} a ${Math.min(start+perPage,filtered.length)} de ${filtered.length} cliente(s)</span><div class="stock-page-buttons">${Array.from({length:pages},(_,i)=>i+1).map(n=>`<button class="${n===state.page?'active':''}" data-client-page="${n}">${n}</button>`).join('')}</div>`;

    $$('[data-client-page]').forEach(b=>b.onclick=()=>{state.page=+b.dataset.clientPage;refreshClientList()});
    $$('[data-new-debt-client]').forEach(b=>b.onclick=()=>{sessionStorage.setItem('pdv_prefill_client',b.dataset.newDebtClient);location.href='vendas.html'});
    $$('[data-del-client]').forEach(b=>b.onclick=()=>{const c=data.clients.find(x=>x.id===b.dataset.delClient);if(!c||!confirm(`Excluir ${c.name}?`))return;if(data.debts.some(d=>d.clientId===c.id)||data.sales.some(s=>s.clientId===c.id))return toast('Cliente possui histórico de vendas/fiados e não pode ser excluído.');data.clients=data.clients.filter(x=>x!==c);save();refreshClientList()});
  };

  $('#newClient').onclick=()=>clientForm();

  // Busca de Clientes: mantém o mesmo input no DOM, preserva foco/cursor
  // e aplica um debounce curto para evitar qualquer perda de foco durante a digitação.
  const clientSearchInput=$('#clientSearch');
  let clientSearchTimer=null;
  const updateClientSearch=()=>{
    if(!clientSearchInput)return;
    const value=clientSearchInput.value;
    const cursor=clientSearchInput.selectionStart ?? value.length;
    state.search=value;
    state.page=1;
    refreshClientList();

    // Garantia extra: a tabela pode ser redesenhada, mas o foco continua na pesquisa.
    requestAnimationFrame(()=>{
      if(!document.body.contains(clientSearchInput))return;
      clientSearchInput.focus({preventScroll:true});
      try{clientSearchInput.setSelectionRange(cursor,cursor)}catch(_){ }
    });
  };

  clientSearchInput.addEventListener('input',()=>{
    clearTimeout(clientSearchTimer);
    clientSearchTimer=setTimeout(updateClientSearch,80);
  });
  clientSearchInput.addEventListener('keydown',e=>{
    // Evita que Enter dispare qualquer ação inesperada e retire o foco da busca.
    if(e.key==='Enter')e.preventDefault();
  });

  refreshClientList();
}
function renderFiadosLegacy(){
  const state=renderFiados.state||{search:'',status:'Todos',due:'Todos',selectedClientId:'',page:1};
  renderFiados.state=state;
  const open=data.debts.filter(d=>d.status!=='Pago'&&Number(d.balance||0)>0);
  const late=open.filter(debtIsLate);
  const now=new Date(),weekAgo=new Date(now.getTime()-7*86400000);
  const weeklyReceived=data.payments.filter(p=>new Date((p.date||today())+'T00:00:00')>=weekAgo).reduce((a,b)=>a+Number(b.value||0),0);
  const dueSoon=open.filter(debtIsSoon).reduce((a,b)=>a+Number(b.balance||0),0);
  const term=state.search.trim().toLowerCase();
  let filtered=data.debts.slice().filter(d=>{
    const c=data.clients.find(x=>x.id===d.clientId);
    const hit=!term||`${c?.name||''} ${c?.phone||''} ${c?.document||''} ${d.description||''}`.toLowerCase().includes(term);
    const statusLabel=debtStatusLabel(d);
    const statusHit=state.status==='Todos'||statusLabel===state.status;
    let dueHit=true;
    if(state.due==='Vencidos')dueHit=debtIsLate(d);
    if(state.due==='Próximos 7 dias')dueHit=debtIsSoon(d);
    if(state.due==='Pagos')dueHit=d.status==='Pago';
    return hit&&statusHit&&dueHit;
  }).sort((a,b)=>String(a.due||'9999').localeCompare(String(b.due||'9999')));
  const perPage=8,pages=Math.max(1,Math.ceil(filtered.length/perPage));if(state.page>pages)state.page=pages;
  const start=(state.page-1)*perPage, view=filtered.slice(start,start+perPage);
  if(!state.selectedClientId){const first=view[0]||open[0]||data.debts[0];state.selectedClientId=first?.clientId||data.clients[0]?.id||''}
  const selectedClient=data.clients.find(c=>c.id===state.selectedClientId)||null;
  const selectedDebts=selectedClient?data.debts.filter(d=>d.clientId===selectedClient.id):[];
  const selectedOpen=selectedDebts.filter(d=>d.status!=='Pago'&&Number(d.balance||0)>0);
  const selectedLate=selectedOpen.filter(debtIsLate).reduce((a,b)=>a+Number(b.balance||0),0);
  const selectedSoon=selectedOpen.filter(d=>!debtIsLate(d)).reduce((a,b)=>a+Number(b.balance||0),0);
  const selectedTotal=selectedOpen.reduce((a,b)=>a+Number(b.balance||0),0);
  const payments=selectedClient?clientPayments(selectedClient.id):[];
  $('#page').innerHTML=`
  <div class="grid debt-kpis">
    <article class="card hover stock-stat-card"><div class="stock-stat-icon green">${ic('wallet')}</div><div class="stock-stat-copy"><small>Total em Aberto</small><strong>${money(open.reduce((a,b)=>a+Number(b.balance||0),0))}</strong><div class="trend neutral">Saldo atual dos fiados</div></div><div class="stock-stat-bars"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon rose">${ic('users')}</div><div class="stock-stat-copy"><small>Clientes com Atraso</small><strong>${new Set(late.map(x=>x.clientId)).size}</strong><div class="trend ${late.length?'bad':'neutral'}">${late.length?`${late.length} conta(s) vencida(s)`:'Nenhum atraso'}</div></div><div class="stock-stat-bars rose"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon emerald">${ic('chart')}</div><div class="stock-stat-copy"><small>Recebimentos da Semana</small><strong>${money(weeklyReceived)}</strong><div class="trend neutral">Últimos 7 dias</div></div><div class="stock-stat-bars green"></div></article>
    <article class="card hover stock-stat-card"><div class="stock-stat-icon amber">${ic('clock')}</div><div class="stock-stat-copy"><small>A Vencer em 7 Dias</small><strong>${money(dueSoon)}</strong><div class="trend ${dueSoon?'warn':'neutral'}">Próximos vencimentos</div></div><div class="stock-stat-bars amber"></div></article>
  </div>
  <div class="debt-workspace">
    <div class="card debt-list-card">
      <div class="debt-tabs"><a class="active" href="fiados.html">${ic('credit')}Contas a Receber (Fiados)</a><a href="clientes.html">${ic('users')}Clientes</a><button class="btn primary" id="newDebt">${ic('cart')}Nova Venda Fiada</button></div>
      <div class="debt-toolbar"><label class="debt-search"><i>${ic('report')}</i><input id="debtSearch" value="${esc(state.search)}" placeholder="Buscar cliente, telefone, CPF/CNPJ ou descrição..."></label><select id="debtStatus"><option ${state.status==='Todos'?'selected':''}>Todos</option><option ${state.status==='Em atraso'?'selected':''}>Em atraso</option><option ${state.status==='A vencer'?'selected':''}>A vencer</option><option ${state.status==='Em dia'?'selected':''}>Em dia</option><option ${state.status==='Pago'?'selected':''}>Pago</option></select><select id="debtDue"><option ${state.due==='Todos'?'selected':''}>Todos</option><option ${state.due==='Vencidos'?'selected':''}>Vencidos</option><option ${state.due==='Próximos 7 dias'?'selected':''}>Próximos 7 dias</option><option ${state.due==='Pagos'?'selected':''}>Pagos</option></select></div>
      <div class="table-wrap debt-table-wrap"><table class="table debt-table"><thead><tr><th>Cliente</th><th>Telefone</th><th>Vencimento</th><th>Valor</th><th>Saldo</th><th>Status</th><th>Ações</th></tr></thead><tbody>${view.map(d=>{const c=data.clients.find(x=>x.id===d.clientId);const status=debtStatusLabel(d);const days=d.due?Math.ceil((new Date(d.due+'T23:59:59')-new Date())/86400000):null;return `<tr class="${state.selectedClientId===d.clientId?'selected-row':''}" data-select-client="${d.clientId}"><td><div class="client-name-cell"><span class="client-avatar-sm">${clientInitials(c?.name||'CL')}</span><strong>${esc(c?.name||'Cliente')}</strong></div></td><td>${esc(formatPhoneBR(c?.phone))}</td><td>${esc(dateBR(d.due))}${days!==null&&d.status!=='Pago'?`<small class="due-note ${days<0?'late':''}">${days<0?`${Math.abs(days)} dia(s) de atraso`:`${days} dia(s)`}</small>`:''}</td><td>${money(d.value)}</td><td><strong>${money(d.balance)}</strong></td><td><span class="debt-status ${debtStatusClass(d)}">${status}</span></td><td><div class="stock-actions">${d.status!=='Pago'?`<button class="icon-btn" data-pay-debt="${d.id}" title="Registrar pagamento">${ic('wallet')}</button>`:''}<button class="icon-btn" data-edit-debt="${d.id}" title="Editar">${ic('edit')}</button><button class="icon-btn danger" data-del-debt="${d.id}" title="Excluir">${ic('trash')}</button></div></td></tr>`}).join('')||`<tr><td colspan="7"><div class="empty stock-empty-inline">Nenhum fiado encontrado.</div></td></tr>`}</tbody></table></div>
      <div class="stock-pagination"><span>Exibindo ${filtered.length?start+1:0} a ${Math.min(start+perPage,filtered.length)} de ${filtered.length} registro(s)</span><div class="stock-page-buttons">${Array.from({length:pages},(_,i)=>i+1).map(n=>`<button class="${n===state.page?'active':''}" data-debt-page="${n}">${n}</button>`).join('')}</div></div>
    </div>
    <aside class="card debt-client-card">${selectedClient?`<div class="debt-client-head"><div class="client-avatar-lg">${clientInitials(selectedClient.name)}</div><div><h2>${esc(selectedClient.name)}</h2><span class="client-active-badge">Cliente ativo</span></div></div><div class="client-contact-list"><div>${ic('users')}<span>${esc(formatPhoneBR(selectedClient.phone))}</span></div><div>${ic('report')}<span>${esc(selectedClient.email||'-')}</span></div><div>${ic('report')}<span>${esc(selectedClient.document||'-')}</span></div><div>${ic('report')}<span>${esc(selectedClient.city||'-')}</span></div></div><div class="client-debt-summary"><div class="danger"><small>Total em Aberto</small><strong>${money(selectedTotal)}</strong></div><div class="danger"><small>Em Atraso</small><strong>${money(selectedLate)}</strong></div><div class="success"><small>A Vencer</small><strong>${money(selectedSoon)}</strong></div></div><div class="client-debt-actions"><button class="btn primary" id="paySelectedClient">${ic('wallet')}Registrar Pagamento</button><button class="btn outline" id="newSelectedDebt">${ic('cart')}Nova Venda Fiada</button><button class="btn outline" id="editSelectedClient">${ic('edit')}Editar Cliente</button><a class="btn outline" href="clientes.html">${ic('users')}Ver Cadastro</a></div><div class="client-history-tabs"><button class="active">Compras Fiadas em Aberto</button></div><div class="client-sale-lines">${selectedOpen.slice(0,4).map(d=>{const s=data.sales.find(x=>x.id===d.saleId);return `<div class="client-sale-line"><div><strong>${esc(s?String(s.id).slice(-6):'Fiado')}</strong><small>${esc((s?.lines||[]).map(l=>`${l.qty}x ${l.name}`).join(', ')||d.description||'Venda fiada')}</small></div><span>${money(d.balance)}</span></div>`}).join('')||'<div class="small-empty">Nenhuma compra fiada em aberto.</div>'}</div><div class="client-history-tabs"><button class="active">Histórico de Pagamentos</button></div><div class="client-payment-history">${payments.slice(0,6).map(p=>`<div class="payment-history-row"><span>${esc(dateBR(p.date))}</span><span>${esc(p.method||'Pagamento')}</span><strong>${money(p.value)}</strong></div>`).join('')||'<div class="small-empty">Nenhum pagamento registrado.</div>'}</div>`:`<div class="empty client-detail-empty">Cadastre um cliente para começar a controlar os fiados.</div>`}</aside>
  </div>`;
  $('#newDebt').onclick=()=>location.href='vendas.html';
  let debtSearchTimer;
  $('#debtSearch').oninput=e=>{
    const value=e.target.value;
    const cursor=e.target.selectionStart??value.length;
    state.search=value;
    state.page=1;
    clearTimeout(debtSearchTimer);
    debtSearchTimer=setTimeout(()=>{
      renderFiados();
      requestAnimationFrame(()=>{
        const input=$('#debtSearch');
        if(!input)return;
        input.focus({preventScroll:true});
        const pos=Math.min(cursor,input.value.length);
        try{input.setSelectionRange(pos,pos)}catch{}
      });
    },180);
  };
  $('#debtStatus').onchange=e=>{state.status=e.target.value;state.page=1;renderFiados()};
  $('#debtDue').onchange=e=>{state.due=e.target.value;state.page=1;renderFiados()};
  $$('[data-debt-page]').forEach(b=>b.onclick=()=>{state.page=+b.dataset.debtPage;renderFiados()});
  $$('[data-select-client]').forEach(row=>row.onclick=e=>{if(e.target.closest('button'))return;state.selectedClientId=row.dataset.selectClient;renderFiados()});
  
  $$('[data-pay-debt]').forEach(b=>b.onclick=()=>paymentForm(data.debts.find(d=>d.id===b.dataset.payDebt)));
  $$('[data-del-debt]').forEach(b=>b.onclick=()=>{const d=data.debts.find(x=>x.id===b.dataset.delDebt);if(!d)return;if(d.saleId)return toast('Este fiado foi criado por uma venda e deve ser preservado no histórico.');if(!confirm('Excluir este fiado?'))return;data.payments=data.payments.filter(p=>p.debtId!==d.id);data.debts=data.debts.filter(x=>x!==d);save();renderFiados()});
  if(selectedClient){
    $('#newSelectedDebt').onclick=()=>{sessionStorage.setItem('pdv_prefill_client',selectedClient.id);location.href='vendas.html'};
    $('#editSelectedClient').onclick=()=>clientForm(selectedClient);
    $('#paySelectedClient').onclick=()=>{const d=selectedOpen.sort((a,b)=>String(a.due).localeCompare(String(b.due)))[0];if(!d)return toast('Este cliente não possui fiados em aberto.');paymentForm(d)};
  }
}

// Visão consolidada: uma linha por ID de cliente, sem modificar os registros financeiros.
function dcLineTotal(l){return Math.round((Number(l.qty)*Number(l.price)-Number(l.discount||0))*100)/100;}
function dcRecalcDebt(s,d){s.total=Math.round(s.lines.reduce((a,l)=>a+dcLineTotal(l),0)*100)/100;s.items=s.lines.reduce((a,l)=>a+Number(l.qty),0);d.value=s.total;d.balance=s.total;d.description='Venda fiada • '+s.lines.map(l=>`${l.qty}x ${l.name}`).join(', ');d.status=s.total>0?'Em aberto':'Pago';s.receivedAmount=0;s.financialStatus=s.total>0?'Em aberto':'Recebida';}
function dcRemoveEmpty(s,d){if(!s.lines.length){data.sales=data.sales.filter(x=>x.id!==s.id);data.debts=data.debts.filter(x=>x.id!==d.id);}else dcRecalcDebt(s,d);}
function dcDebtItem(debtId,index,action){const d=data.debts.find(x=>x.id===debtId),s=data.sales.find(x=>x.id===d?.saleId),l=s?.lines?.[index];if(!l)return;if(debtPayments(d.id).length||Number(d.balance)!==Number(d.value)||d.status==='Pago')return toast('Este fiado possui pagamentos ou está quitado. Ajuste o financeiro antes de alterar itens.');
 const finish=()=>{save();closeModal();renderFiados();};
 if(action==='delete'){if(!confirm('Excluir apenas este produto e devolver a quantidade ao estoque?'))return;restoreSaleLineStock(l);s.lines.splice(index,1);dcRemoveEmpty(s,d);return finish();}
 if(action==='transfer'){modal(`<h3>Transferir produto</h3><p>${esc(l.name)} · ${money(dcLineTotal(l))}</p><label>Cliente de destino<select id="dcTarget"><option value="">Selecione</option>${data.clients.filter(c=>c.id!==d.clientId).map(c=>`<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label><button class="btn primary" id="dcApply">Transferir</button>`);$('#dcApply').onclick=()=>{const id=$('#dcTarget').value;if(!data.clients.some(c=>c.id===id)||id===d.clientId)return toast('Selecione outro cliente.');if(!confirm('Transferir este produto sem movimentar estoque?'))return;const ns={...s,id:uid('VEN'),clientId:id,client:clientName(id),lines:[{...l}]};const nd={...d,id:uid('FIA'),saleId:ns.id,clientId:id};dcRecalcDebt(ns,nd);data.sales.push(ns);data.debts.push(nd);s.lines.splice(index,1);dcRemoveEmpty(s,d);finish();};return;}
 const options=data.products.flatMap(p=>productSaleUnits(p).map(u=>({p,u})));let selected=options.findIndex(x=>x.p.id===l.productId&&x.u.mode===(lineUsesFraction(l,x.p)?'fraction':'package'));
 modal(`<h3>Editar produto do fiado</h3><div class="form-grid"><label>Produto / unidade<select id="dcProduct"><option value="-1">${esc(l.name)} (original)</option>${options.map((x,i)=>`<option value="${i}" ${i===selected?'selected':''}>${esc(x.p.name)} · ${esc(x.u.unit)} · ${esc(x.u.mode==='fraction'?'Fracionado':'Embalagem')}</option>`).join('')}</select></label><label>Quantidade<input id="dcQty" type="number" min="0.001" step="0.001" value="${l.qty}"></label><label>Preço unitário<input id="dcPrice" type="number" min="0" step="0.01" value="${l.price}"></label><label>Desconto total<input id="dcDiscount" type="number" min="0" step="0.01" value="${l.discount||0}"></label></div><button class="btn primary" id="dcApply">Salvar produto</button>`);
 $('#dcProduct').onchange=()=>{const x=options[Number($('#dcProduct').value)];if(x)$('#dcPrice').value=x.u.price;};$('#dcApply').onclick=()=>{const x=options[Number($('#dcProduct').value)],q=Number($('#dcQty').value),price=Number($('#dcPrice').value),discount=Number($('#dcDiscount').value);const unit=x?.u.unit||l.unit;if(!(q>0)||(!isFractionalUnit(unit)&&!Number.isInteger(q))||!Number.isFinite(price)||price<0||!Number.isFinite(discount)||discount<0||discount>q*price)return toast('Confira quantidade, preço e desconto.');let nl={...l,qty:q,price,discount};if(x&&(x.p.id!==l.productId||x.u.mode!==(lineUsesFraction(l,x.p)?'fraction':'package'))){const cost=Number(x.p.cost||0),size=Number(x.p.packageSize||0);nl={...nl,productId:x.p.id,name:x.p.name,unit:x.u.unit,stockMode:x.u.mode,photo:x.p.photo||'',packageCostSnapshot:cost,packageSizeSnapshot:size,unitCostSnapshot:x.u.mode==='fraction'&&size>0?cost/size:cost};}const changed=nl.productId!==l.productId||nl.stockMode!==l.stockMode||nl.qty!==l.qty;if(changed){if(!data.products.some(p=>p.id===nl.productId))return toast('Produto não está no estoque.');restoreSaleLineStock(l);const applied=applySaleStock([nl]);if(!applied.ok){deductSaleLineStock(l);return toast('Estoque insuficiente.');}}s.lines[index]=nl;dcRecalcDebt(s,d);finish();};
}
function dcDebtPdf(client,debts){const open=debts.filter(d=>Number(d.balance)>0);if(!open.length)return toast('Sem fiados em aberto.');modal(`<h3>Demonstrativo de fiado</h3><label>Validade do documento<input id="dcValid" type="date" min="${today()}" value="${dueFromDate(today(),7)}"></label><button class="btn primary" id="dcPdfGo">Baixar PDF</button>`);$('#dcPdfGo').onclick=()=>{const valid=$('#dcValid').value;if(!valid||valid<today())return toast('Informe uma validade válida.');const rows=[];for(const d of open){const s=data.sales.find(x=>x.id===d.saleId);const date=dateBR(String(s?.date||d.createdAt||'').slice(0,10));for(const l of s?.lines||[])rows.push([date,l.name,`${l.qty} ${l.unit||''}`,money(l.price),money(dcLineTotal(l)),dateBR(d.due||'')]);if(!s?.lines?.length)rows.push([date,d.description||'Fiado manual','—','—',money(d.value),dateBR(d.due||'')]);}const pages=[];for(let i=0;i<rows.length;i+=23){let c='0.04 0.28 0.17 rg 0 780 595 62 re f\n';const text=(x,y,v,size=10,bold=false,color='0 0 0')=>`BT /${bold?'F2':'F1'} ${size} Tf ${color} rg ${x} ${y} Td (${pdfEsc(String(v))}) Tj ET\n`;c+=text(34,813,data.settings.store||'D Chácara Empório',19,true,'1 1 1');c+=text(34,792,'DEMONSTRATIVO DE FIADO',11,true,'1 1 1');c+=text(34,755,`Cliente: ${client.name}  |  ${client.phone||''}`,12,true);c+=text(34,735,`Emissão: ${dateBR(today())}   Validade: ${dateBR(valid)}`);c+=text(34,715,`${data.settings.city||''} - ${data.settings.state||''}  |  ${data.settings.phone||''}`);const xs=[34,100,292,350,424,500];['Compra','Produto','Qtd.','Unitário','Total','Vencimento'].forEach((v,j)=>c+=text(xs[j],686,v,9,true));rows.slice(i,i+23).forEach((r,k)=>{const y=663-k*22;r.forEach((v,j)=>c+=text(xs[j],y,j===1?pdfTruncate(String(v),32):v,8));c+=`0.88 G 34 ${y-7} m 561 ${y-7} l S\n`;});if(i+23>=rows.length){const total=open.reduce((a,d)=>a+Number(d.value),0),bal=open.reduce((a,d)=>a+Number(d.balance),0);c+=text(34,115,`Compras em aberto: ${money(total)}   Pagamentos: ${money(total-bal)}`,11);c+=text(34,93,`SALDO PENDENTE: ${money(bal)}`,15,true);c+=text(34,70,'Validade do documento não altera o vencimento da dívida.',9);}c+=text(34,35,`Página ${pages.length+1} de ${Math.ceil(rows.length/23)}`,9);pages.push(c);}const url=URL.createObjectURL(makeSimplePdf(pages));const a=document.createElement('a');a.href=url;a.download='fiado-'+client.name.replace(/[^\w-]+/g,'-')+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);closeModal();};}
function renderFiados(){
  const state=renderFiados.state||(renderFiados.state={search:'',status:'Todos',due:'Todos',page:1,clientId:''});
  const open=data.debts.filter(d=>debtStatusLabel(d)!=='Pago');
  const late=open.filter(debtIsLate);
  const total=open.reduce((s,d)=>s+Number(d.balance||0),0);
  const lateTotal=late.reduce((s,d)=>s+Number(d.balance||0),0);
  const soonTotal=open.filter(debtIsSoon).reduce((s,d)=>s+Number(d.balance||0),0);
  const fmtDate=v=>v?dateBR(String(v).slice(0,10)):'-';
  const saleFor=d=>data.sales.find(s=>s.id===d.saleId);
  const debtItems=d=>{
    const sale=saleFor(d);
    return (sale?.lines||[]).map(l=>`${l.qty}x ${l.name}`).join(', ')||d.description||'Venda fiada';
  };
  const clientDebts=id=>data.debts.filter(d=>d.clientId===id);
  const matching=data.debts.filter(d=>{
    const c=data.clients.find(x=>x.id===d.clientId);
    const term=state.search.trim().toLocaleLowerCase('pt-BR');
    const text=`${c?.name||''} ${c?.phone||''} ${c?.document||''} ${d.description||''} ${debtItems(d)}`.toLocaleLowerCase('pt-BR');
    if(term&&!text.includes(term))return false;
    if(state.status!=='Todos'&&debtStatusLabel(d)!==state.status)return false;
    if(state.due==='Vencidos'&&!debtIsLate(d))return false;
    if(state.due==='Próximos 7 dias'&&!debtIsSoon(d))return false;
    if(state.due==='Pagos'&&debtStatusLabel(d)!=='Pago')return false;
    return true;
  });
  const ids=[...new Set(matching.map(d=>d.clientId))];
  const clients=ids.map(id=>{
    const c=data.clients.find(x=>x.id===id);
    const all=clientDebts(id),pending=all.filter(d=>debtStatusLabel(d)!=='Pago');
    const balances=pending.reduce((s,d)=>s+Number(d.balance||0),0);
    const earliest=pending.filter(d=>d.due).sort((a,b)=>String(a.due).localeCompare(String(b.due)))[0];
    const status=pending.some(debtIsLate)?'Em atraso':pending.some(debtIsSoon)?'A vencer':pending.length?'Em dia':'Pago';
    return {id,c,all,pending,balances,earliest,status};
  }).sort((a,b)=>a.status==='Em atraso'&&b.status!=='Em atraso'?-1:b.status==='Em atraso'&&a.status!=='Em atraso'?1:(a.c?.name||'').localeCompare(b.c?.name||'','pt-BR'));
  const perPage=10,pages=Math.max(1,Math.ceil(clients.length/perPage));
  state.page=Math.min(state.page,pages);
  const start=(state.page-1)*perPage,visible=clients.slice(start,start+perPage);
  const selected=data.clients.find(c=>c.id===state.clientId);
  const selectedDebts=selected?clientDebts(selected.id).slice().sort((a,b)=>String(b.createdAt||b.due||'').localeCompare(String(a.createdAt||a.due||''))):[];
  const payments=selected?clientPayments(selected.id):[];
  const control=`<div class="debt-tabs"><a class="active" href="fiados.html">${ic('credit')}Contas a Receber (Fiados)</a><a href="clientes.html">${ic('users')}Clientes</a><button class="btn primary" id="newDebt">${ic('cart')}Nova Venda Fiada</button></div>`;
  const kpis=`<div class="grid debt-kpis">
    <article class="card stock-stat-card"><div class="stock-stat-copy"><small>Total em Aberto</small><strong>${money(total)}</strong></div></article>
    <article class="card stock-stat-card"><div class="stock-stat-copy"><small>Em Atraso</small><strong>${money(lateTotal)}</strong><div class="trend bad">${new Set(late.map(d=>d.clientId)).size} cliente(s)</div></div></article>
    <article class="card stock-stat-card"><div class="stock-stat-copy"><small>A Vencer em 7 Dias</small><strong>${money(soonTotal)}</strong></div></article>
    <article class="card stock-stat-card"><div class="stock-stat-copy"><small>Clientes com Fiados</small><strong>${new Set(data.debts.map(d=>d.clientId)).size}</strong></div></article>
  </div>`;
  let body='';
  if(selected){
    const pending=selectedDebts.filter(d=>debtStatusLabel(d)!=='Pago');
    const pendingSum=pending.reduce((s,d)=>s+Number(d.balance||0),0);
    const overdue=pending.filter(debtIsLate).reduce((s,d)=>s+Number(d.balance||0),0);
    body=`<div class="card debt-client-full">
      <div class="debt-detail-top"><button class="btn outline" id="backDebtClients">${ic('arrow-left')} Voltar aos clientes</button><h2>${esc(selected.name)}</h2><span class="client-active-badge">${selectedDebts.length} compra(s)</span></div>
      <div class="client-contact-list"><div>${ic('users')} ${esc(formatPhoneBR(selected.phone))}</div><div>CPF/CNPJ: ${esc(selected.document||'-')}</div></div>
      <div class="client-debt-summary"><div class="danger"><small>Total em aberto</small><strong>${money(pendingSum)}</strong></div><div class="danger"><small>Em atraso</small><strong>${money(overdue)}</strong></div><div class="success"><small>A vencer</small><strong>${money(pendingSum-overdue)}</strong></div></div>
      <div class="debt-detail-actions"><button class="btn primary" id="clientNewSale">${ic('cart')} Nova Venda Fiada</button><button class="btn outline" id="clientEdit">${ic('edit')} Editar Cliente</button></div>
      <button class="btn primary" id="dcDebtPdf">Gerar relatório PDF</button><h3>Histórico de compras e vencimentos</h3>
      <div class="table-wrap"><table class="table debt-table"><thead><tr><th>Compra</th><th>Produtos / descrição</th><th>Vencimento</th><th>Valor</th><th>Saldo</th><th>Status</th><th>Ações</th></tr></thead><tbody>${selectedDebts.map(d=>{
        const sale=saleFor(d),status=debtStatusLabel(d);
        return `<tr><td>${esc(fmtDate(sale?.date||d.createdAt))}<small class="due-note">${esc(sale?.id?String(sale.id).slice(-8):'Registro manual')}</small></td><td class="debt-products">${sale?.lines?.length?sale.lines.map((l,i)=>`<div style="padding:8px 0;border-bottom:1px solid #ddd"><strong>${esc(l.name)}</strong><br>${esc(String(l.qty))} ${esc(l.unit||'')} · ${money(l.price)} · Total ${money(dcLineTotal(l))}<div style="display:flex;flex-wrap:wrap;gap:4px">${['edit','delete','transfer'].map((a,j)=>`<button class="btn outline" data-dc-item="${esc(d.id)}" data-dc-index="${i}" data-dc-action="${a}">${['Editar','Excluir','Transferir'][j]}</button>`).join('')}</div></div>`).join(''):esc(debtItems(d))}</td><td>${esc(fmtDate(d.due))}</td><td>${money(d.value)}</td><td><strong>${money(d.balance)}</strong></td><td><span class="debt-status ${debtStatusClass(d)}">${status}</span></td><td><div class="stock-actions">${status!=='Pago'?`<button class="icon-btn" data-pay-debt="${esc(d.id)}" title="Registrar pagamento">${ic('wallet')}</button>`:''}<button class="icon-btn" data-edit-debt="${esc(d.id)}" title="Editar vencimento ou fiado">${ic('edit')}</button>${!d.saleId?`<button class="icon-btn danger" data-del-debt="${esc(d.id)}" title="Excluir fiado manual">${ic('trash')}</button>`:''}</div></td></tr>`;
      }).join('')||'<tr><td colspan="7">Nenhuma compra registrada.</td></tr>'}</tbody></table></div>
      <h3>Histórico de pagamentos</h3><div class="table-wrap"><table class="table debt-table"><thead><tr><th>Data</th><th>Forma</th><th>Valor</th><th>Observação</th></tr></thead><tbody>${payments.map(p=>`<tr><td>${esc(fmtDate(p.date))}</td><td>${esc(p.method||'-')}</td><td>${money(p.value)}</td><td>${esc(p.obs||'-')}</td></tr>`).join('')||'<tr><td colspan="4">Nenhum pagamento registrado.</td></tr>'}</tbody></table></div>
    </div>`;
  }else{
    body=`<div class="card debt-list-card">${control}
      <div class="debt-toolbar"><label class="debt-search"><i>${ic('report')}</i><input id="debtSearch" value="${esc(state.search)}" placeholder="Buscar cliente, telefone, CPF/CNPJ ou produto..."></label><select id="debtStatus">${['Todos','Em atraso','A vencer','Em dia','Pago'].map(s=>`<option ${state.status===s?'selected':''}>${s}</option>`).join('')}</select><select id="debtDue">${['Todos','Vencidos','Próximos 7 dias','Pagos'].map(s=>`<option ${state.due===s?'selected':''}>${s}</option>`).join('')}</select></div>
      <div class="table-wrap"><table class="table debt-table"><thead><tr><th>Cliente</th><th>Telefone</th><th>Compras</th><th>Próximo vencimento</th><th>Saldo em aberto</th><th>Status</th><th>Detalhes</th></tr></thead><tbody>${visible.map(x=>`<tr data-open-debt-client="${esc(x.id)}"><td><div class="client-name-cell"><span class="client-avatar-sm">${clientInitials(x.c?.name||'CL')}</span><strong>${esc(x.c?.name||'Cliente não cadastrado')}</strong></div></td><td>${esc(formatPhoneBR(x.c?.phone))}</td><td>${x.all.length}</td><td>${esc(fmtDate(x.earliest?.due))}</td><td><strong>${money(x.balances)}</strong></td><td><span class="debt-status ${x.status==='Em atraso'?'danger':x.status==='A vencer'?'warn':x.status==='Pago'?'success':'normal'}">${x.status}</span></td><td><button class="btn outline" data-open-detail="${esc(x.id)}">Ver histórico</button></td></tr>`).join('')||'<tr><td colspan="7">Nenhum cliente encontrado.</td></tr>'}</tbody></table></div>
      <div class="stock-pagination"><span>Exibindo ${clients.length?start+1:0} a ${Math.min(start+perPage,clients.length)} de ${clients.length} cliente(s)</span><div class="stock-page-buttons">${Array.from({length:pages},(_,i)=>i+1).map(n=>`<button class="${n===state.page?'active':''}" data-debt-page="${n}">${n}</button>`).join('')}</div></div>
    </div>`;
  }
  $('#page').innerHTML=kpis+body;
  if($('#newDebt'))$('#newDebt').onclick=()=>location.href='vendas.html';
  if(selected){
    $('#dcDebtPdf').onclick=()=>dcDebtPdf(selected,selectedDebts);$$('[data-dc-item]').forEach(b=>b.onclick=()=>dcDebtItem(b.dataset.dcItem,Number(b.dataset.dcIndex),b.dataset.dcAction));
    $('#backDebtClients').onclick=()=>{state.clientId='';renderFiados()};
    $('#clientNewSale').onclick=()=>{sessionStorage.setItem('pdv_prefill_client',selected.id);location.href='vendas.html'};
    $('#clientEdit').onclick=()=>clientForm(selected);
    $$('[data-pay-debt]').forEach(b=>b.onclick=()=>paymentForm(data.debts.find(d=>d.id===b.dataset.payDebt)));
    $$('[data-edit-debt]').forEach(b=>b.onclick=()=>debtForm(data.debts.find(d=>d.id===b.dataset.editDebt)));
    $$('[data-del-debt]').forEach(b=>b.onclick=()=>{const d=data.debts.find(x=>x.id===b.dataset.delDebt);if(!d||d.saleId||!confirm('Excluir este fiado manual?'))return;data.payments=data.payments.filter(p=>p.debtId!==d.id);data.debts=data.debts.filter(x=>x!==d);save();renderFiados()});
  }else{
    const input=$('#debtSearch');let timer;
    input.oninput=e=>{state.search=e.target.value;state.page=1;const pos=e.target.selectionStart;clearTimeout(timer);timer=setTimeout(()=>{renderFiados();const next=$('#debtSearch');next?.focus();try{next?.setSelectionRange(pos,pos)}catch(_){}},160)};
    $('#debtStatus').onchange=e=>{state.status=e.target.value;state.page=1;renderFiados()};
    $('#debtDue').onchange=e=>{state.due=e.target.value;state.page=1;renderFiados()};
    $$('[data-debt-page]').forEach(b=>b.onclick=()=>{state.page=Number(b.dataset.debtPage);renderFiados()});
    $$('[data-open-debt-client]').forEach(row=>row.onclick=()=>{state.clientId=row.dataset.openDebtClient;renderFiados()});
  }
}
function analyticsDate(v){return String(v||'').slice(0,10)}
function analyticsInRange(v,start,end){const d=analyticsDate(v);return (!start||d>=start)&&(!end||d<=end)}
function analyticsMonthKey(v){return analyticsDate(v).slice(0,7)}
function analyticsMonthLabel(key){if(!key)return'-';const [y,m]=key.split('-');const names=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];return `${names[Number(m)-1]}/${String(y).slice(-2)}`}
function analyticsProduct(productId){return data.products.find(p=>p.id===productId)}
function analyticsSaleCategory(line){return analyticsProduct(line?.productId)?.category||'Sem categoria'}
function analyticsSaleUnitCost(line){
  // 1) Novas vendas: usa sempre o custo congelado no momento da venda.
  const snapRaw=line?.unitCostSnapshot;
  if(snapRaw!==undefined&&snapRaw!==null&&snapRaw!=='' ){
    const snap=Number(snapRaw);
    if(Number.isFinite(snap)&&snap>=0)return snap;
  }
  // 2) Vendas antigas: reconstrói o custo com os dados históricos disponíveis.
  const p=analyticsProduct(line?.productId);
  const packageCost=Number(line?.packageCostSnapshot??line?.costSnapshot??p?.cost??0);
  const packageSize=Number(line?.packageSizeSnapshot??p?.packageSize??0);
  const lineUnit=String(line?.unit||'').trim().toLowerCase();
  const fractionUnit=String(p?.fractionUnit||'').trim().toLowerCase();
  const mainUnit=String(productUnit(p)||'').trim().toLowerCase();
  let fraction=line?.stockMode==='fraction';
  if(!line?.stockMode&&p&&productHasFraction(p)){
    // Só infere fracionamento automaticamente quando a unidade vendida coincide
    // com a fracionada e não é, ao mesmo tempo, a unidade principal.
    fraction=!!lineUnit&&lineUnit===fractionUnit&&lineUnit!==mainUnit;
  }
  return fraction&&packageSize>0?packageCost/packageSize:packageCost;
}
function analyticsSaleCost(line){return analyticsSaleUnitCost(line)*Number(line?.qty||0)}
function analyticsSaleRevenue(line){return (Number(line?.price||0)*Number(line?.qty||0))-Number(line?.discount||0)}
function analyticsFmt(v){return Number(v||0).toLocaleString('pt-BR',{maximumFractionDigits:0})}
function analyticsPct(v){return `${Number(v||0).toFixed(1).replace('.',',')}%`}
function analyticsHorizontalBars(items,valueFormatter=money,color=CHART_COLORS[0]){
  if(!items.length)return '<div class="analytics-empty">Sem dados para o período selecionado.</div>';
  const max=Math.max(1,...items.map(x=>Number(x.value||0)));
  const total=items.reduce((s,x)=>s+Math.max(0,Number(x.value||0)),0);
  const colorOf=i=>Array.isArray(color)?color[i%color.length]:color;
  return `<div class="analytics-hbars">${items.map((x,i)=>`<div class="analytics-hrow"><div class="analytics-hlabel"><span>${esc(x.label)}</span><b>${valueFormatter(x.value)}${total>0&&items.length>1?`<i class="an-share">${analyticsPct(Math.max(0,Number(x.value||0))/total*100)}</i>`:''}</b></div><div class="analytics-track"><span style="--bar:${colorOf(i)};width:${Math.max(3,Number(x.value||0)/max*100)}%"></span></div>${x.sub?`<small>${esc(x.sub)}</small>`:''}</div>`).join('')}</div>`;
}
function analyticsDonut(items,total,centerLabel='Total'){
  if(!items.length||!total)return '<div class="analytics-empty">Sem dados suficientes para composição.</div>';
  const colors=['#23854F','#F0B429','#2B7BB9','#C2412D','#7A4FB5','#1F8F8A','#8BBF4A','#A86B3C'];
  let acc=0;
  const gradient=items.map((x,i)=>{const s=acc;acc+=Number(x.value||0)/total*100;return `${colors[i%colors.length]} ${s}% ${acc}%`}).join(', ');
  return `<div class="analytics-donut-wrap"><div class="analytics-donut" style="background:conic-gradient(${gradient})"><div class="analytics-donut-center"><strong>${money(total)}</strong><small>${esc(centerLabel)}</small></div></div><div class="analytics-donut-legend">${items.map((x,i)=>`<div class="${x.tip?'analytics-legend-tip':''}" ${x.tip?`data-tip="${esc(x.tip)}" title="${esc(x.tip)}"`:''}><span><i style="background:${colors[i%colors.length]}"></i>${esc(x.label)}</span><b>${analyticsPct(Number(x.value||0)/total*100)}</b></div>`).join('')}</div></div>`;
}
function analyticsPaymentDonut(items,total,centerLabel='Vendas'){
  if(!items.length||!total)return '<div class="analytics-empty">Sem dados suficientes para composição.</div>';
  const colors=['#23854F','#F0B429','#2B7BB9','#C2412D','#7A4FB5','#1F8F8A','#8BBF4A','#A86B3C'];
  const r=46,circ=2*Math.PI*r;
  let offset=0;
  const circles=items.map((x,i)=>{
    const ratio=Number(x.value||0)/total;
    const len=Math.max(0,ratio*circ);
    const dashOffset=-offset;
    offset+=len;
    const tip=x.tip||`${x.label}: ${money(x.value)}`;
    return `<circle class="analytics-pay-segment" cx="60" cy="60" r="${r}" fill="none" stroke="${colors[i%colors.length]}" stroke-width="20" stroke-dasharray="${len} ${Math.max(0,circ-len)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 60 60)"><title>${esc(tip)}</title></circle>`;
  }).join('');
  return `<div class="analytics-donut-wrap"><div class="analytics-donut analytics-donut-svg"><svg viewBox="0 0 120 120" role="img" aria-label="Formas de pagamento">${circles}</svg><div class="analytics-donut-center"><strong>${money(total)}</strong><small>${esc(centerLabel)}</small></div></div><div class="analytics-donut-legend">${items.map((x,i)=>`<div class="${x.tip?'analytics-legend-tip':''}" ${x.tip?`data-tip="${esc(x.tip)}" title="${esc(x.tip)}"`:''}><span><i style="background:${colors[i%colors.length]}"></i>${esc(x.label)}</span><b>${analyticsPct(Number(x.value||0)/total*100)}</b></div>`).join('')}</div></div>`;
}

function analyticsGroupedBars(items){
  if(!items.length)return '<div class="analytics-empty">Sem dados suficientes.</div>';
  const max=Math.max(1,...items.flatMap(x=>[Number(x.revenue||0),Number(x.expenses||0)]));
  return `<div class="analytics-grouped-chart"><div class="analytics-yaxis"><span>${money(max)}</span><span>${money(max*.75)}</span><span>${money(max*.5)}</span><span>${money(max*.25)}</span><span>R$ 0</span></div><div class="analytics-grouped-bars">${items.map(x=>`<div class="analytics-month-col"><div class="analytics-bar-pair"><div class="analytics-vbar revenue" style="height:${Math.max(2,Number(x.revenue||0)/max*100)}%" data-tip="${x.label} • Receitas: ${money(x.revenue)}"></div><div class="analytics-vbar expense" style="height:${Math.max(2,Number(x.expenses||0)/max*100)}%" data-tip="${x.label} • Despesas: ${money(x.expenses)}"></div></div><small>${esc(x.label)}</small></div>`).join('')}</div></div><div class="analytics-chart-legend"><span><i class="revenue"></i>Receitas</span><span><i class="expense"></i>Despesas</span></div>`;
}
function analyticsDailyBars(items){
  if(!items.length)return '<div class="analytics-empty">Sem vendas no período.</div>';
  const max=Math.max(1,...items.map(x=>Number(x.value||0)));
  const avg=items.reduce((s,x)=>s+Number(x.value||0),0)/items.length;
  const best=items.reduce((b,x)=>Number(x.value||0)>Number(b.value||0)?x:b,items[0]);
  const above=items.filter(x=>Number(x.value||0)>=avg).length;
  const summary=`<div class="an-day-summary"><span><i class="k-avg"></i>Média diária <b>${money(avg)}</b></span><span><i class="k-best"></i>Melhor dia <b>${esc(best.label)} · ${money(best.value)}</b></span><span><i class="k-low"></i>Abaixo da média <b>${items.length-above} de ${items.length} dias</b></span></div>`;
  return `${summary}<div class="analytics-daily-chart">${items.map(x=>{const v=Number(x.value||0);const cls=x===best?'best':(v<avg?'low':'');return `<div class="analytics-day-col"><div class="analytics-day-value">${money(x.value)}</div><div class="analytics-day-bar ${cls}" style="height:${Math.max(4,v/max*100)}%" data-tip="${esc(x.label)} • ${money(x.value)}${v<avg?' • abaixo da média':''}"></div><small>${esc(x.short)}</small></div>`}).join('')}</div>`;
}
function exportAnalyticsCSV(rows,name='painel_geral.csv'){
  downloadCSV(name,['Data','Tipo','Descrição','Categoria','Cliente/Fornecedor','Pagamento/Status','Valor'],rows)
}

function analyticsSaleMode(line){
  const p=analyticsProduct(line?.productId);
  if(line?.stockMode==='fraction')return 'Fracionado';
  if(line?.stockMode==='package')return 'Inteiro';
  const u=String(line?.unit||'').toLowerCase();
  const fu=String(p?.fractionUnit||'').toLowerCase();
  const mu=String(productUnit(p)||'').toLowerCase();
  return p&&productHasFraction(p)&&u&&u===fu&&u!==mu?'Fracionado':'Inteiro';
}
function analyticsSaleReportLines(sales,category='Todas'){
  return sales.flatMap(s=>(s.lines||[])
    .filter(line=>category==='Todas'||analyticsSaleCategory(line)===category)
    .map(line=>{
      const revenue=analyticsSaleRevenue(line);
      const cost=analyticsSaleCost(line);
      return {saleId:s.id,date:s.date,client:s.client||'Venda sem cliente',payment:salePaymentLabel(s),product:line.name||'Produto',category:analyticsSaleCategory(line),qty:Number(line.qty||0),unit:line.unit||'un',mode:analyticsSaleMode(line),unitPrice:Number(line.price||0),revenue,cost,profit:revenue-cost,margin:revenue>0?(revenue-cost)/revenue*100:0};
    }));
}
function downloadSalesProfitPdf(sales,start,end,category='Todas',payment='Todos'){
  const rows=analyticsSaleReportLines(sales,category);
  if(!rows.length)return toast('Não há vendas no período selecionado para gerar o PDF.');
  const revenue=rows.reduce((a,x)=>a+x.revenue,0);
  const cost=rows.reduce((a,x)=>a+x.cost,0);
  const profit=revenue-cost;
  const margin=revenue>0?profit/revenue*100:0;
  const store=data.settings?.store||'D Chácara Empório';
  const range=`${start?formatDateBR(start):'Início'} a ${end?formatDateBR(end):'Hoje'}`;
  const chunks=[];
  const perPage=17;
  for(let i=0;i<rows.length;i+=perPage)chunks.push(rows.slice(i,i+perPage));
  const pages=chunks.map((chunk,pageIndex)=>{
    let c='';
    c+=`0.04 0.38 0.24 rg 0 786 595 56 re f\n`;
    c+=`BT /F2 18 Tf 1 1 1 rg 36 817 Td (${pdfEsc(pdfTruncate(store,42))}) Tj ET\n`;
    c+=`BT /F1 9 Tf 1 1 1 rg 36 801 Td (RELATORIO DE VENDAS E LUCRO) Tj ET\n`;
    c+=`BT /F1 8.5 Tf 0.15 0.2 0.17 rg 36 766 Td (Periodo: ${pdfEsc(range)}   |   Categoria: ${pdfEsc(category)}   |   Pagamento: ${pdfEsc(payment)}) Tj ET\n`;
    if(pageIndex===0){
      const boxes=[['Faturamento',pdfMoney(revenue)],['Custo vendido',pdfMoney(cost)],['Lucro bruto',pdfMoney(profit)],['Margem',analyticsPct(margin)]];
      boxes.forEach((b,j)=>{const x=36+j*132;c+=`0.95 0.97 0.95 rg ${x} 710 120 42 re f\n`;c+=`BT /F1 7.5 Tf 0.3 0.4 0.34 rg ${x+8} 737 Td (${pdfEsc(b[0])}) Tj ET\n`;c+=`BT /F2 11 Tf 0.05 0.32 0.2 rg ${x+8} 720 Td (${pdfEsc(b[1])}) Tj ET\n`;});
    }
    let y=pageIndex===0?684:748;
    c+=`0.90 0.93 0.91 rg 30 ${y-4} 535 22 re f\n`;
    const heads=[['Data',34],['Produto',92],['Qtd.',285],['Venda',342],['Custo',415],['Lucro',486]];
    heads.forEach(([h,x])=>{c+=`BT /F2 7.5 Tf 0.18 0.28 0.22 rg ${x} ${y+4} Td (${pdfEsc(h)}) Tj ET\n`;});
    y-=24;
    chunk.forEach(r=>{
      c+=`BT /F1 7.2 Tf 0.12 0.18 0.15 rg 34 ${y} Td (${pdfEsc(formatDateBR(analyticsDate(r.date)))}) Tj ET\n`;
      c+=`BT /F1 7.2 Tf 0.12 0.18 0.15 rg 92 ${y} Td (${pdfEsc(pdfTruncate(r.product,30))}) Tj ET\n`;
      c+=`BT /F1 7.2 Tf 0.12 0.18 0.15 rg 285 ${y} Td (${pdfEsc(pdfTruncate(qtyLabel(r.qty,r.unit),12))}) Tj ET\n`;
      c+=`BT /F1 7.2 Tf 0.12 0.18 0.15 rg 342 ${y} Td (${pdfEsc(pdfMoney(r.revenue))}) Tj ET\n`;
      c+=`BT /F1 7.2 Tf 0.12 0.18 0.15 rg 415 ${y} Td (${pdfEsc(pdfMoney(r.cost))}) Tj ET\n`;
      c+=`BT /F2 7.2 Tf ${r.profit>=0?'0.04 0.42 0.24':'0.72 0.15 0.15'} rg 486 ${y} Td (${pdfEsc(pdfMoney(r.profit))}) Tj ET\n`;
      c+=`0.92 0.94 0.93 RG 30 ${y-7} m 565 ${y-7} l S\n`;
      y-=27;
    });
    c+=`BT /F1 7 Tf 0.4 0.45 0.42 rg 36 25 Td (Pagina ${pageIndex+1} de ${chunks.length} - Gerado em ${pdfEsc(pdfDateTime(now()))}) Tj ET\n`;
    return c;
  });
  const blob=makeSimplePdf(pages);
  if(triggerDownload(blob,`relatorio_vendas_lucro_${start||'inicio'}_${end||today()}.pdf`))toast('Relatório de vendas em PDF gerado com sucesso.');
}

function renderIndicadores(){
  const nowDate=new Date();
  const firstMonth=new Date(nowDate.getFullYear(),nowDate.getMonth(),1).toISOString().slice(0,10);
  const state=renderIndicadores.state||{start:firstMonth,end:today(),category:'Todas',payment:'Todos',supplier:'Todos',view:'resumo',ppPreset:'all',ppStart:'',ppEnd:'',ppCategory:'Todas',ppSearch:'',ppSort:'qty'};
  renderIndicadores.state=state;
  Object.assign(state,{view:state.view||'resumo',ppPreset:state.ppPreset||'all',ppStart:state.ppStart||'',ppEnd:state.ppEnd||'',ppCategory:state.ppCategory||'Todas',ppSearch:state.ppSearch||'',ppSort:state.ppSort||'qty'});

  const categories=['Todas',...inventoryCategories()];
  const paymentOptions=['Todos',...new Set(data.sales.map(s=>s.paymentType||(/^Cartão/.test(s.payment||'')?'Cartão':s.payment)).filter(Boolean))];
  const suppliers=['Todos',...inventorySuppliers()];

  const salesPeriod=data.sales.filter(s=>analyticsInRange(s.date,state.start,state.end));
  const filteredSales=salesPeriod.filter(s=>{
    const pay=s.paymentType||(/^Cartão/.test(s.payment||'')?'Cartão':s.payment);
    if(state.payment!=='Todos'&&pay!==state.payment)return false;
    if(state.category!=='Todas'){
      return (s.lines||[]).some(line=>analyticsSaleCategory(line)===state.category);
    }
    return true;
  });

  const expenses=data.expenses.filter(e=>analyticsInRange(e.date,state.start,state.end));
  const entries=data.entries.filter(e=>analyticsInRange(e.date,state.start,state.end)).filter(e=>{
    if(state.supplier!=='Todos'&&!sameName(e.supplier,state.supplier))return false;
    if(state.category!=='Todas'){
      const p=analyticsProduct(e.productId);
      if((p?.category||'Sem categoria')!==state.category)return false;
    }
    return true;
  });
  // Período anterior (mesmo número de dias) com os mesmos filtros, para as setas ▲▼
  const periodCalc=(start,end)=>{
    const ps=data.sales.filter(s=>analyticsInRange(s.date,start,end)).filter(s=>{
      const pay=s.paymentType||(/^Cartão/.test(s.payment||'')?'Cartão':s.payment);
      if(state.payment!=='Todos'&&pay!==state.payment)return false;
      if(state.category!=='Todas')return (s.lines||[]).some(line=>analyticsSaleCategory(line)===state.category);
      return true;
    });
    const pl=ps.flatMap(s=>(s.lines||[]).filter(line=>state.category==='Todas'||analyticsSaleCategory(line)===state.category));
    const revenue=pl.reduce((sum,l)=>sum+analyticsSaleRevenue(l),0),cost=pl.reduce((sum,l)=>sum+analyticsSaleCost(l),0);
    const exp=data.expenses.filter(e=>analyticsInRange(e.date,start,end)).reduce((a,e)=>a+Number(e.value||0),0);
    const ent=data.entries.filter(e=>analyticsInRange(e.date,start,end)).filter(e=>{
      if(state.supplier!=='Todos'&&!sameName(e.supplier,state.supplier))return false;
      if(state.category!=='Todas'&&((analyticsProduct(e.productId)?.category)||'Sem categoria')!==state.category)return false;
      return true;
    }).reduce((a,e)=>a+Number(e.qty||0)*Number(e.cost||0),0);
    return {revenue,cost,profit:revenue-cost,count:ps.length,ticket:ps.length?revenue/ps.length:0,expenses:exp,net:revenue-cost-exp,entries:ent};
  };
  const prevRange=previousRange(state.start,state.end);
  const prev=prevRange.start?periodCalc(prevRange.start,prevRange.end):null;
  const dt=(cur,key,inverse=false)=>prev?deltaTag(cur,prev[key],'vs anterior',inverse):'';
  const debts=data.debts.filter(d=>analyticsInRange(d.createdAt||d.due,state.start,state.end));
  const payments=data.payments.filter(p=>analyticsInRange(p.date,state.start,state.end));

  const filteredSaleLines=filteredSales.flatMap(s=>(s.lines||[]).filter(line=>state.category==='Todas'||analyticsSaleCategory(line)===state.category).map(line=>({...line,saleId:s.id,date:s.date})));
  const saleReportLines=analyticsSaleReportLines(filteredSales,state.category);
  const salesRevenue=filteredSaleLines.reduce((sum,line)=>sum+analyticsSaleRevenue(line),0);
  const salesCost=filteredSaleLines.reduce((sum,line)=>sum+analyticsSaleCost(line),0);
  const grossProfit=salesRevenue-salesCost;
  const totalExpenses=expenses.reduce((s,x)=>s+Number(x.value||0),0);
  const netResult=grossProfit-totalExpenses;
  const ticket=filteredSales.length?salesRevenue/filteredSales.length:0;
  const openDebt=data.debts.filter(d=>Number(d.balance||0)>0).reduce((s,d)=>s+Number(d.balance||0),0);
  const stockValue=data.products.reduce((s,p)=>s+(Number(p.stock||0)*Number(p.cost||0))+(productHasFraction(p)&&Number(p.packageSize||0)>0?(Number(p.fractionStock||0)/Number(p.packageSize||1))*Number(p.cost||0):0),0);
  const lowStock=data.products.filter(p=>Number(p.stock||0)<=Number(p.min||0)).length;
  const fractionalSales=filteredSales.filter(s=>(s.lines||[]).some(l=>l.stockMode==='fraction'&&(state.category==='Todas'||analyticsSaleCategory(l)===state.category)));
  const fractionalLines=filteredSaleLines.filter(l=>l.stockMode==='fraction');
  const packageLines=filteredSaleLines.filter(l=>l.stockMode!=='fraction');
  const fractionalRevenue=fractionalLines.reduce((sum,l)=>sum+analyticsSaleRevenue(l),0);
  const packageRevenue=packageLines.reduce((sum,l)=>sum+analyticsSaleRevenue(l),0);
  const openedInPeriod=(data.stockAdjustments||[]).filter(a=>a.type==='abrir_embalagem'&&analyticsInRange(a.date,state.start,state.end));
  const openedPackages=openedInPeriod.reduce((sum,a)=>sum+Number(a.qty||0),0);
  const productsWithOpenStock=data.products.filter(p=>productHasFraction(p)&&Number(p.fractionStock||0)>0);
  const fractionProductMap={};
  fractionalLines.forEach(l=>{const key=l.productId||l.name;if(!fractionProductMap[key])fractionProductMap[key]={label:l.name||'Produto',value:0,qty:0,unit:l.unit||''};fractionProductMap[key].value+=analyticsSaleRevenue(l);fractionProductMap[key].qty+=Number(l.qty||0)});
  const topFractionProducts=Object.values(fractionProductMap).sort((a,b)=>b.value-a.value).slice(0,6).map(x=>({label:x.label,value:x.value,sub:`${qtyLabel(x.qty,x.unit)} vendidos`}));

  const monthKeys=[];
  for(let i=5;i>=0;i--){
    const d=new Date();d.setDate(1);d.setMonth(d.getMonth()-i);
    monthKeys.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`);
  }
  const monthly=monthKeys.map(key=>{
    const monthSales=filteredSales.filter(s=>analyticsMonthKey(s.date)===key).reduce((a,b)=>a+Number(b.total||0),0);
    const monthExpenses=expenses.filter(e=>analyticsMonthKey(e.date)===key).reduce((a,b)=>a+Number(b.value||0),0);
    return {key,label:analyticsMonthLabel(key),revenue:monthSales,expenses:monthExpenses};
  });

  const dailyMap={};
  filteredSales.forEach(s=>{const d=analyticsDate(s.date);dailyMap[d]=(dailyMap[d]||0)+Number(s.total||0)});
  const daily=Object.entries(dailyMap).sort().slice(-30).map(([date,value])=>({label:date.split('-').reverse().join('/'),short:date.slice(8,10),value}));

  const categoryMap={};
  filteredSales.forEach(s=>(s.lines||[]).forEach(l=>{const c=analyticsSaleCategory(l);categoryMap[c]=(categoryMap[c]||0)+analyticsSaleRevenue(l)}));
  const categoryItems=Object.entries(categoryMap).map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,7);

  const payMap={},payProducts={};
  filteredSales.forEach(s=>{
    const p=salePaymentLabel(s);
    payMap[p]=(payMap[p]||0)+Number(s.total||0);
    if(!payProducts[p])payProducts[p]={};
    (s.lines||[]).filter(line=>state.category==='Todas'||analyticsSaleCategory(line)===state.category).forEach(line=>{
      const key=`${line.name||'Produto'}|${line.unit||'un'}`;
      if(!payProducts[p][key])payProducts[p][key]={name:line.name||'Produto',unit:line.unit||'un',qty:0,revenue:0};
      payProducts[p][key].qty+=Number(line.qty||0);
      payProducts[p][key].revenue+=analyticsSaleRevenue(line);
    });
  });
  const payItems=Object.entries(payMap).map(([label,value])=>{
    const sold=Object.values(payProducts[label]||{}).sort((a,b)=>b.revenue-a.revenue);
    const list=sold.slice(0,6).map(x=>`${x.name}: ${qtyLabel(x.qty,x.unit)} (${money(x.revenue)})`).join(' • ');
    const extra=sold.length>6?` • +${sold.length-6} item(ns)`:'';
    return {label,value,tip:`${label} - ${money(value)}. Vendido: ${list||'sem itens detalhados'}${extra}`};
  }).sort((a,b)=>b.value-a.value).slice(0,7);

  const productMap={};
  filteredSales.forEach(s=>(s.lines||[]).forEach(l=>{
    if(state.category!=='Todas'&&analyticsSaleCategory(l)!==state.category)return;
    const unit=String(l.unit||'un');
    const mode=l.stockMode==='fraction'?'fraction':'package';
    const key=`${l.productId||l.name}::${mode}::${unit}`;
    if(!productMap[key])productMap[key]={label:l.name||'Produto',unit,mode,qty:0,revenue:0};
    productMap[key].qty+=Number(l.qty||0);
    productMap[key].revenue+=analyticsSaleRevenue(l);
  }));
  const topProducts=Object.values(productMap)
    .sort((a,b)=>b.revenue-a.revenue)
    .slice(0,6)
    .map(x=>({label:`${x.label} • ${x.unit}`,value:x.revenue,sub:`${qtyLabel(x.qty,x.unit)} vendidos`}));

  const expenseMap={};
  expenses.forEach(e=>expenseMap[e.category||'Outros']=(expenseMap[e.category||'Outros']||0)+Number(e.value||0));
  const topExpenses=Object.entries(expenseMap).map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,6);

  const stockCat={};
  data.products.forEach(p=>{
    if(state.category!=='Todas'&&p.category!==state.category)return;
    if(state.supplier!=='Todos'&&!sameName(p.supplier,state.supplier))return;
    const c=p.category||'Sem categoria';
    const closed=Number(p.stock||0)*Number(p.cost||0);
    const open=productHasFraction(p)&&Number(p.packageSize||0)>0?(Number(p.fractionStock||0)/Number(p.packageSize||1))*Number(p.cost||0):0;
    stockCat[c]=(stockCat[c]||0)+closed+open;
  });
  const stockItems=Object.entries(stockCat).map(([label,value])=>({label,value})).sort((a,b)=>b.value-a.value).slice(0,7);

  const supplierItems=groupByName(entries,e=>e.supplier,e=>Number(e.qty||0)*Number(e.cost||0)).sort((a,b)=>b.value-a.value).slice(0,6);

  const fiadoMap={Em_aberto:0,Parcial:0,Recebido:0};
  data.sales.filter(s=>analyticsInRange(s.date,state.start,state.end)&&s.paymentType==='Fiado').forEach(s=>{
    const st=s.financialStatus||'Em aberto';
    if(st==='Recebida')fiadoMap.Recebido+=Number(s.total||0);
    else if(st==='Parcial')fiadoMap.Parcial+=Number(s.total||0);
    else fiadoMap.Em_aberto+=Number(s.total||0);
  });
  const fiadoItems=[
    {label:'Em aberto',value:fiadoMap.Em_aberto},
    {label:'Parcial',value:fiadoMap.Parcial},
    {label:'Recebido',value:fiadoMap.Recebido}
  ].filter(x=>x.value>0);

  const combinedRows=[
    ...filteredSales.map(s=>[analyticsDate(s.date),'Venda',`Venda ${String(s.id).slice(-5)}`,'Vendas',s.client||'Sem cliente',salePaymentLabel(s),s.total]),
    ...expenses.map(e=>[analyticsDate(e.date),'Despesa',e.description||'-',e.category||'-',e.supplier||'-',e.status||'-',-Number(e.value||0)]),
    ...entries.map(e=>[analyticsDate(e.date),'Entrada',e.product||'-',analyticsProduct(e.productId)?.category||'-',e.supplier||'-',e.status||'-',Number(e.qty||0)*Number(e.cost||0)])
  ].sort((a,b)=>String(b[0]).localeCompare(String(a[0])));

  // ===== v2.8.0 | Aba "Vendas por Produto" (dentro de Indicadores) =====
  // Período padrão: TODO O PERÍODO (escolha do usuário em 05/12/2026).
  const ppMod=window.AgroVendasPorProduto||null;
  const ppRange=ppMod?ppMod.presetToRange(state.ppPreset||'all',today()):{start:'',end:''};
  const ppStart=state.ppPreset==='custom'?(state.ppStart||''):ppRange.start;
  const ppEnd=state.ppPreset==='custom'?(state.ppEnd||''):ppRange.end;
  const ppPeriodLabel=state.ppPreset==='all'?'Todo o período':state.ppPreset==='custom'?`${ppStart?dateBR(ppStart):'Início'} a ${ppEnd?dateBR(ppEnd):'hoje'}`:`Últimos ${state.ppPreset} dias`;
  const ppCategories=['Todas',...inventoryCategories()];
  const ppAgg=ppMod?ppMod.aggregateProductSales(data.sales,data.products,{start:ppStart,end:ppEnd,category:state.ppCategory||'Todas',search:state.ppSearch||'',sort:state.ppSort||'qty'}):null;
  const ppSection=ppMod?ppMod.buildProductSalesHtml(ppAgg,{periodLabel:ppPeriodLabel},{money,esc,qtyLabel,icon:ic,horizontalBars:(items,fmt,color)=>analyticsHorizontalBars(items,fmt,color)}):'<div class="card"><div class="analytics-empty">O módulo de Vendas por Produto não foi carregado (js/vendas-por-produto.js). Atualize a página com o botão “Atualizar sistema”.</div></div>';
  const ppFilterCard=`<div class="card analytics-filter-card pp-filter-card">
    <div class="analytics-filter-grid pp-filter-grid">
      <label><span>Período</span><div class="pp-presets" role="group" aria-label="Período">${[['all','Todo o período'],['7','7 dias'],['30','30 dias'],['90','90 dias'],['custom','Personalizado']].map(([v,l])=>`<button type="button" class="pp-preset ${state.ppPreset===v?'active':''}" data-pp-preset="${v}">${l}</button>`).join('')}</div>${state.ppPreset==='custom'?`<div class="analytics-date-range"><input id="ppStart" type="date" value="${esc(ppStart)}"><b>→</b><input id="ppEnd" type="date" value="${esc(ppEnd)}"></div>`:''}</label>
      <label><span>Categoria</span><select id="ppCategory">${ppCategories.map(x=>`<option ${x===state.ppCategory?'selected':''}>${esc(x)}</option>`).join('')}</select></label>
      <label><span>Buscar produto</span><input id="ppSearch" type="search" placeholder="Nome ou código do produto" value="${esc(state.ppSearch||'')}"></label>
      <label><span>Ordenar por</span><select id="ppSort"><option value="qty" ${state.ppSort==='qty'?'selected':''}>Mais vendidos (qtd. fechada)</option><option value="qtyFraction" ${state.ppSort==='qtyFraction'?'selected':''}>Mais vendidos (qtd. fracionada)</option><option value="revenue" ${state.ppSort==='revenue'?'selected':''}>Maior faturamento</option><option value="name" ${state.ppSort==='name'?'selected':''}>Nome (A–Z)</option></select></label>
    </div>
    <p class="pp-note">Período padrão: todo o período. A quantidade fechada (un, saco, caixa…) e a fracionada (kg, L, m) são mostradas separadas e nunca somadas.</p>
  </div>`;
  const ppTabs=`<div class="pp-tabs" role="tablist" aria-label="Indicadores"><button type="button" role="tab" class="pp-tab ${state.view!=='produtos'?'active':''}" data-pp-view="resumo">Painel geral</button><button type="button" role="tab" class="pp-tab ${state.view==='produtos'?'active':''}" data-pp-view="produtos">Vendas por produto</button></div>`;
  const resumoHtml=`
  <div class="card analytics-filter-card">
    <div class="analytics-filter-grid">
      <label><span>Período</span><div class="analytics-date-range"><input id="anStart" type="date" value="${state.start}"><b>→</b><input id="anEnd" type="date" value="${state.end}"></div></label>
      <label><span>Categoria</span><select id="anCategory">${categories.map(x=>`<option ${x===state.category?'selected':''}>${esc(x)}</option>`).join('')}</select></label>
      <label><span>Pagamento</span><select id="anPayment">${paymentOptions.map(x=>`<option ${x===state.payment?'selected':''}>${esc(x)}</option>`).join('')}</select></label>
      <label><span>Fornecedor</span><select id="anSupplier">${suppliers.map(x=>`<option ${x===state.supplier?'selected':''}>${esc(x)}</option>`).join('')}</select></label>
      ${prev?`<p class="an-compare-note">▲▼ comparam com ${dateBR(prevRange.start)} a ${dateBR(prevRange.end)}, os ${prevRange.days} dia(s) anteriores, com os mesmos filtros.</p>`:''}<div class="analytics-filter-actions"><button class="btn outline" id="anClear">${ic('filter')}Limpar</button><button class="btn outline" id="salesPdfTop">${ic('report')}PDF de vendas</button><button class="btn primary" id="anExport">${ic('download')}Exportar geral</button></div>
    </div>
  </div>

  <div class="analytics-kpi-grid">
    <article class="card analytics-kpi"><div class="analytics-kpi-icon green">${ic('cart')}</div><div><small>Faturamento</small><strong>${money(salesRevenue)}</strong>${dt(salesRevenue,'revenue')}<span>${filteredSales.length} venda(s)</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon blue">${ic('credit')}</div><div><small>Ticket Médio</small><strong>${money(ticket)}</strong>${dt(ticket,'ticket')}<span>Valor médio por venda</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon emerald">${ic('chart')}</div><div><small>Lucro Bruto Est.</small><strong>${money(grossProfit)}</strong>${dt(grossProfit,'profit')}<span>Custo vendido: ${money(salesCost)} • Margem: ${salesRevenue>0?analyticsPct(grossProfit/salesRevenue*100):'0,0%'}</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon rose">${ic('wallet')}</div><div><small>Despesas</small><strong>${money(totalExpenses)}</strong>${dt(totalExpenses,'expenses',true)}<span>${expenses.length} lançamento(s)</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon ${netResult>=0?'green':'rose'}">${ic('bank')}</div><div><small>Resultado Est.</small><strong>${money(netResult)}</strong>${dt(netResult,'net')}<span>Lucro bruto menos despesas</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon amber">${ic('users')}</div><div><small>Fiados em Aberto</small><strong>${money(openDebt)}</strong><span>A receber atualmente</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon purple">${ic('box')}</div><div><small>Valor do Estoque</small><strong>${money(stockValue)}</strong><span>${lowStock} item(ns) em baixo estoque</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon teal">${ic('tray')}</div><div><small>Entradas</small><strong>${money(entries.reduce((s,e)=>s+Number(e.qty||0)*Number(e.cost||0),0))}</strong>${dt(entries.reduce((s,e)=>s+Number(e.qty||0)*Number(e.cost||0),0),'entries','neutral')}<span>${entries.length} lançamento(s)</span></div></article>
  </div>

  <div class="analytics-fraction-grid">
    <article class="card analytics-kpi fraction-highlight"><div class="analytics-kpi-icon green">${ic('chart')}</div><div><small>Faturamento Fracionado</small><strong>${money(fractionalRevenue)}</strong><span>${fractionalSales.length} venda(s) com item fracionado</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon blue">${ic('box')}</div><div><small>Embalagens Abertas</small><strong>${analyticsFmt(openedPackages)}</strong><span>${openedInPeriod.length} movimentação(ões) no período</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon amber">${ic('tray')}</div><div><small>Produtos com Saldo Aberto</small><strong>${productsWithOpenStock.length}</strong><span>Produtos com kg/m/L disponíveis</span></div></article>
    <article class="card analytics-kpi"><div class="analytics-kpi-icon purple">${ic('wallet')}</div><div><small>Faturamento Embalagem Inteira</small><strong>${money(packageRevenue)}</strong><span>Vendas sem fracionamento</span></div></article>
  </div>

  <div class="analytics-grid-3 analytics-fraction-section">
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Inteiro x Fracionado</h2><p>Comparação do faturamento por forma de saída.</p></div></div>${analyticsHorizontalBars([{label:'Embalagem inteira',value:packageRevenue},{label:'Fracionado',value:fractionalRevenue}],money,[CHART_COLORS[0],CHART_COLORS[1]])}</div>
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Fracionados Mais Vendidos</h2><p>Ranking por faturamento, sem misturar kg com metros.</p></div></div>${analyticsHorizontalBars(topFractionProducts,money,'#1F8F8A')}</div>
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Saldos Abertos</h2><p>O que já foi aberto e ainda está disponível.</p></div></div><div class="analytics-summary-list fraction-open-list">${productsWithOpenStock.slice(0,6).map(p=>`<div><span>${ic('box')} ${esc(p.name)}</span><b>${qtyLabel(p.fractionStock,p.fractionUnit)}</b></div>`).join('')||'<div class="analytics-empty">Nenhum produto com saldo aberto.</div>'}</div></div>
  </div>

  <div class="analytics-row analytics-row-main">
    <div class="card analytics-chart-card large">
      <div class="analytics-title"><div><h2>Receitas x Despesas</h2><p>Comparativo dos últimos 6 meses.</p></div><span class="analytics-pill">6 meses</span></div>
      ${analyticsGroupedBars(monthly)}
    </div>
    <div class="card analytics-chart-card">
      <div class="analytics-title"><div><h2>Vendas por Categoria</h2><p>Participação no faturamento filtrado.</p></div></div>
      ${analyticsDonut(categoryItems,categoryItems.reduce((s,x)=>s+x.value,0),'Faturamento')}
    </div>
  </div>

  <div class="analytics-row analytics-row-main">
    <div class="card analytics-chart-card large">
      <div class="analytics-title"><div><h2>Faturamento Diário</h2><p>Últimos registros dentro do período selecionado.</p></div><span class="analytics-pill">${daily.length} dia(s)</span></div>
      ${analyticsDailyBars(daily)}
    </div>
    <div class="card analytics-chart-card">
      <div class="analytics-title"><div><h2>Formas de Pagamento</h2><p>Distribuição das vendas por meio de pagamento.</p></div></div>
      ${analyticsPaymentDonut(payItems,payItems.reduce((s,x)=>s+x.value,0),'Vendas')}
    </div>
  </div>

  <div class="analytics-grid-3">
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Produtos Mais Vendidos</h2><p>Ranking por faturamento, preservando a unidade vendida.</p></div></div>${analyticsHorizontalBars(topProducts,money,'#23854F')}</div>
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Principais Despesas</h2><p>Valor por categoria.</p></div></div>${analyticsHorizontalBars(topExpenses,money,'#C2412D')}</div>
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Estoque por Categoria</h2><p>Valor de custo disponível por categoria.</p></div></div>${analyticsHorizontalBars(stockItems,money,CHART_COLORS)}</div>
  </div>

  <div class="analytics-grid-3">
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Entradas por Fornecedor</h2><p>Compras no período.</p></div></div>${analyticsHorizontalBars(supplierItems,money,'#2B7BB9')}</div>
    <div class="card analytics-mini-card"><div class="analytics-title"><div><h2>Situação dos Fiados</h2><p>Visão financeira das vendas fiadas.</p></div></div>${analyticsDonut(fiadoItems,fiadoItems.reduce((s,x)=>s+x.value,0),'Fiados')}</div>
    <div class="card analytics-mini-card">
      <div class="analytics-title"><div><h2>Resumo Operacional</h2><p>Visão rápida do cadastro e movimentação.</p></div></div>
      <div class="analytics-summary-list">
        <div><span>${ic('box')} Produtos cadastrados</span><b>${data.products.length}</b></div>
        <div><span>${ic('users')} Clientes cadastrados</span><b>${data.clients.length}</b></div>
        <div><span>${ic('tray')} Entradas no período</span><b>${entries.length}</b></div>
        <div><span>${ic('wallet')} Despesas no período</span><b>${expenses.length}</b></div>
        <div><span>${ic('credit')} Pagamentos de fiados</span><b>${payments.length}</b></div>
        <div><span>${ic('bell')} Baixo estoque</span><b>${lowStock}</b></div>
      </div>
    </div>
  </div>

  <div class="card analytics-report-card sales-profit-report">
    <div class="analytics-report-head">
      <div><h2>${ic('chart')} Relatório de Vendas e Lucro</h2><p>Conferência detalhada do período selecionado acima: valor vendido, custo considerado e lucro por produto.</p></div>
      <div class="analytics-report-actions"><button class="btn primary" id="salesProfitPdf">${ic('report')}Baixar PDF de vendas</button></div>
    </div>
    <div class="sales-profit-summary"><div><small>Faturamento filtrado</small><strong>${money(salesRevenue)}</strong></div><div><small>Custo vendido</small><strong>${money(salesCost)}</strong></div><div><small>Lucro bruto</small><strong>${money(grossProfit)}</strong></div><div><small>Margem</small><strong>${salesRevenue>0?analyticsPct(grossProfit/salesRevenue*100):'0,0%'}</strong></div></div>
    <div class="analytics-table-wrap"><table class="table analytics-table sales-profit-table"><thead><tr><th>Data</th><th>Produto</th><th>Forma</th><th>Qtd.</th><th>Valor vendido</th><th>Custo considerado</th><th>Lucro</th><th>Margem</th></tr></thead><tbody>${saleReportLines.slice(0,80).map(r=>`<tr><td>${esc(formatDateBR(analyticsDate(r.date)))}</td><td><strong>${esc(r.product)}</strong><small>${esc(r.category)}</small></td><td>${esc(r.mode)}</td><td>${esc(qtyLabel(r.qty,r.unit))}</td><td>${money(r.revenue)}</td><td>${money(r.cost)}</td><td class="${r.profit<0?'analytics-negative':'analytics-positive'}"><strong>${money(r.profit)}</strong></td><td>${analyticsPct(r.margin)}</td></tr>`).join('')||`<tr><td colspan="8"><div class="analytics-empty">Sem vendas para o período selecionado.</div></td></tr>`}</tbody></table></div>
    ${saleReportLines.length>80?`<div class="analytics-report-note">Exibindo os primeiros 80 itens na tela. O PDF inclui todos os itens filtrados.</div>`:''}
  </div>

  <div class="card analytics-report-card">
    <div class="analytics-report-head">
      <div><h2>${ic('report')} Relatórios e Exportações</h2><p>Exporte dados completos ou use o resumo abaixo para conferência.</p></div>
      <div class="analytics-report-actions">
        <button class="btn outline" id="exportSales">${ic('download')}Vendas</button>
        <button class="btn outline" id="exportStock">${ic('download')}Estoque</button>
        <button class="btn outline" id="exportExpenses">${ic('download')}Despesas</button>
        <button class="btn outline" id="exportDebts">${ic('download')}Fiados</button>
        <button class="btn primary" id="printAnalytics">${ic('report')}Imprimir painel</button>
      </div>
    </div>
    <div class="analytics-table-wrap"><table class="table analytics-table"><thead><tr><th>Data</th><th>Tipo</th><th>Descrição</th><th>Categoria</th><th>Cliente / Fornecedor</th><th>Pagamento / Status</th><th>Valor</th></tr></thead><tbody>${combinedRows.slice(0,12).map(r=>`<tr><td>${esc(dateBR(r[0]))}</td><td><span class="analytics-type ${r[1].toLowerCase()}">${esc(r[1])}</span></td><td>${esc(r[2])}</td><td>${esc(r[3])}</td><td>${esc(r[4])}</td><td>${esc(r[5])}</td><td class="${Number(r[6])<0?'analytics-negative':''}"><strong>${money(Math.abs(Number(r[6]||0)))}</strong></td></tr>`).join('')||`<tr><td colspan="7"><div class="analytics-empty">Sem movimentações para o período.</div></td></tr>`}</tbody></table></div>
  </div>`;
  $('#page').innerHTML = state.view==='produtos' ? (ppTabs + ppFilterCard + ppSection) : (ppTabs + resumoHtml);

  const apply=()=>{renderIndicadores.state={...renderIndicadores.state,start:$('#anStart').value,end:$('#anEnd').value,category:$('#anCategory').value,payment:$('#anPayment').value,supplier:$('#anSupplier').value};renderIndicadores()};
  // Abas: existem nas duas visões.
  $$('[data-pp-view]').forEach(b=>b.onclick=()=>{renderIndicadores.state={...renderIndicadores.state,view:b.dataset.ppView};renderIndicadores()});
  if(state.view!=='produtos'){
  $('#anStart').onchange=apply;$('#anEnd').onchange=apply;$('#anCategory').onchange=apply;$('#anPayment').onchange=apply;$('#anSupplier').onchange=apply;
  $('#anClear').onclick=()=>{renderIndicadores.state={...renderIndicadores.state,start:firstMonth,end:today(),category:'Todas',payment:'Todos',supplier:'Todos'};renderIndicadores()};
  $('#anExport').onclick=()=>exportAnalyticsCSV(combinedRows);
  $('#salesPdfTop').onclick=()=>downloadSalesProfitPdf(filteredSales,state.start,state.end,state.category,state.payment);
  $('#salesProfitPdf').onclick=()=>downloadSalesProfitPdf(filteredSales,state.start,state.end,state.category,state.payment);
  $('#exportSales').onclick=()=>downloadCSV('relatorio_vendas.csv',['Data','Cliente','Itens','Total','Pagamento','Status Financeiro'],filteredSales.map(s=>[s.date,s.client,s.items,s.total,salePaymentLabel(s),s.financialStatus||'Recebida']));
  $('#exportStock').onclick=()=>exportInventoryCSV(data.products);
  $('#exportExpenses').onclick=()=>downloadCSV('relatorio_despesas.csv',['Data','Categoria','Descrição','Fornecedor','Pagamento','Valor','Status'],expenses.map(e=>[e.date,e.category,e.description,e.supplier,e.payment,e.value,e.status]));
  $('#exportDebts').onclick=()=>downloadCSV('relatorio_fiados.csv',['Cliente','Descrição','Valor','Saldo','Vencimento','Status'],data.debts.map(d=>[clientName(d.clientId),d.description,d.value,d.balance,d.due,debtStatus(d)]));
  $('#printAnalytics').onclick=()=>window.print();
  } else {
    // ===== v2.8.0 | Ligações da aba Vendas por Produto =====
    $$('[data-pp-preset]').forEach(b=>b.onclick=()=>{renderIndicadores.state={...renderIndicadores.state,ppPreset:b.dataset.ppPreset};renderIndicadores()});
    const ppStartEl=$('#ppStart'), ppEndEl=$('#ppEnd');
    if(ppStartEl)ppStartEl.onchange=()=>{renderIndicadores.state={...renderIndicadores.state,ppStart:ppStartEl.value,ppEnd:($('#ppEnd')||{}).value||state.ppEnd};renderIndicadores()};
    if(ppEndEl)ppEndEl.onchange=()=>{renderIndicadores.state={...renderIndicadores.state,ppStart:($('#ppStart')||{}).value||state.ppStart,ppEnd:ppEndEl.value};renderIndicadores()};
    $('#ppCategory').onchange=e=>{renderIndicadores.state={...renderIndicadores.state,ppCategory:e.target.value};renderIndicadores()};
    $('#ppSort').onchange=e=>{renderIndicadores.state={...renderIndicadores.state,ppSort:e.target.value};renderIndicadores()};
    const ppSearchEl=$('#ppSearch');
    if(ppSearchEl){ppSearchEl.onchange=()=>{renderIndicadores.state={...renderIndicadores.state,ppSearch:ppSearchEl.value};renderIndicadores()};ppSearchEl.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();renderIndicadores.state={...renderIndicadores.state,ppSearch:ppSearchEl.value};renderIndicadores()}};}
    const ppExportBtn=$('#ppExport');
    if(ppExportBtn)ppExportBtn.onclick=()=>{
      if(!ppAgg||!ppAgg.rows.length)return toast('Não há produtos vendidos para os filtros atuais.');
      downloadCSV('vendas_por_produto.csv',['Produto','Categoria','Qtd. fechada','Unidade fechada','Qtd. fracionada','Nº vendas','Faturamento','Estoque atual','Status'],ppAgg.rows.map(r=>[r.name,r.category,r.closedQty,r.closedUnit,r.fractionLabel,r.salesCount,r.revenue,r.stockLabel,r.status]));
    };
    $$('[data-pp-detail]').forEach(b=>b.onclick=()=>{
      const key=b.dataset.ppDetail;
      const row=ppAgg?ppAgg.rows.find(r=>r.key===key):null;
      if(!row)return toast('Produto não encontrado.');
      const hist=ppMod?ppMod.productSalesHistory(data.sales,data.products,key,{start:ppStart,end:ppEnd}):[];
      modal(`<h3>${esc(row.name)}</h3><p class="modal-subtitle">${esc(row.category)} • ${esc(ppPeriodLabel)} • ${hist.length} venda(s) no período.</p>
      <div class="sales-profit-summary"><div><small>Qtd. fechada</small><strong>${esc(qtyLabel(row.closedQty,row.closedUnit))}</strong></div><div><small>Qtd. fracionada</small><strong>${esc(row.fractionLabel)}</strong></div><div><small>Faturamento</small><strong>${money(row.revenue)}</strong></div><div><small>Estoque atual</small><strong>${esc(row.stockLabel)}</strong></div></div>
      <div class="table-wrap"><table class="table"><thead><tr><th>Data</th><th>Cliente</th><th>Qtd.</th><th>Forma</th><th>Unitário</th><th>Total</th><th>Pagamento</th></tr></thead><tbody>
      ${hist.map(x=>`<tr><td>${esc(dateBR(String(x.date).slice(0,10)))}</td><td>${esc(x.client)}</td><td>${esc(qtyLabel(x.qty,x.unit))}</td><td>${esc(x.mode)}</td><td>${money(x.unitPrice)}</td><td>${money(x.total)}</td><td>${esc(x.payment)}</td></tr>`).join('')||`<tr><td colspan="7"><div class="analytics-empty">Sem vendas deste produto no período.</div></td></tr>`}
      </tbody></table></div>`);
    });
  }
}
function renderRelatorios(){renderIndicadores()}

function ensureSettings(){
  data.settings={...blank.settings,...(data.settings||{})};
  saveLocalCache(false);
  return data.settings;
}
async function downloadFullBackup(){
  const backup={version:2,createdAt:new Date().toISOString(),app:'AgroGestão D Chácara',data};
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json;charset=utf-8'});
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=`dchacara_backup_${today()}.json`;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  data.settings.lastBackup=now();
  const ok=await persistNow();
  if(page==='configuracoes')renderConfiguracoes();
  toast(ok?'Backup exportado e registro sincronizado.':'Backup exportado, mas o horário do backup não pôde ser sincronizado.');
}
function restoreFullBackup(file){
  if(!file)return toast('Selecione um arquivo de backup.');
  const reader=new FileReader();
  reader.onload=async()=>{
    try{
      const parsed=JSON.parse(String(reader.result||'{}'));
      const restored=parsed.data||parsed;
      if(!restored||typeof restored!=='object'||!Array.isArray(restored.products)||!Array.isArray(restored.sales))throw new Error('invalid');
      if(!confirm('Restaurar este backup? Os dados atuais serão substituídos em todos os computadores.'))return;
      const previous=structuredClone(data);
      data={...structuredClone(blank),...restored,settings:{...blank.settings,...(restored.settings||{})}};
      const ok=await persistNow(true);
      if(!ok){
        data=previous;
        saveLocalCache(false);
        return toast('Não foi possível confirmar a restauração no Supabase. Os dados atuais foram preservados.');
      }
      toast('Backup restaurado e confirmado no Supabase.');
      setTimeout(()=>location.reload(),450);
    }catch(e){console.error(e);toast('Arquivo de backup inválido.');}
  };
  reader.readAsText(file,'utf-8');
}
function systemDataStats(){
  return {
    products:data.products.length,
    clients:data.clients.length,
    sales:data.sales.length,
    expenses:data.expenses.length,
    entries:data.entries.length,
    debts:data.debts.filter(d=>Number(d.balance||0)>0).length
  };
}


function renderConfiguracoes(){
  const s=ensureSettings();
  const stats=systemDataStats();
  const lastBackup=s.lastBackup?String(s.lastBackup).replace('T',' ').slice(0,16):'Nenhum backup exportado';
  $('#page').innerHTML=`
  <div class="settings-layout">
    <div class="settings-main">

      <div class="card settings-section">
        <div class="settings-section-head"><div class="settings-head-icon">${ic('report')}</div><div><h2>Perfil da Empresa</h2><p>Dados usados no sistema, comprovantes e relatórios.</p></div></div>
        <div class="settings-form-grid">
          <label><span>Nome da loja</span><input id="sStore" value="${esc(s.store)}"></label>
          <label><span>CNPJ</span><input id="sCnpj" value="${esc(s.cnpj)}" placeholder="00.000.000/0001-00"></label>
          <label><span>Telefone</span><input id="sPhone" value="${esc(s.phone)}" placeholder="(64) 99999-9999"></label>
          <label><span>E-mail</span><input id="sEmail" value="${esc(s.email)}" placeholder="contato@empresa.com.br"></label>
          <label class="full"><span>Endereço</span><input id="sAddress" value="${esc(s.address)}" placeholder="Rua, número, bairro"></label>
          <label><span>Cidade</span><input id="sCity" value="${esc(s.city)}"></label>
          <label><span>Estado</span><input id="sState" value="${esc(s.state)}" maxlength="2"></label>
          <label><span>Abertura</span><input id="sOpen" type="time" value="${esc(s.open)}"></label>
          <label><span>Fechamento</span><input id="sClose" type="time" value="${esc(s.close)}"></label>
        </div>
      </div>

      <div class="card settings-section">
        <div class="settings-section-head"><div class="settings-head-icon">${ic('settings')}</div><div><h2>Preferências da Operação</h2><p>Defina valores padrão usados nos cadastros e lançamentos.</p></div></div>
        <div class="settings-form-grid three">
          <label><span>Estoque mínimo padrão</span><input id="sDefaultMin" type="number" min="0" value="${Number(s.defaultMinStock||0)}"></label>
          <label><span>Vencimento padrão do fiado</span><div class="settings-input-suffix"><input id="sFiadoDays" type="number" min="1" value="${Number(s.defaultFiadoDays||30)}"><em>dias</em></div></label>
          <label><span>Vendedor padrão</span><input id="sSeller" value="${esc(s.defaultSeller||'Luiz Silva')}"></label>
        </div>
      </div>

      <div class="card settings-section">
        <div class="settings-section-head"><div class="settings-head-icon">${ic('credit')}</div><div><h2>Formas de Pagamento</h2><p>Escolha quais opções devem ficar disponíveis no PDV.</p></div></div>
        <div class="settings-payment-grid">
          <label class="settings-check-card"><input type="checkbox" id="payPix" ${s.payPix!==false?'checked':''}><span>${ic('check')}</span><div><strong>PIX</strong><small>Pagamento imediato</small></div></label>
          <label class="settings-check-card"><input type="checkbox" id="payCard" ${s.payCard!==false?'checked':''}><span>${ic('credit')}</span><div><strong>Cartão</strong><small>Crédito ou débito</small></div></label>
          <label class="settings-check-card"><input type="checkbox" id="payCash" ${s.payCash!==false?'checked':''}><span>${ic('wallet')}</span><div><strong>Dinheiro</strong><small>Pagamento em espécie</small></div></label>
          <label class="settings-check-card"><input type="checkbox" id="payBoleto" ${s.payBoleto!==false?'checked':''}><span>${ic('report')}</span><div><strong>Boleto</strong><small>Compensação bancária</small></div></label>
          <label class="settings-check-card"><input type="checkbox" id="payFiado" ${s.payFiado!==false?'checked':''}><span>${ic('users')}</span><div><strong>Fiado</strong><small>Conta a receber vinculada ao cliente</small></div></label>
        </div>
      </div>

      <div class="settings-save-bar">
        <div><strong>Alterações de configuração</strong><small>Salve para aplicar as novas preferências no sistema.</small></div>
        <button class="btn primary" id="saveSettings">${ic('check')}Salvar alterações</button>
      </div>
    </div>

    <aside class="settings-side">

      <div class="card settings-side-card">
        <div class="settings-side-head"><div class="settings-side-icon green">${ic('bell')}</div><div><h3>Alertas</h3><p>Controle o que aparece no sino de notificações.</p></div></div>
        <div class="settings-toggle-row"><div><strong>Alertas do sistema</strong><small>${s.alerts!==false?'Ativados':'Desativados'}</small></div><label class="switch"><input id="sAlerts" type="checkbox" ${s.alerts!==false?'checked':''}><span></span></label></div>
        <div class="settings-toggle-row"><div><strong>Estoque baixo</strong><small>Avisa quando estoque ≤ mínimo</small></div><label class="switch"><input id="sAlertStock" type="checkbox" ${s.alertStock!==false?'checked':''}><span></span></label></div>
        <div class="settings-toggle-row"><div><strong>Fiados vencidos</strong><small>Avisa contas em atraso</small></div><label class="switch"><input id="sAlertDebts" type="checkbox" ${s.alertDebts!==false?'checked':''}><span></span></label></div>
      </div>

      <div class="card settings-side-card">
        <div class="settings-side-head"><div class="settings-side-icon blue">${ic('download')}</div><div><h3>Backup e Restauração</h3><p>Proteja os dados da loja com cópias externas.</p></div></div>
        <div class="settings-backup-status"><small>Último backup exportado</small><strong>${esc(lastBackup)}</strong></div>
        <button class="settings-action-btn primary" id="exportBackup">${ic('download')}Exportar backup completo</button>
        <label class="settings-action-btn file">${ic('download')}Restaurar backup<input id="restoreBackup" type="file" accept=".json,application/json" hidden></label>
        <div class="settings-backup-note">${ic('check')} O arquivo contém produtos, vendas, estoque, despesas, clientes, fiados e configurações.</div>
      </div>

      <div class="card settings-side-card">
        <div class="settings-side-head"><div class="settings-side-icon amber">${ic('chart')}</div><div><h3>Dados do Sistema</h3><p>Resumo rápido da base atual.</p></div></div>
        <div class="settings-stats-grid">
          <div><strong>${stats.products}</strong><small>Produtos</small></div>
          <div><strong>${stats.clients}</strong><small>Clientes</small></div>
          <div><strong>${stats.sales}</strong><small>Vendas</small></div>
          <div><strong>${stats.entries}</strong><small>Entradas</small></div>
          <div><strong>${stats.expenses}</strong><small>Despesas</small></div>
          <div><strong>${stats.debts}</strong><small>Fiados abertos</small></div>
        </div>
      </div>

      <div class="card settings-side-card danger-zone">
        <div class="settings-side-head"><div class="settings-side-icon rose">${ic('settings')}</div><div><h3>Restauração</h3><p>Volte apenas as preferências aos valores padrão.</p></div></div>
        <button class="settings-action-btn danger" id="resetSettings">${ic('settings')}Restaurar configurações padrão</button>
        <small class="danger-note">Restaura somente as preferências. Produtos, vendas e demais registros são mantidos.</small>
        <div class="settings-danger-divider"></div>
        <button class="settings-action-btn danger strong-danger" id="resetAllData">${ic('trash')}Resetar todos os dados</button>
        <small class="danger-note">Apaga produtos, estoque, vendas, entradas, despesas, clientes, fiados, pagamentos, foto de perfil e configurações locais.</small>
      </div>

    </aside>
  </div>`;

  $('#saveSettings').onclick=async()=>{
    Object.assign(data.settings,{
      store:$('#sStore').value.trim(),
      cnpj:$('#sCnpj').value.trim(),
      phone:$('#sPhone').value.trim(),
      email:$('#sEmail').value.trim(),
      address:$('#sAddress').value.trim(),
      city:$('#sCity').value.trim(),
      state:$('#sState').value.trim().toUpperCase(),
      open:$('#sOpen').value,
      close:$('#sClose').value,
      defaultMinStock:Math.max(0,Number($('#sDefaultMin').value||0)),
      defaultFiadoDays:Math.max(1,Number($('#sFiadoDays').value||30)),
      defaultSeller:$('#sSeller').value.trim()||'Luiz Silva',
      payPix:$('#payPix').checked,
      payCard:$('#payCard').checked,
      payCash:$('#payCash').checked,
      payBoleto:$('#payBoleto').checked,
      payFiado:$('#payFiado').checked,
      alerts:$('#sAlerts').checked,
      alertStock:$('#sAlertStock').checked,
      alertDebts:$('#sAlertDebts').checked
    });
    const ok=await persistNow();
    if(!ok)return toast(cloudConflict?'Configurações não salvas: existem dados mais novos em outro computador. Atualize a página.':'Configurações não salvas: não foi possível confirmar no Supabase.');
    toast('Configurações salvas e sincronizadas.');
    setTimeout(()=>location.reload(),250);
  };
  $('#exportBackup').onclick=downloadFullBackup;
  $('#restoreBackup').onchange=e=>restoreFullBackup(e.target.files?.[0]);
  $('#resetSettings').onclick=async()=>{
    if(!confirm('Restaurar apenas as configurações para o padrão?'))return;
    const previous=structuredClone(data.settings);
    data.settings={...structuredClone(blank.settings),lastBackup:data.settings.lastBackup||''};
    const ok=await persistNow();
    if(!ok){
      data.settings=previous;
      saveLocalCache(false);
      return toast(cloudConflict?'Restauração não aplicada: existem dados mais novos em outro computador.':'Não foi possível confirmar a restauração no Supabase.');
    }
    toast('Configurações restauradas e sincronizadas.');
    setTimeout(()=>location.reload(),250);
  };
  $('#resetAllData').onclick=async()=>{
    const answer=prompt('Esta ação apaga TODOS os dados compartilhados da D Chácara em TODOS os computadores. Digite RESETAR para confirmar:');
    if(answer!=='RESETAR')return toast('Reset cancelado.');
    data=structuredClone(blank);
    saveLocalCache(false);
    localStorage.removeItem(PROFILE_PHOTO_KEY);
    sessionStorage.removeItem('dchacara_last_sale_id');
    cloudReady=true;
    const ok=await persistNow(true);
    if(!ok)return toast('Não foi possível confirmar o reset no Supabase.');
    toast('Todos os dados compartilhados foram resetados e sincronizados.');
    setTimeout(()=>location.reload(),350);
  };
}
async function refreshCloud(manual=false){
  if(refreshBusy||cloudSaving||cloudTimer||document.hidden)return;
  refreshBusy=true;
  try{
    if(hasPending()){
      if(cloudConflict){
        if(manual&&confirm('Há alterações locais e dados mais novos na nuvem. Exportar uma cópia local para conferência? Nenhum dado será apagado.')){
          const backup={version:2,createdAt:new Date().toISOString(),app:'AgroGestão D Chácara',data,cachePendente:JSON.parse(localStorage.getItem(KEY)||'null')};
          const url=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));
          const a=document.createElement('a');a.href=url;a.download='dchacara_conflito_'+today()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
          toast('Cópia exportada. Confira as diferenças antes de reconciliar.');
        }
        return;
      }
      if(!cloudReady||localStorage.getItem(OWNER_KEY)!==tabOwner){
        const {error}=await sb.from('app_state').select('updated_at').eq('id','main').maybeSingle();
        if(error)throw error;
        // Reload reads the saved pending snapshot, not a stale in-memory copy.
        if((!userInteracted&&!$('#modal')?.classList.contains('show'))||manual){if(!manual||confirm('Reabrir a página para recuperar a sincronização? Campos ainda não salvos serão descartados.'))location.reload();}
        return;
      }
      await pushCloudState();return;
    }
    const {data:row,error}=await sb.from('app_state').select('updated_at').eq('id','main').maybeSingle();
    if(error)throw error;
    lastCloudCheck=new Date();
    if(cloudSaving||hasPending())return;
    if(!row||row.updated_at!==cloudVersion||!cloudReady){
      cloudStatus='stale';updateCloudBadge();
      if(!userInteracted&&!$('#modal')?.classList.contains('show'))location.reload();
      else if(manual&&confirm('Há dados novos. Atualizar a página? Campos ainda não salvos serão descartados.'))location.reload();
    }else{cloudStatus='online';updateCloudBadge();if(manual)toast('Dados atualizados no Supabase.');}
  }catch(err){console.warn('Verificação da nuvem:',err);cloudStatus='offline';updateCloudBadge();if(manual)toast('Não foi possível consultar o Supabase.');}
  finally{refreshBusy=false;}
}
shell();({dashboard:renderDashboard,vendas:renderVendas,estoque:renderEstoque,entradas:renderEntradas,despesas:renderDespesas,fiados:renderFiados,clientes:renderClientes,indicadores:renderIndicadores,relatorios:renderRelatorios,configuracoes:renderConfiguracoes}[page]||renderDashboard)();
$('#cloudStatus').onclick=()=>refreshCloud(true);
window.dcBeforeUpdate=async()=>{
  if(cloudConflict||refreshBusy||cloudSaving)return false;
  if(hasPending()){
    if(!cloudReady||localStorage.getItem(OWNER_KEY)!==tabOwner)return false;
    clearTimeout(cloudTimer);cloudTimer=null;
    await pushCloudState();
  }
  return !hasPending()&&!cloudSaving&&!cloudTimer&&!cloudConflict;
};
// Protect unfinished forms/carts from automatic reloads.
for(const event of ['input','change','click'])$('#page').addEventListener(event,()=>{userInteracted=true;},true);
window.addEventListener('focus',()=>refreshCloud());
window.addEventListener('online',()=>refreshCloud());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshCloud();});
setInterval(()=>refreshCloud(),20000);
})();
