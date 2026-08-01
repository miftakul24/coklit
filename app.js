// CoklitDPT-Sidoharjo - 20K Optimized - Offline-First PWA + Auto Cloud Backup
const DB_NAME = 'CoklitDB-Sidoharjo-v1';
const DB_VER = 3;
const PAGE_SIZE_DEFAULT = 50;
const IMPORT_CHUNK = 500;
const SYNC_BATCH = 1000;
const AUTO_BACKUP_DEBOUNCE = 3500;

const MASTER_WILAYAH = {
  desa: { id:'desa-sidoharjo', kode_kemendagri:'35.18.11.2009', nama:'Sidoharjo', kecamatan:'Tanjunganom', kabupaten:'Nganjuk', kodepos:'64482' },
  kadus: [
    { id:'kadus1', nama:'Kadus 1' },
    { id:'kadus2', nama:'Kadus 2' },
    { id:'kadus3', nama:'Kadus 3' },
  ],
  dusun: [
    { id:'dusun-gambyok', nama:'Gambyok', kadus_id:'kadus1', urut:1 },
    { id:'dusun-jarakan', nama:'Jarakan', kadus_id:'kadus1', urut:2, catatan:'Pusat kantor desa; titik sinkronisasi utama' },
    { id:'dusun-dukuhan', nama:'Dukuhan', kadus_id:'kadus1', urut:3 },
    { id:'dusun-mukuh', nama:'Mukuh', kadus_id:'kadus2', urut:4 },
    { id:'dusun-karangtengah', nama:'Karangtengah', kadus_id:'kadus2', urut:5 },
    { id:'dusun-patran', nama:'Patran', kadus_id:'kadus3', urut:6 },
    { id:'dusun-jenon', nama:'Jenon', kadus_id:'kadus3', urut:7, catatan:'Sinkron malam hari' },
    { id:'dusun-miren', nama:'Miren', kadus_id:'kadus3', urut:8, catatan:'Mode offline + validasi duplikat' },
    { id:'dusun-jajar', nama:'Jajar', kadus_id:'kadus3', urut:9 },
    { id:'dusun-oro', nama:'Oro-oro Ombo', kadus_id:'kadus3', urut:10, catatan:'Zona terjauh; alokasi ekstra' },
  ]
};

const STATUS_COKLIT = ['Belum Coklit','OK','Meninggal','Pindah Keluar','Pindah Masuk','Pemilih Baru','TMS','Ganda','Disabilitas'];
const STATUS_COLOR = {
  'Belum Coklit':'s-Belum Coklit','OK':'s-OK','Meninggal':'s-Meninggal','Pindah Keluar':'s-Pindah Keluar',
  'Pindah Masuk':'s-Pindah Masuk','Pemilih Baru':'s-Pemilih Baru','TMS':'s-TMS','Ganda':'s-Ganda','Disabilitas':'s-Disabilitas'
};

let db;
let currentRole = localStorage.getItem('coklit-role') || 'Panitia';
let googleConfig = JSON.parse(localStorage.getItem('coklit-google-config') || '{"appsScriptUrl":"","sheetId":"","driveFolderId":"","autoBackup":true}');
let currentPage = 1;
let pageSize = parseInt(localStorage.getItem('coklit-page-size')||PAGE_SIZE_DEFAULT);
let currentFilteredPemilih = [];
let autoBackupTimer = null;
let isImporting = false;
let totalPemilihCache = 0;

function openDB(){
  return new Promise((res,rej)=>{
    const rq = indexedDB.open(DB_NAME, DB_VER);
    rq.onupgradeneeded = e=>{
      const d = e.target.result;
      if(!d.objectStoreNames.contains('pemilih')){
        const s = d.createObjectStore('pemilih',{keyPath:'id'});
        s.createIndex('dusun_id','dusun_id'); s.createIndex('nik','nik',{unique:false});
        s.createIndex('status_coklit','status_coklit'); s.createIndex('tps_id','tps_id');
      }
      if(!d.objectStoreNames.contains('dusun')) d.createObjectStore('dusun',{keyPath:'id'});
      if(!d.objectStoreNames.contains('kadus')) d.createObjectStore('kadus',{keyPath:'id'});
      if(!d.objectStoreNames.contains('rt')) d.createObjectStore('rt',{keyPath:'id'});
      if(!d.objectStoreNames.contains('tps')) d.createObjectStore('tps',{keyPath:'id'});
      if(!d.objectStoreNames.contains('pantarlih')) d.createObjectStore('pantarlih',{keyPath:'id'});
      if(!d.objectStoreNames.contains('coklit_log')){
        const s=d.createObjectStore('coklit_log',{keyPath:'id'});
        s.createIndex('pemilih_id','pemilih_id');
      }
      if(!d.objectStoreNames.contains('audit_trail')){
        const s=d.createObjectStore('audit_trail',{keyPath:'id'});
        s.createIndex('timestamp','timestamp');
      }
      if(!d.objectStoreNames.contains('sync_queue')) d.createObjectStore('sync_queue',{keyPath:'id'});
    };
    rq.onsuccess = e=>{ db=e.target.result; res(db); };
    rq.onerror = e=>rej(e.target.error);
  });
}
function idbAdd(store, data){
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readwrite'); tx.objectStore(store).put(data);
    tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  });
}
function idbBulkAdd(store, array){
  // single transaction for many puts - critical for 20k performance
  return new Promise((res,rej)=>{
    if(!array || !array.length) return res();
    const tx=db.transaction(store,'readwrite');
    const st=tx.objectStore(store);
    let i=0;
    function putNext(){
      if(i>=array.length) return;
      try{
        st.put(array[i]);
      }catch(e){ console.warn('put error',e); }
      i++;
      if(i%100===0){
        // yield to event loop every 100
        setTimeout(putNext,0);
      }else{
        putNext();
      }
    }
    putNext();
    tx.oncomplete=()=>res();
    tx.onerror=()=>rej(tx.error);
  });
}
function idbGetAll(store){
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readonly'); const rq=tx.objectStore(store).getAll();
    rq.onsuccess=()=>res(rq.result||[]); rq.onerror=()=>rej(rq.error);
  });
}
function idbGet(store,id){
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readonly'); const rq=tx.objectStore(store).get(id);
    rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error);
  });
}
function idbDelete(store,id){
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readwrite'); tx.objectStore(store).delete(id);
    tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  });
}
function idbClear(store){
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readwrite'); tx.objectStore(store).clear();
    tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error);
  });
}
function idbCount(store){
  return new Promise((res,rej)=>{
    const tx=db.transaction(store,'readonly'); const rq=tx.objectStore(store).count();
    rq.onsuccess=()=>res(rq.result); rq.onerror=()=>rej(rq.error);
  });
}

async function seedMaster(){
  const dusuns = await idbGetAll('dusun');
  if(dusuns.length===0){
    for(const k of MASTER_WILAYAH.kadus) await idbAdd('kadus', k);
    for(const d of MASTER_WILAYAH.dusun) await idbAdd('dusun', d);
    for(const ds of MASTER_WILAYAH.dusun){
      for(let rw=1; rw<=2; rw++){
        for(let rt=1; rt<=3; rt++){
          const rtId = `${ds.id}-rw${rw}-rt${rt}`;
          await idbAdd('rt',{id:rtId, dusun_id:ds.id, rw:rw, rt:rt, nama:`RT ${rt}/RW ${rw}`});
          const tpsId = `${rtId}-tps`;
          await idbAdd('tps',{id:tpsId, dusun_id:ds.id, rt_id:rtId, nomor:`${ds.urut}${rw}${rt}`, alamat:`Balai ${ds.nama} RT ${rt}/RW ${rw}`, maks_pemilih:300});
        }
      }
    }
    await audit('SEED','master',null,{dusuns:MASTER_WILAYAH.dusun.length});
    // seed small demo only if empty (120), not 20k demo to avoid heavy
    const sampleNames = ['Sutrisno','Wahyudi','Sri Rahayu','Joko','Siti','Budi','Ahmad','Lestari','Parmin','Sumarni'];
    let idx=0;
    const tpsList = await idbGetAll('tps');
    const batch=[];
    for(const ds of MASTER_WILAYAH.dusun){
      const tpsForDs = tpsList.filter(t=>t.dusun_id===ds.id);
      for(let i=0;i<12;i++){
        const rt = tpsForDs[i % tpsForDs.length];
        const nik = `351811${String((ds.urut*1000)+i).padStart(4,'0')}${String(1000000000+idx).slice(1)}`.slice(0,16);
        batch.push({
          id:'pm-'+Date.now()+'-'+idx+'-'+Math.random().toString(36).slice(2,6),
          nik, nkk: nik.slice(0,12)+'0000',
          nama: sampleNames[idx%sampleNames.length]+' '+ds.nama+' '+(i+1),
          jenis_kelamin: (idx%2?'L':'P'),
          tgl_lahir: `199${idx%10}-0${(idx%9)+1}-${10+(idx%18)}`, usia: 20+(idx%50),
          alamat: `${ds.nama} RT ${rt.rt_id.slice(-1)}/RW 1`,
          dusun_id: ds.id, rt_id: rt.rt_id, tps_id: rt.id,
          status_coklit: idx%5===0?'Belum Coklit':'OK', kategori:'DPS', sumber_data:'DPS',
          disabilitas: (idx%17===0), created_by:'seed', updated_by:'seed',
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(), sync_status:'pending'
        });
        idx++;
      }
    }
    await idbBulkAdd('pemilih', batch);
  }
  const pt = await idbGetAll('pantarlih');
  if(pt.length===0){
    const tasks=[
      {dusun:'dusun-gambyok', name:'Pantarlih Gambyok'},
      {dusun:'dusun-jarakan', name:'Pantarlih Jarakan'},
      {dusun:'dusun-dukuhan', name:'Pantarlih Dukuhan'},
      {dusun:'dusun-mukuh', name:'Pantarlih Mukuh'},
      {dusun:'dusun-karangtengah', name:'Pantarlih Karangtengah'},
      {dusun:'dusun-patran', name:'Pantarlih Patran'},
      {dusun:'dusun-jenon', name:'Pantarlih Jenon'},
      {dusun:'dusun-miren', name:'Pantarlih Miren'},
      {dusun:'dusun-jajar', name:'Pantarlih Jajar'},
      {dusun:'dusun-oro', name:'Pantarlih Oro-Oro Ombo'},
    ];
    for(let i=0;i<tasks.length;i++){
      await idbAdd('pantarlih',{id:'pt-'+i, nama:tasks[i].name, dusun_id:tasks[i].dusun, no_hp:'08'+(1000000000+i), tps_id:'', user_id:'', tugas: 'Coklit '+tasks[i].dusun});
    }
  }
  // request persistent storage for PWA (critical for 20k)
  if(navigator.storage && navigator.storage.persist){
    try{ await navigator.storage.persist(); }catch(e){}
  }
}
async function audit(aksi, entitas, before, after){
  const entry={id:'au-'+Date.now()+'-'+Math.random().toString(36).slice(2), user_id:currentRole, aksi, entitas, entitas_id:after?.id||before?.id||'', before: before?JSON.stringify(before).slice(0,1200):'', after: after?JSON.stringify(after).slice(0,1200):'', timestamp:new Date().toISOString()};
  await idbAdd('audit_trail', entry);
}
const $ = s=>document.querySelector(s);
const $$ = s=>document.querySelectorAll(s);
function toast(msg,type='success'){
  const wrap=$('#toastWrap'); if(!wrap) return;
  const el=document.createElement('div'); el.className='toast '+type; el.textContent=msg; wrap.appendChild(el); setTimeout(()=>el.remove(),5000);
}
function formatTgl(d){ if(!d) return '-'; return new Date(d).toLocaleDateString('id-ID');}
function getKadusName(kadus_id){ const k=MASTER_WILAYAH.kadus.find(x=>x.id===kadus_id); return k?k.nama:kadus_id; }
function escapeHtml(s){ if(s===0) return '0'; if(!s) return ''; return String(s).replace(/[&<>"']/g,m=>({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }
function showSection(id){
  $$('.section').forEach(el=>el.classList.add('hidden'));
  const target = $('#'+id); if(target) target.classList.remove('hidden');
  $$('.nav-item').forEach(b=>b.classList.toggle('active', b.dataset.target===id));
  if(window.innerWidth<1100) $('#sidebar').classList.remove('open');
  location.hash=id; window.scrollTo(0,0);
}
function initNav(){
  $$('.nav-item').forEach(btn=> btn.addEventListener('click',()=>showSection(btn.dataset.target)));
  if(location.hash) showSection(location.hash.replace('#',''));
}

// Dashboard optimized: uses count not full scan heavy
async function renderDashboard(){
  const total = await idbCount('pemilih');
  totalPemilihCache = total;
  const pemilih = total>5000 ? [] : await idbGetAll('pemilih'); // for large, avoid loading all for stats? We'll use optimized counting via getAll still but chunk
  let allPemilih = pemilih;
  if(total>5000){
    // for stats we need counts, do getAll but in background? For 20k it's okay, but do once
    allPemilih = await idbGetAll('pemilih');
  }
  const stats={};
  if(allPemilih.length){
    STATUS_COKLIT.forEach(s=> stats[s]= allPemilih.filter(p=>p.status_coklit===s).length);
  }else{
    // fallback if not loaded
    STATUS_COKLIT.forEach(s=> stats[s]=0);
  }
  if($('#kpiTotal')) $('#kpiTotal').textContent = total;
  if($('#kpiOK')) $('#kpiOK').textContent = stats['OK']||0;
  if($('#kpiBaru')) $('#kpiBaru').textContent = stats['Pemilih Baru']||0;
  if($('#kpiMeninggal')) $('#kpiMeninggal').textContent = stats['Meninggal']||0;
  if($('#kpiTMS')) $('#kpiTMS').textContent = stats['TMS']||0;
  if($('#kpiPindah')) $('#kpiPindah').textContent = (stats['Pindah Keluar']||0)+(stats['Pindah Masuk']||0);
  if($('#kpiDisabilitas')) $('#kpiDisabilitas').textContent = allPemilih.filter(p=>p.disabilitas).length;
  if($('#kpiGanda')) $('#kpiGanda').textContent = stats['Ganda']||0;
  if($('#kpiBelum')) $('#kpiBelum').textContent = stats['Belum Coklit']||0;
  const progress = total? Math.round(((total-(stats['Belum Coklit']||0))/total)*100):0;
  if($('#progressBar')){ $('#progressBar').style.width=progress+'%'; $('#progressText').textContent=progress+'% selesai • '+total+' jiwa'; }

  const dusunList = await idbGetAll('dusun');
  const kadusList = await idbGetAll('kadus');
  let htmlKadus='';
  for(const k of kadusList){
    const dsn = dusunList.filter(d=>d.kadus_id===k.id);
    const pemilihKadus = allPemilih.filter(p=> dsn.some(d=>d.id===p.dusun_id));
    const done = pemilihKadus.filter(p=>p.status_coklit!=='Belum Coklit').length;
    const pct = pemilihKadus.length? Math.round(done/pemilihKadus.length*100):0;
    htmlKadus+=`<div class="card"><div class="flex justify-between"><b>${escapeHtml(k.nama)}</b><span class="text-sm text-muted">${dsn.length} dusun • ${pemilihKadus.length} pemilih</span></div><div class="mt-2 progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div><div class="mt-2 flex">${dsn.map(d=>`<span class="kadus-chip">${escapeHtml(d.nama)}</span>`).join('')}</div><div class="text-sm mt-2">${done}/${pemilihKadus.length} selesai • ${pct}%</div></div>`;
  }
  if($('#kadusRecap')) $('#kadusRecap').innerHTML=htmlKadus;

  const ctx = $('#dusunChart');
  if(ctx && window.Chart && allPemilih.length){
    const labels = dusunList.map(d=>d.nama);
    const dataOk = dusunList.map(d=> allPemilih.filter(p=>p.dusun_id===d.id && p.status_coklit==='OK').length);
    const dataBelum = dusunList.map(d=> allPemilih.filter(p=>p.dusun_id===d.id && p.status_coklit==='Belum Coklit').length);
    if(window.dusunChartObj) window.dusunChartObj.destroy();
    window.dusunChartObj = new Chart(ctx, {
      type:'bar',
      data:{labels, datasets:[{label:'OK', data:dataOk, backgroundColor:'#15803d'},{label:'Belum', data:dataBelum, backgroundColor:'#cbd5e1'}]},
      options:{responsive:true, maintainAspectRatio:false, plugins:{legend:{position:'bottom'}}, scales:{x:{ticks:{maxRotation:45}}}}
    });
  }
  const logs = (await idbGetAll('coklit_log')).sort((a,b)=> new Date(b.tgl_coklit)-new Date(a.tgl_coklit)).slice(0,8);
  if($('#recentLog')) $('#recentLog').innerHTML = logs.length? logs.map(l=>`<tr><td>${formatTgl(l.tgl_coklit)}</td><td>${escapeHtml(l.pemilih_nama||'')}</td><td><span class="status-pill ${STATUS_COLOR[l.status_baru]||''}">${l.status_baru}</span></td><td>${escapeHtml(l.pantarlih_id||'')}</td></tr>`).join('') : '<tr><td colspan="4" class="text-muted">Belum ada coklit</td></tr>';

  updateStorageInfo();
}
async function renderMaster(){
  const kadus = await idbGetAll('kadus');
  const dusun = await idbGetAll('dusun');
  const rt = await idbGetAll('rt');
  const tps = await idbGetAll('tps');
  let html='';
  kadus.forEach(k=>{
    html+=`<div class="tree-item kadus">📍 ${escapeHtml(k.nama)} <span class="text-sm">(${dusun.filter(d=>d.kadus_id===k.id).length} dusun)</span></div>`;
    dusun.filter(d=>d.kadus_id===k.id).sort((a,b)=>a.urut-b.urut).forEach(d=>{
      const rtCount = rt.filter(r=>r.dusun_id===d.id).length;
      const tpsCount = tps.filter(t=>t.dusun_id===d.id).length;
      html+=`<div class="tree-item dusun">🏘️ ${escapeHtml(d.nama)} <span class="chip">${rtCount} RT</span><span class="chip">${tpsCount} TPS</span> ${d.catatan?`<small class="text-muted">- ${escapeHtml(d.catatan)}</small>`:''}</div>`;
    });
  });
  if($('#masterTree')) $('#masterTree').innerHTML=html;
  if($('#masterStats')) $('#masterStats').textContent=`${kadus.length} Kadus, ${dusun.length} Dusun, ${rt.length} RT, ${tps.length} TPS • Kapasitas 20.000+ (optimasi IndexedDB)`;
}
let pemilihFilter = {search:'', dusun:'', status:'', tps:''};

function renderPagination(total, page, size){
  const totalPages = Math.ceil(total/size) || 1;
  const container = $('#pemilihPagination');
  if(!container) return;
  let html = `<div class="pagination-info">Menampilkan ${Math.min((page-1)*size+1, total)}-${Math.min(page*size, total)} dari ${total} • Hal ${page}/${totalPages} • ${size}/hal</div>`;
  html += `<div class="pagination-controls">`;
  html += `<button class="page-btn" ${page<=1?'disabled':''} onclick="goPage(${page-1})">‹ Prev</button>`;
  // show up to 5 pages around current
  const start = Math.max(1, page-2); const end = Math.min(totalPages, page+2);
  for(let p=start;p<=end;p++){
    html+=`<button class="page-btn ${p===page?'active':''}" onclick="goPage(${p})">${p}</button>`;
  }
  if(end<totalPages) html+=`<span class="text-muted">…</span><button class="page-btn" onclick="goPage(${totalPages})">${totalPages}</button>`;
  html+=`<button class="page-btn" ${page>=totalPages?'disabled':''} onclick="goPage(${page+1})">Next ›</button>`;
  html+=`</div>`;
  html+=`<div class="page-size"><label>Per hal:</label><select id="pageSizeSel" class="input" style="width:80px;min-height:36px"><option value="25">25</option><option value="50">50</option><option value="100">100</option><option value="200">200</option><option value="500">500</option></select></div>`;
  container.innerHTML=html;
  const sel=$('#pageSizeSel'); if(sel){ sel.value=size; sel.onchange=(e)=>{ pageSize=parseInt(e.target.value); localStorage.setItem('coklit-page-size',pageSize); currentPage=1; renderPemilih(); }; }
}
function goPage(p){ currentPage=p; renderPemilih(); }

async function renderPemilih(){
  // For 20k, we use cached total but need filtering
  const startTime = performance.now();
  const all = await idbGetAll('pemilih'); // for 20k this is okay (~10-20MB)
  const dusunList = await idbGetAll('dusun');
  const tpsList = await idbGetAll('tps');
  let filtered = all;
  if(pemilihFilter.search){
    const q = pemilihFilter.search.toLowerCase();
    filtered = filtered.filter(p=> p.nama.toLowerCase().includes(q) || p.nik.includes(q) || p.nkk.includes(q));
  }
  if(pemilihFilter.dusun) filtered = filtered.filter(p=>p.dusun_id===pemilihFilter.dusun);
  if(pemilihFilter.status) filtered = filtered.filter(p=>p.status_coklit===pemilihFilter.status);
  if(pemilihFilter.tps) filtered = filtered.filter(p=>p.tps_id===pemilihFilter.tps);
  filtered = filtered.sort((a,b)=> a.dusun_id.localeCompare(b.dusun_id) || a.nama.localeCompare(b.nama));
  currentFilteredPemilih = filtered;

  const selectDusun = $('#filterDusun');
  if(selectDusun && selectDusun.options.length===1){
    dusunList.forEach(d=>{ const o=document.createElement('option'); o.value=d.id; o.textContent=d.nama; selectDusun.appendChild(o); });
    const fd2 = $('#formDusun'); if(fd2) { fd2.innerHTML=''; dusunList.forEach(d=>{ const o=document.createElement('option'); o.value=d.id; o.textContent=d.nama; fd2.appendChild(o); }); }
  }
  const selectTps = $('#filterTps');
  if(selectTps && selectTps.options.length===1){
    tpsList.forEach(t=>{ const o=document.createElement('option'); o.value=t.id; o.textContent=`${t.nomor} - ${t.alamat.slice(0,20)}`; selectTps.appendChild(o); });
  }
  if($('#pemilihCount')) $('#pemilihCount').textContent = `${filtered.length} dari ${all.length} pemilih • ${((performance.now()-startTime)|0)}ms filter`;

  // pagination slice
  const total = filtered.length;
  const totalPages = Math.ceil(total/pageSize);
  if(currentPage>totalPages) currentPage = Math.max(1,totalPages);
  const startIdx = (currentPage-1)*pageSize;
  const pageData = filtered.slice(startIdx, startIdx+pageSize);

  const tbody = $('#pemilihTbody');
  if(tbody){
    // use DocumentFragment for performance
    const frag = document.createDocumentFragment();
    const tempDiv = document.createElement('tbody');
    tempDiv.innerHTML = pageData.map(p=>{
      const ds = dusunList.find(d=>d.id===p.dusun_id);
      return `<tr>
        <td><input type="checkbox" class="rowChk" value="${p.id}"></td>
        <td><div style="font-weight:700;letter-spacing:.2px;font-size:13px">${escapeHtml(p.nik)}</div><small class="text-muted" style="font-size:11px">${escapeHtml(p.nkk)}</small></td>
        <td><b style="font-size:14px">${escapeHtml(p.nama)}</b><br><small style="font-size:12px;color:#475569">${p.jenis_kelamin} • ${p.usia}th • ${escapeHtml(p.alamat.slice(0,60))}</small>${p.disabilitas?'<br><span class="chip">Disabilitas</span>':''}</td>
        <td><div style="font-weight:600;font-size:13px">${escapeHtml(ds?.nama||p.dusun_id)}</div><small class="text-muted" style="font-size:11px">TPS ${escapeHtml(p.tps_id.slice(-10))}</small></td>
        <td><span class="status-pill ${STATUS_COLOR[p.status_coklit]||''}" style="font-size:11px">${escapeHtml(p.status_coklit)}</span></td>
        <td><small style="font-size:11px">${formatTgl(p.updated_at)}</small></td>
        <td><div class="flex"><button class="btn btn-sm" onclick="openCoklitModal('${p.id}')">✏️</button><button class="btn btn-sm" onclick="deletePemilih('${p.id}')">🗑️</button></div></td>
      </tr>`;
    }).join('');
    tbody.innerHTML = tempDiv.innerHTML;
    if(pageData.length===0) tbody.innerHTML='<tr><td colspan="7" style="text-align:center;padding:24px" class="text-muted">Tidak ada data</td></tr>';
  }
  renderPagination(total, currentPage, pageSize);
  updateStorageInfo();
}

let sigPad = {drawing:false, canvas:null, ctx:null, hasSigned:false};
function initSig(){
  const c=$('#sigCanvas'); if(!c) return;
  sigPad.canvas=c; sigPad.ctx=c.getContext('2d');
  function pos(e){
    const rect=c.getBoundingClientRect();
    const touch = e.touches? e.touches[0]: e;
    return {x: touch.clientX-rect.left, y: touch.clientY-rect.top};
  }
  c.addEventListener('mousedown', e=>{ sigPad.drawing=true; sigPad.hasSigned=true; const p=pos(e); sigPad.ctx.beginPath(); sigPad.ctx.moveTo(p.x,p.y); });
  c.addEventListener('mousemove', e=>{ if(!sigPad.drawing) return; const p=pos(e); sigPad.ctx.lineTo(p.x,p.y); sigPad.ctx.strokeStyle='#0f172a'; sigPad.ctx.lineWidth=2.5; sigPad.ctx.lineCap='round'; sigPad.ctx.stroke(); });
  c.addEventListener('mouseup', ()=> sigPad.drawing=false);
  c.addEventListener('touchstart', e=>{ sigPad.drawing=true; sigPad.hasSigned=true; const p=pos(e); sigPad.ctx.beginPath(); sigPad.ctx.moveTo(p.x,p.y); e.preventDefault(); }, {passive:false});
  c.addEventListener('touchmove', e=>{ if(!sigPad.drawing) return; const p=pos(e); sigPad.ctx.lineTo(p.x,p.y); sigPad.ctx.stroke(); e.preventDefault(); }, {passive:false});
  c.addEventListener('touchend', ()=> sigPad.drawing=false);
}
function clearSig(){ if(sigPad.ctx){ sigPad.ctx.clearRect(0,0,sigPad.canvas.width,sigPad.canvas.height); sigPad.hasSigned=false; } }
let currentPemilihId=null;
async function openCoklitModal(id){
  currentPemilihId=id;
  const p= await idbGet('pemilih', id);
  if(!p) return toast('Pemilih tidak ditemukan','error');
  $('#modalPemilihNama').textContent=p.nama;
  $('#modalPemilihNik').textContent=p.nik+' | '+p.dusun_id;
  $('#coklitStatus').value=p.status_coklit;
  $('#coklitCatatan').value=p.coklit_catatan||'';
  $('#coklitDisabilitas').checked=!!p.disabilitas;
  clearSig();
  const pantarlih = await idbGetAll('pantarlih');
  const sel=$('#coklitPantarlih'); sel.innerHTML='<option value="">Pilih Pantarlih</option>'+pantarlih.map(pt=>`<option value="${pt.nama}" ${p.updated_by===pt.nama?'selected':''}>${pt.nama}</option>`).join('');
  if($('#existingFoto')){ $('#existingFoto').src=''; $('#existingFoto').style.display='none'; }
  $('#coklitModal').classList.add('open');
}
function closeCoklitModal(){ $('#coklitModal').classList.remove('open'); currentPemilihId=null; }
async function saveCoklit(){
  if(!currentPemilihId) return;
  const old = await idbGet('pemilih', currentPemilihId);
  const statusNew = $('#coklitStatus').value;
  const catatan = $('#coklitCatatan').value;
  const disab = $('#coklitDisabilitas').checked;
  const pantarlih = $('#coklitPantarlih').value || currentRole;
  const fotoInput = $('#coklitFoto');
  let fotoBukti = old.foto_bukti||'';
  if(fotoInput.files && fotoInput.files[0]){ fotoBukti = await fileToBase64(fotoInput.files[0]); }
  let ttd = '';
  if(sigPad.hasSigned){ ttd = sigPad.canvas.toDataURL('image/png'); } else { ttd = old.ttd_pantarlih||''; }
  const updated = {...old, status_coklit:statusNew, coklit_catatan:catatan, disabilitas:disab, updated_by:pantarlih, updated_at:new Date().toISOString(), ttd_pantarlih:ttd, foto_bukti:fotoBukti, sync_status:'pending'};
  await idbAdd('pemilih', updated);
  const log = {id:'log-'+Date.now(), pemilih_id:updated.id, pemilih_nama:updated.nama, pantarlih_id:pantarlih, status_lama:old.status_coklit, status_baru:statusNew, catatan, tgl_coklit:new Date().toISOString(), ttd_pantarlih:ttd, foto_bukti:fotoBukti, sync_status:'pending'};
  await idbAdd('coklit_log', log);
  await audit('COKLIT','pemilih', old, updated);
  await addSyncQueue({type:'coklit', payload:updated});
  closeCoklitModal(); await renderPemilih(); await renderDashboard(); await renderRekap();
  toast(`Coklit ${updated.nama} -> ${statusNew}`);
  scheduleAutoBackup();
}
function fileToBase64(file){
  return new Promise((res,rej)=>{
    const r=new FileReader(); r.onload=()=>res(r.result); r.onerror=rej; r.readAsDataURL(file);
  });
}
async function renderPantarlih(){
  const list = await idbGetAll('pantarlih');
  const dusun = await idbGetAll('dusun');
  const pemilih = await idbGetAll('pemilih');
  if($('#pantarlihTbody')) $('#pantarlihTbody').innerHTML = list.map(pt=>{
    const ds = dusun.find(d=>d.id===pt.dusun_id);
    const count = pemilih.filter(p=>p.dusun_id===pt.dusun_id).length;
    const done = pemilih.filter(p=>p.dusun_id===pt.dusun_id && p.status_coklit!=='Belum Coklit').length;
    return `<tr><td style="font-weight:600">${escapeHtml(pt.nama)}</td><td>${escapeHtml(ds?.nama||pt.dusun_id)}</td><td>${escapeHtml(pt.no_hp)}</td><td>${done}/${count}</td><td><div class="progress-bar" style="width:90px"><div class="progress-fill" style="width:${count?Math.round(done/count*100):0}%"></div></div></td><td><button class="btn btn-sm" onclick="distribusiTugas('${pt.id}')">📦</button></td></tr>`;
  }).join('');
}
async function distribusiTugas(id){
  const pt = await idbGet('pantarlih', id);
  const pemilih = (await idbGetAll('pemilih')).filter(p=>p.dusun_id===pt.dusun_id);
  const blob = new Blob([JSON.stringify({pantarlih:pt, pemilih, exportedAt:new Date().toISOString()},null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download=`paket-offline-${pt.dusun_id}.json`; a.click();
  URL.revokeObjectURL(url);
  toast(`Paket ${pt.nama} ${pemilih.length} pemilih`);
}
async function renderRekap(){
  const pemilih = await idbGetAll('pemilih');
  const dusun = await idbGetAll('dusun');
  let html = '<table><thead><tr><th>Dusun</th><th>Kadus</th><th>Total</th><th>OK</th><th>Belum</th><th>Meninggal</th><th>Pindah</th><th>Baru</th><th>TMS</th><th>Action</th></tr></thead><tbody>';
  dusun.sort((a,b)=>a.urut-b.urut).forEach(d=>{
    const list = pemilih.filter(p=>p.dusun_id===d.id);
    html+=`<tr><td><b>${escapeHtml(d.nama)}</b></td><td>${escapeHtml(getKadusName(d.kadus_id))}</td><td>${list.length}</td><td>${list.filter(p=>p.status_coklit==='OK').length}</td><td>${list.filter(p=>p.status_coklit==='Belum Coklit').length}</td><td>${list.filter(p=>p.status_coklit==='Meninggal').length}</td><td>${list.filter(p=>p.status_coklit.startsWith('Pindah')).length}</td><td>${list.filter(p=>p.status_coklit==='Pemilih Baru').length}</td><td>${list.filter(p=>p.status_coklit==='TMS').length}</td><td><button class="btn btn-sm" onclick="cetakDusun('${d.id}')">🖨️</button></td></tr>`;
  });
  html+='</tbody></table>';
  if($('#rekapTable')) $('#rekapTable').innerHTML=html;
  const kadus = await idbGetAll('kadus');
  let htmlK = '<div class="grid grid-3">';
  kadus.forEach(k=>{
    const dsn = dusun.filter(d=>d.kadus_id===k.id);
    const list = pemilih.filter(p=>dsn.some(d=>d.id===p.dusun_id));
    htmlK+=`<div class="card"><b>${k.nama}</b><div class="mt-2 text-sm">Dusun: ${dsn.map(d=>d.nama).join(', ')}</div><div class="mt-2 text-sm">Total: <b>${list.length}</b> | OK: <b>${list.filter(p=>p.status_coklit==='OK').length}</b></div></div>`;
  });
  htmlK+='</div>';
  if($('#rekapKadus')) $('#rekapKadus').innerHTML=htmlK;
}

// IMPORT EXPORT 20K OPTIMIZED
function parseCsvText(text){
  const lines = text.trim().split(/\r?\n/);
  if(lines.length<2) return [];
  const headers = lines[0].split(',').map(h=>h.trim().replace(/^"|"$/g,''));
  const rows=[];
  for(let i=1;i<lines.length;i++){
    const line=lines[i];
    if(!line.trim()) continue;
    const values=[]; let cur=''; let inQuote=false;
    for(let c=0;c<line.length;c++){
      const ch=line[c];
      if(ch==='"'){ if(line[c+1]==='"'){ cur+='"'; c++; } else inQuote=!inQuote; }
      else if(ch===',' && !inQuote){ values.push(cur.trim()); cur=''; }
      else cur+=ch;
    }
    values.push(cur.trim());
    const obj={}; headers.forEach((h,idx)=> obj[h]=values[idx]!==undefined?values[idx].replace(/^"|"$/g,''):'' );
    rows.push(obj);
  }
  return rows;
}
async function handleFileToJson(file){
  const ext = file.name.split('.').pop().toLowerCase();
  if(ext==='csv'){
    const text = await file.text();
    return parseCsvText(text);
  }else{
    const data = await file.arrayBuffer();
    const wb = XLSX.read(data, {type:'array'});
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws, {defval:''});
  }
}
async function previewImport(file, previewElId, infoElId){
  if(!file) return;
  try{
    const json = await handleFileToJson(file);
    window.lastImportJson = json;
    window.lastImportFileName = file.name;
    const infoEl = infoElId? $(infoElId) : null;
    const previewEl = $(previewElId);
    if(infoEl) infoEl.innerHTML = `<div class="notice notice-info">File: <b>${escapeHtml(file.name)}</b> | Baris: <b>${json.length}</b> (${json.length>20000?'⚠️ 20k+ besar, akan pakai chunk':'✅'}) | Kolom: ${Object.keys(json[0]||{}).slice(0,6).join(', ')}</div>`;
    if(previewEl){
      if(json.length===0){ previewEl.innerHTML='<div class="notice notice-warn">File kosong</div>'; return; }
      const headers = Object.keys(json[0]||{}).slice(0,8);
      previewEl.innerHTML = `<table><thead><tr>${headers.map(k=>`<th>${escapeHtml(k)}</th>`).join('')}</tr></thead><tbody>${json.slice(0,6).map(r=>`<tr>${headers.map(k=>`<td>${escapeHtml(String(r[k]||'').slice(0,30))}</td>`).join('')}</tr>`).join('')}</tbody></table>
      <div class="text-sm text-muted mt-2">Preview 6 baris dari ${json.length}. Sisa akan diimport batch ${IMPORT_CHUNK}.</div>
      ${json.length>5000?`<div class="large-progress mt-2"><div id="importProgressBar" class="fill" style="width:0%"></div><div class="label" id="importProgressLabel">0% • 0/${json.length}</div></div>`:''}`;
    }
  }catch(err){ toast('Gagal preview: '+err.message,'error'); }
}
async function importJsonToDB(json){
  if(isImporting) return toast('Import masih berjalan...','info');
  isImporting=true;
  const total = json.length;
  const dusunList = await idbGetAll('dusun');
  const tpsList = await idbGetAll('tps');
  const existingAll = await idbGetAll('pemilih');
  const existingNIK = new Set(existingAll.map(p=>p.nik));
  let count=0, skipped=0;
  let buffer=[];
  const startTime=Date.now();
  const progressBar = $('#importProgressBar');
  const progressLabel = $('#importProgressLabel');
  const infoEl = $('#pemilihImportInfo') || $('#importPreview');

  for(let i=0;i<json.length;i++){
    const row = json[i];
    const nikRaw = String(row.NIK||row.nik||row['Nik']||'').trim().replace(/\D/g,'');
    const nama = String(row.Nama||row.nama||row['NAMA']||'').trim();
    if(!nama){ skipped++; continue; }
    const nik = nikRaw && nikRaw.length===16 ? nikRaw : `351811${String(100000000000+count+Math.random()*1000).slice(0,12).padStart(12,'0')}`.slice(0,16);
    if(existingNIK.has(nik)){ skipped++; continue; }

    const dusunName = String(row.Dusun||row['DUSUN']||row.dusun||'').trim().toLowerCase();
    let dusun_id = dusunList.find(d=>d.nama.toLowerCase()===dusunName)?.id || dusunList.find(d=>dusunName.includes(d.nama.toLowerCase()))?.id || dusunList[0].id;
    const tpsForDusun = tpsList.filter(t=>t.dusun_id===dusun_id);
    let chosenTps = tpsForDusun[0] || tpsList[0];
    const pm = {
      id:'pm-'+Date.now()+'-'+i+'-'+Math.random().toString(36).slice(2,5),
      nik, nkk: String(row.NKK||row.nkk||'').replace(/\D/g,'') || nik.slice(0,12)+'0000',
      nama, jenis_kelamin: String(row.JK||'L').charAt(0).toUpperCase()==='P'?'P':'L',
      tgl_lahir: String(row['Tgl Lahir']||row.tgl_lahir||''), usia: parseInt(row.Usia||'30')||30,
      alamat: String(row.Alamat||row.alamat||dusun_id),
      dusun_id, rt_id: chosenTps?.rt_id||'', tps_id: chosenTps?.id||'',
      status_coklit: String(row.Status||'Belum Coklit')||'Belum Coklit',
      kategori:'DPS', sumber_data: window.lastImportFileName||'Import',
      disabilitas: String(row.Disabilitas||'').toLowerCase().includes('ya'),
      created_by: currentRole, updated_by: currentRole,
      created_at:new Date().toISOString(), updated_at:new Date().toISOString(), sync_status:'pending'
    };
    buffer.push(pm);
    existingNIK.add(nik);
    count++;

    if(buffer.length>=IMPORT_CHUNK || i===json.length-1){
      await idbBulkAdd('pemilih', buffer);
      buffer=[];
      const pct = Math.round(((i+1)/total)*100);
      if(progressBar){ progressBar.style.width=pct+'%'; progressBar.textContent=pct+'%'; }
      if(progressLabel){ progressLabel.textContent=`${pct}% • ${i+1}/${total} • ${count} baru`; }
      // yield to UI thread to avoid freeze
      await new Promise(r=>setTimeout(r, 10));
      if(i%2000===0){
        const elapsed=((Date.now()-startTime)/1000).toFixed(1);
        if(infoEl) infoEl.innerHTML=`<div class="notice notice-info">Import progress: ${i+1}/${total} (${pct}%) | Baru: ${count} | Skip: ${skipped} | ${elapsed}s</div>` + (infoEl.innerHTML.includes('File:')?'':'');
      }
    }
  }
  await audit('IMPORT-20K','pemilih',null,{count, skipped, file:window.lastImportFileName, durationMs:Date.now()-startTime});
  isImporting=false;
  toast(`✅ Import selesai ${count} baru, ${skipped} skip • ${(Date.now()-startTime)/1000}s`);
  await renderPemilih(); await renderDashboard(); await renderRekap(); await renderPantarlih();
  scheduleAutoBackup();
  return count;
}
async function handleImportExcel(e){
  const file=e.target.files[0]; if(!file) return;
  await previewImport(file, '#importPreview', null);
}
async function executeImport(){
  const json = window.lastImportJson; if(!json || !json.length) return toast('Pilih file & preview dulu','error');
  await importJsonToDB(json);
}

// EXPORT 20K OPTIMIZED (chunked)
function toExportRows(pemilihList, dusunList){
  return pemilihList.map(p=>{
    const ds = dusunList ? dusunList.find(d=>d.id===p.dusun_id) : null;
    return {
      NIK: p.nik, NKK: p.nkk, Nama: p.nama, JK: p.jenis_kelamin, Usia: p.usia,
      Dusun: ds? ds.nama : p.dusun_id, Dusun_ID: p.dusun_id, Alamat: p.alamat,
      TPS_ID: p.tps_id, Status_Coklit: p.status_coklit, Kategori: p.kategori,
      Disabilitas: p.disabilitas?'Ya':'Tidak', Sumber: p.sumber_data, Updated_By: p.updated_by, Updated_At: p.updated_at
    };
  });
}
async function exportExcelFiltered(useCurrentFilter=false, allData=false){
  const dusunList = await idbGetAll('dusun');
  const pemilihAll = await idbGetAll('pemilih');
  let data = allData ? pemilihAll : (useCurrentFilter ? currentFilteredPemilih : pemilihAll);
  if(!data || !data.length) data = pemilihAll;
  if(data.length>20000) { if(!confirm(`Data besar ${data.length} baris, export Excel mungkin berat. Lanjut?`)) return; }
  toast(`Mempersiapkan Excel ${data.length} baris...`, 'info');
  // chunk to avoid memory spike
  const chunkSize=5000;
  let wb = XLSX.utils.book_new();
  for(let i=0;i<data.length;i+=chunkSize){
    const chunk = data.slice(i,i+chunkSize);
    const rows = toExportRows(chunk, dusunList);
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, `DPT_${Math.floor(i/chunkSize)+1}`);
    await new Promise(r=>setTimeout(r,5));
  }
  const ws2 = XLSX.utils.json_to_sheet((await idbGetAll('coklit_log')).slice(0,5000).map(l=>({Pemilih:l.pemilih_nama, Status_Lama:l.status_lama, Status_Baru:l.status_baru, Pantarlih:l.pantarlih_id, Tgl:l.tgl_coklit})));
  XLSX.utils.book_append_sheet(wb, ws2, 'Log');
  const fileName = `DPT-Sidoharjo-${data.length}-${new Date().toISOString().slice(0,10)}.xlsx`;
  XLSX.writeFile(wb, fileName);
  toast(`✅ Export Excel ${data.length} baris`);
}
async function exportCsvFiltered(useCurrentFilter=false, allData=false){
  const dusunList = await idbGetAll('dusun');
  const pemilihAll = await idbGetAll('pemilih');
  let data = allData ? pemilihAll : (useCurrentFilter ? currentFilteredPemilih : pemilihAll);
  if(!data || !data.length) data = pemilihAll;
  toast(`Mempersiapkan CSV ${data.length} baris...`, 'info');
  const rows = toExportRows(data, dusunList);
  const headers = Object.keys(rows[0]||{});
  const csvLines = [headers.join(',')];
  for(const r of rows){
    const line = headers.map(h=>{
      let v = r[h]!==undefined? String(r[h]) : '';
      if(v.includes(',') || v.includes('"') || v.includes('\n')){ v='"'+v.replace(/"/g,'""')+'"'; }
      return v;
    }).join(',');
    csvLines.push(line);
  }
  const blob = new Blob([csvLines.join('\n')], {type:'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a=document.createElement('a'); a.href=url; a.download=`DPT-Sidoharjo-${data.length}-${new Date().toISOString().slice(0,10)}.csv`; a.click();
  URL.revokeObjectURL(url);
  toast(`✅ Export CSV ${rows.length} baris`);
}
function downloadTemplateExcel(){
  const template = [
    {NIK:'3518110101900001', NKK:'3518110101900001', Nama:'SUTRISNO CONTOH', JK:'L', Usia:35, Dusun:'Jarakan', Alamat:'Jarakan RT01'},
    {NIK:'3518110101900002', NKK:'3518110101900002', Nama:'SRI RAHAYU', JK:'P', Usia:28, Dusun:'Gambyok', Alamat:'Gambyok'},
  ];
  const ws = XLSX.utils.json_to_sheet(template);
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Template');
  XLSX.writeFile(wb, 'Template-DPS-Sidoharjo.xlsx');
}
function downloadTemplateCsv(){
  const csv = `NIK,NKK,Nama,Dusun,JK,Usia,Alamat,Status_Coklit
3518110101900001,3518110101900001,SUTRISNO,Jarakan,L,35,Jarakan RT01,Belum Coklit
3518110101900002,3518110101900002,SRI RAHAYU,Gambyok,P,28,Gambyok RT02,Belum Coklit`;
  const blob=new Blob([csv],{type:'text/csv'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download='Template-DPS-Sidoharjo.csv'; a.click(); URL.revokeObjectURL(url);
}

// STORAGE INFO
async function updateStorageInfo(){
  try{
    if(navigator.storage && navigator.storage.estimate){
      const est = await navigator.storage.estimate();
      const usedMB = ((est.usage||0)/1024/1024).toFixed(1);
      const quotaMB = ((est.quota||0)/1024/1024).toFixed(0);
      const pct = est.quota ? Math.round((est.usage/est.quota)*100) : 0;
      const el=$('#storageInfo');
      if(el) el.innerHTML=`💾 Browser Storage: <b>${usedMB} MB / ${quotaMB} MB (${pct}%)</b> • Pemilih: ${totalPemilihCache} • <span class="storage-bar"><div class="storage-used" style="width:${pct}%"></div></span>`;
    }
  }catch(e){}
}

// AUTO BACKUP CLOUD - NEW for 20k
function scheduleAutoBackup(){
  if(!googleConfig.autoBackup) return;
  if(autoBackupTimer) clearTimeout(autoBackupTimer);
  const badge=$('#autoBackupBadge');
  if(badge){ badge.textContent='⏳ Auto Backup terjadwal...'; badge.className='badge badge-autobackup'; }
  autoBackupTimer = setTimeout(async ()=>{
    if(!navigator.onLine){
      if(badge){ badge.textContent='📴 Offline - Queue'; badge.className='badge badge-autobackup off'; }
      return;
    }
    if(!googleConfig.appsScriptUrl){
      if(badge){ badge.textContent='⚙️ Auto Backup: Butuh Config Sheets'; badge.className='badge badge-autobackup off'; }
      return;
    }
    await autoBackupToCloud();
  }, AUTO_BACKUP_DEBOUNCE);
}
async function autoBackupToCloud(){
  const badge=$('#autoBackupBadge');
  try{
    if(badge){ badge.textContent='☁️ Auto Backup sync...'; badge.className='badge badge-autobackup'; }
    const pemilih = await idbGetAll('pemilih');
    // sync only pending
    const pending = pemilih.filter(p=>p.sync_status==='pending');
    const toSync = pending.length? pending : pemilih.slice(-SYNC_BATCH); // if none pending, sync latest 1000 as heartbeat
    if(toSync.length===0){
      if(badge){ badge.textContent='✅ Auto Backup: Sudah sinkron'; badge.className='badge badge-autobackup on'; }
      return;
    }
    // split into batches 1000 to avoid payload too large for 20k
    for(let i=0;i<toSync.length;i+=SYNC_BATCH){
      const batch = toSync.slice(i,i+SYNC_BATCH);
      const payload = {action:'upsertPemilih', sheetId:googleConfig.sheetId, data: batch, desa:MASTER_WILAYAH.desa, auto:true};
      await fetch(googleConfig.appsScriptUrl,{method:'POST', body:JSON.stringify(payload), headers:{'Content-Type':'text/plain'}});
      // mark synced
      for(const p of batch){ p.sync_status='synced'; await idbAdd('pemilih', p); }
      await new Promise(r=>setTimeout(r,200));
    }
    // also clear queue
    await idbClear('sync_queue');
    if(badge){ badge.textContent=`✅ Auto Backup: ${toSync.length} tersinkron ${new Date().toLocaleTimeString('id-ID')}`; badge.className='badge badge-autobackup on'; }
    toast(`☁️ Auto backup ${toSync.length} data ke cloud`);
  }catch(err){
    if(badge){ badge.textContent='⚠️ Auto Backup gagal, retry nanti'; badge.className='badge badge-autobackup off'; }
    console.warn('auto backup fail', err);
  }
}
function saveGoogleConfig(){
  const url = $('#gsUrl').value.trim();
  const sheetId = $('#gsSheetId').value.trim();
  const folder = $('#gsFolderId').value.trim();
  const auto = $('#gsAutoBackup') ? $('#gsAutoBackup').checked : true;
  googleConfig={appsScriptUrl:url, sheetId, driveFolderId:folder, autoBackup:auto};
  localStorage.setItem('coklit-google-config', JSON.stringify(googleConfig));
  if($('#gsStatus')) $('#gsStatus').innerHTML='<div class="notice notice-success">Konfigurasi disimpan. Auto backup '+(auto?'ON':'OFF')+'</div>';
  toast('Config disimpan. Auto backup '+(auto?'ON':'OFF'));
  if(auto) scheduleAutoBackup();
}
async function testGoogleConnection(){
  if(!googleConfig.appsScriptUrl) return toast('Isi Apps Script URL dulu','error');
  if($('#gsStatus')) $('#gsStatus').textContent='Menguji...';
  try{
    const res = await fetch(googleConfig.appsScriptUrl+'?action=ping',{method:'GET'});
    const txt = await res.text();
    if($('#gsStatus')) $('#gsStatus').innerHTML=`<div class="notice notice-success">Terhubung: ${escapeHtml(txt.slice(0,200))}</div>`;
    toast('Koneksi OK');
  }catch(err){
    if($('#gsStatus')) $('#gsStatus').innerHTML=`<div class="notice notice-warn">Gagal koneksi, queue offline: ${escapeHtml(err.message)}</div>`;
    toast('Gagal koneksi','error');
  }
}
async function addSyncQueue(item){
  const entry={id:'sq-'+Date.now()+'-'+Math.random().toString(36).slice(2), ...item, created_at:new Date().toISOString(), attempts:0, status:'pending'};
  await idbAdd('sync_queue', entry);
  scheduleAutoBackup();
}
async function syncToGoogleSheets(){
  const pemilih = await idbGetAll('pemilih');
  if(!googleConfig.appsScriptUrl) return toast('Atur Apps Script URL dulu','error');
  const btn=$('#btnSyncSheets'); if(btn){ btn.disabled=true; btn.textContent='Sync...'; }
  try{
    // batch sync for 20k
    for(let i=0;i<pemilih.length;i+=SYNC_BATCH){
      const batch = pemilih.slice(i,i+SYNC_BATCH);
      const payload = {action:'upsertPemilih', sheetId:googleConfig.sheetId, data: batch, desa:MASTER_WILAYAH.desa};
      await fetch(googleConfig.appsScriptUrl,{method:'POST', body:JSON.stringify(payload), headers:{'Content-Type':'text/plain'}});
      if($('#gsStatus')) $('#gsStatus').innerHTML=`<div class="notice notice-info">Sync progress ${Math.min(i+SYNC_BATCH, pemilih.length)}/${pemilih.length}</div>`;
      await new Promise(r=>setTimeout(r,100));
    }
    for(const p of pemilih){ p.sync_status='synced'; await idbAdd('pemilih', p); }
    await idbClear('sync_queue');
    if($('#gsStatus')) $('#gsStatus').innerHTML=`<div class="notice notice-success">✅ Sync ${pemilih.length} record selesai</div>`;
    toast(`Sync Sheets ${pemilih.length} pemilih`);
  }catch(err){
    if($('#gsStatus')) $('#gsStatus').innerHTML=`<div class="notice notice-warn">Sync gagal: ${escapeHtml(err.message)}</div>`;
    toast('Sync gagal','error');
  }finally{ if(btn){ btn.disabled=false; btn.textContent='🔄 Sync ke Google Sheets'; } }
}
async function loadFromGoogleSheets(){
  if(!googleConfig.appsScriptUrl) return toast('Atur Apps Script URL dulu','error');
  try{
    const res = await fetch(googleConfig.appsScriptUrl+`?action=getPemilih&sheetId=${googleConfig.sheetId}`,{method:'GET'});
    const data = await res.json();
    if(Array.isArray(data)){
      let batch=[];
      for(let i=0;i<data.length;i++){
        const row=data[i];
        const pm={id:row.id||'pm-'+Date.now()+'-'+i, nik:String(row.nik||''), nkk:String(row.nkk||''), nama:String(row.nama||''), jenis_kelamin:row.jenis_kelamin||'L', tgl_lahir:row.tgl_lahir||'', usia:parseInt(row.usia)||30, alamat:row.alamat||'', dusun_id:row.dusun_id||'dusun-jarakan', rt_id:row.rt_id||'', tps_id:row.tps_id||'', status_coklit:row.status_coklit||'Belum Coklit', kategori:row.kategori||'DPS', sumber_data:'Sheets', disabilitas:!!row.disabilitas, created_at:new Date().toISOString(), updated_at:new Date().toISOString(), sync_status:'synced'};
        if(!pm.nama || !pm.nik) continue;
        batch.push(pm);
        if(batch.length>=IMPORT_CHUNK){ await idbBulkAdd('pemilih', batch); batch=[]; }
      }
      if(batch.length) await idbBulkAdd('pemilih', batch);
      toast(`Load dari Sheets ${data.length} pemilih`); await renderPemilih(); await renderDashboard();
    }else{
      if($('#gsStatus')) $('#gsStatus').innerHTML=`<div class="notice notice-info">Response: ${escapeHtml(JSON.stringify(data).slice(0,500))}</div>`;
    }
  }catch(err){ toast('Load Sheets gagal: '+err.message,'error'); }
}
async function backupToDrive(){
  if(!googleConfig.appsScriptUrl) return toast('Atur Apps Script URL dulu','error');
  const all = await idbGetAll('pemilih'); const logs = await idbGetAll('coklit_log');
  const backup = {desa:MASTER_WILAYAH.desa, exportAt:new Date().toISOString(), pemilih:all.slice(-5000), logs:logs.slice(-1000), stats:{total:all.length, note:'Backup 5000 terbaru untuk 20k'}};
  try{
    const res = await fetch(googleConfig.appsScriptUrl,{method:'POST', body:JSON.stringify({action:'backupToDrive', folderId:googleConfig.driveFolderId, data:backup}), headers:{'Content-Type':'text/plain'}});
    const j = await res.json();
    if($('#gsStatus')) $('#gsStatus').innerHTML=`<div class="notice notice-success">Backup Drive: <a href="${j.fileUrl}" target="_blank">Buka File</a></div>`;
    toast('Backup Drive sukses');
  }catch(err){ toast('Backup Drive gagal: '+err.message,'error'); }
}
function cetakDusun(dusunId){
  const dsn = MASTER_WILAYAH.dusun.find(d=>d.id===dusunId);
  idbGetAll('pemilih').then(pemilih=>{
    const list = pemilih.filter(p=>p.dusun_id===dusunId);
    const html = `<h2>DPT - Desa Sidoharjo ${dsn?.nama}</h2><p>${list.length} pemilih • 35.18.11.2009</p><table border="1" cellspacing="0" cellpadding="5" style="width:100%;border-collapse:collapse;font-size:11px"><tr><th>No</th><th>NIK</th><th>Nama</th><th>L/P</th><th>Alamat</th><th>Status</th></tr>${list.slice(0,500).map((p,i)=>`<tr><td>${i+1}</td><td>${p.nik}</td><td>${p.nama}</td><td>${p.jenis_kelamin}</td><td>${p.alamat}</td><td>${p.status_coklit}</td></tr>`).join('')}</table>`;
    const w=window.open('','_blank'); w.document.write(`<html><head><title>DPT ${dsn?.nama}</title></head><body>${html}</body></html>`); w.document.close(); w.print();
  });
}
async function cetakDaftarHadir(){
  const tpsId = $('#cetakTps').value;
  const all = await idbGetAll('pemilih');
  const list = tpsId? all.filter(p=>p.tps_id===tpsId) : all.slice(0,200);
  const html = `<h2>Daftar Hadir</h2><p>TPS: ${tpsId||'Semua'} | ${list.length}</p><table border="1" cellspacing="0" cellpadding="5" style="width:100%;border-collapse:collapse;font-size:11px"><tr><th>No</th><th>Nama</th><th>NIK</th><th>Alamat</th><th>TTD</th></tr>${list.map((p,i)=>`<tr><td>${i+1}</td><td>${p.nama}</td><td>${p.nik}</td><td>${p.alamat}</td><td></td></tr>`).join('')}</table>`;
  const w=window.open('','_blank'); w.document.write(`<html><head><title>Daftar Hadir</title></head><body>${html}</body></html>`); w.document.close(); w.print();
}
async function cetakBeritaAcara(){
  const all = await idbGetAll('pemilih');
  const totalDPT = all.filter(p=>!['Meninggal','Pindah Keluar','TMS','Ganda'].includes(p.status_coklit)).length;
  const html = `<h2 style="text-align:center">BA DPT SIDOHARJO 35.18.11.2009</h2><table border="1" cellpadding="6" style="border-collapse:collapse"><tr><td>Total</td><td>${all.length}</td></tr><tr><td>DPT Final</td><td><b>${totalDPT}</b></td></tr></table>`;
  const w=window.open('','_blank'); w.document.write(`<html><body>${html}</body></html>`); w.document.close(); w.print();
}
async function addPemilihBaru(){
  const fd = {nama:$('#formNama').value.trim(), nik:$('#formNik').value.trim(), nkk:$('#formNkk').value.trim(), dusun_id:$('#formDusun').value, jk:$('#formJk').value, usia:parseInt($('#formUsia').value)||17, alamat:$('#formAlamat').value.trim()};
  if(!fd.nama||!fd.nik) return toast('Nama & NIK wajib','error');
  if(fd.nik.length!==16) return toast('NIK harus 16 digit','error');
  const exists = (await idbGetAll('pemilih')).find(p=>p.nik===fd.nik);
  if(exists) return toast('NIK sudah ada: '+exists.nama,'error');
  const tpsList = (await idbGetAll('tps')).filter(t=>t.dusun_id===fd.dusun_id);
  const tps = tpsList[0];
  const pm={id:'pm-'+Date.now(), nik:fd.nik, nkk:fd.nkk||fd.nik.slice(0,12)+'0000', nama:fd.nama, jenis_kelamin:fd.jk, usia:fd.usia, tgl_lahir:'', alamat:fd.alamat||fd.dusun_id, dusun_id:fd.dusun_id, rt_id:tps?.rt_id||'', tps_id:tps?.id||'', status_coklit:'Pemilih Baru', kategori:'Tambahan', sumber_data:'Tambahan', disabilitas:false, created_by:currentRole, updated_by:currentRole, created_at:new Date().toISOString(), updated_at:new Date().toISOString(), sync_status:'pending'};
  await idbAdd('pemilih', pm); await audit('CREATE','pemilih',null,pm); await addSyncQueue({type:'create', payload:pm});
  toast('Pemilih baru: '+pm.nama);
  $('#formNama').value=''; $('#formNik').value=''; $('#formNkk').value=''; $('#formAlamat').value='';
  await renderPemilih(); await renderDashboard();
}
async function deletePemilih(id){
  if(!confirm('Hapus pemilih ini?')) return;
  const old = await idbGet('pemilih', id);
  await idbDelete('pemilih', id);
  await audit('DELETE','pemilih',old,null);
  toast('Pemilih dihapus'); await renderPemilih(); await renderDashboard();
  scheduleAutoBackup();
}
async function renderAudit(){
  const logs = (await idbGetAll('audit_trail')).sort((a,b)=> new Date(b.timestamp)-new Date(a.timestamp)).slice(0,100);
  if($('#auditTbody')) $('#auditTbody').innerHTML = logs.map(l=>`<tr><td>${formatTgl(l.timestamp)}<br><small>${new Date(l.timestamp).toLocaleTimeString()}</small></td><td>${l.user_id}</td><td>${l.aksi}</td><td>${l.entitas}</td><td><small>${escapeHtml(l.after?.slice(0,80)||'')}</small></td></tr>`).join('') || '<tr><td colspan="5">Belum ada log</td></tr>';
}
async function renderPublic(){
  const pemilih = await idbGetAll('pemilih');
  const dusun = await idbGetAll('dusun');
  let html='<div class="grid grid-2">';
  dusun.forEach(d=>{
    const list = pemilih.filter(p=>p.dusun_id===d.id && !['Meninggal','Pindah Keluar','TMS','Ganda'].includes(p.status_coklit));
    html+=`<div class="card"><h3>${escapeHtml(d.nama)}</h3><div class="mt-2 text-sm">DPT: <b>${list.length}</b> | L: ${list.filter(p=>p.jenis_kelamin==='L').length} | P: ${list.filter(p=>p.jenis_kelamin==='P').length}</div></div>`;
  });
  html+='</div>';
  if($('#publicView')) $('#publicView').innerHTML=html;
}
async function exportLocalBackup(){
  const data={desa:MASTER_WILAYAH.desa, pemilih:await idbGetAll('pemilih'), exportAt:new Date().toISOString()};
  const blob=new Blob([JSON.stringify(data)],{type:'application/json'});
  const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=`backup-coklit-${new Date().toISOString().slice(0,10)}.json`; a.click(); URL.revokeObjectURL(url);
}
async function exportExcel(){ exportExcelFiltered(false,true); }
function updateOnlineStatus(){
  const online=navigator.onLine;
  const badge=$('#onlineBadge');
  if(badge){ badge.textContent= online? '● Online' : '● Offline'; badge.className= 'badge '+(online? 'badge-online':'badge-offline'); }
  if(online) scheduleAutoBackup();
}
function setRole(role){
  currentRole=role; localStorage.setItem('coklit-role',role);
  if($('#roleBadge')) $('#roleBadge').textContent=role;
  toast('Role: '+role); renderPemilih();
}

window.addEventListener('DOMContentLoaded', async ()=>{
  await openDB(); await seedMaster(); initNav(); initSig();
  renderDashboard(); renderMaster(); renderPemilih(); renderPantarlih(); renderRekap(); renderAudit(); renderPublic(); updateOnlineStatus();
  window.addEventListener('online', updateOnlineStatus); window.addEventListener('offline', updateOnlineStatus);

  $('#gsUrl').value=googleConfig.appsScriptUrl||'';
  $('#gsSheetId').value=googleConfig.sheetId||'';
  $('#gsFolderId').value=googleConfig.driveFolderId||'';
  if($('#gsAutoBackup')) $('#gsAutoBackup').checked = googleConfig.autoBackup!==false;
  if($('#roleBadge')) $('#roleBadge').textContent=currentRole;
  if($('#roleSelect')) $('#roleSelect').value=currentRole;
  if($('#pageSizeSel')) $('#pageSizeSel').value=pageSize;

  $('#filterSearch')?.addEventListener('input', e=>{ pemilihFilter.search=e.target.value; currentPage=1; renderPemilih(); });
  $('#filterDusun')?.addEventListener('change', e=>{ pemilihFilter.dusun=e.target.value; currentPage=1; renderPemilih(); });
  $('#filterStatus')?.addEventListener('change', e=>{ pemilihFilter.status=e.target.value; currentPage=1; renderPemilih(); });
  $('#filterTps')?.addEventListener('change', e=>{ pemilihFilter.tps=e.target.value; currentPage=1; renderPemilih(); });
  $('#btnResetFilter')?.addEventListener('click',()=>{ pemilihFilter={search:'', dusun:'', status:'', tps:''}; $('#filterSearch').value=''; if($('#filterDusun')) $('#filterDusun').value=''; if($('#filterStatus')) $('#filterStatus').value=''; if($('#filterTps')) $('#filterTps').value=''; currentPage=1; renderPemilih(); });

  $('#excelInput')?.addEventListener('change', async e=>{ const f=e.target.files[0]; if(f) await previewImport(f, '#importPreview', null); });
  $('#btnDoImport')?.addEventListener('click', executeImport);
  $('#btnClearImport')?.addEventListener('click', ()=>{ $('#excelInput').value=''; $('#importPreview').innerHTML=''; window.lastImportJson=null; });

  $('#pemilihImportInput')?.addEventListener('change', async e=>{ const f=e.target.files[0]; if(f) await previewImport(f, '#pemilihImportPreview', '#pemilihImportInfo'); });
  $('#btnImportPemilihPreview')?.addEventListener('click', async ()=>{ const inp=$('#pemilihImportInput'); if(inp.files[0]) await previewImport(inp.files[0], '#pemilihImportPreview', '#pemilihImportInfo'); else toast('Pilih file dulu','error'); });
  $('#btnImportPemilihExec')?.addEventListener('click', async ()=>{ const j=window.lastImportJson; if(!j) return toast('Preview dulu','error'); await importJsonToDB(j); });
  $('#btnImportClear')?.addEventListener('click', ()=>{ $('#pemilihImportInput').value=''; $('#pemilihImportPreview').innerHTML=''; if($('#pemilihImportInfo')) $('#pemilihImportInfo').innerHTML=''; window.lastImportJson=null; });

  $('#btnExportPemilihExcel')?.addEventListener('click', ()=> exportExcelFiltered(true,false));
  $('#btnExportPemilihCsv')?.addEventListener('click', ()=> exportCsvFiltered(true,false));
  $('#btnExportPemilihExcelAll')?.addEventListener('click', ()=> exportExcelFiltered(false,true));
  $('#btnExportPemilihCsvAll')?.addEventListener('click', ()=> exportCsvFiltered(false,true));

  $('#btnClearSig')?.addEventListener('click', clearSig);
  $('#btnInstall')?.addEventListener('click', ()=>{ if(window.deferredPrompt){ window.deferredPrompt.prompt(); } });

  $('#btnSaveGoogle')?.addEventListener('click', saveGoogleConfig);
  $('#btnTestGoogle')?.addEventListener('click', testGoogleConnection);
  $('#btnSyncSheets')?.addEventListener('click', syncToGoogleSheets);
  $('#btnLoadSheets')?.addEventListener('click', loadFromGoogleSheets);
  $('#btnBackupDrive')?.addEventListener('click', backupToDrive);

  $('#btnExportJson')?.addEventListener('click', exportLocalBackup);
  $('#btnExportExcel')?.addEventListener('click', ()=>exportExcelFiltered(false,true));
  $('#btnExportCsv')?.addEventListener('click', ()=>exportCsvFiltered(false,true));
  $('#btnGenerate20k')?.addEventListener('click', generateDummy20k);

  $('#roleSelect')?.addEventListener('change', e=> setRole(e.target.value));

  const tps = await idbGetAll('tps');
  const selCetak = $('#cetakTps'); if(selCetak) tps.forEach(t=>{ const o=document.createElement('option'); o.value=t.id; o.textContent=`${t.nomor} - ${t.dusun_id}`; selCetak.appendChild(o); });

  // PWA install
  window.addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); window.deferredPrompt=e; const btn=$('#installBtn'); if(btn) btn.style.display='inline-flex'; });

  $('#coklitFoto')?.addEventListener('change', async e=>{
    if(e.target.files[0]){
      const b64 = await fileToBase64(e.target.files[0]);
      const img=$('#existingFoto'); if(img){ img.src=b64; img.style.display='block'; }
    }
  });
  $('#btnMenu')?.addEventListener('click',()=> $('#sidebar').classList.toggle('open'));

  // storage persist badge
  if(navigator.storage && navigator.storage.persisted){
    navigator.storage.persisted().then(p=>{ const b=$('#storagePersistBadge'); if(b){ b.textContent=p?'💾 Persistent: ON':'💾 Persistent: OFF'; b.className='badge '+(p?'badge-online':'badge-offline'); } });
  }

  const urlParams=new URLSearchParams(location.search);
  if(urlParams.get('public')==='1'){
    $$('.section').forEach(el=>el.classList.add('hidden'));
    $('#section-public').classList.remove('hidden');
    $('header').style.display='none'; $('#sidebar').style.display='none';
  }
  fetch('./Code.gs').then(r=>r.text()).then(t=>{
    const el1=$('#codeGsArea'); if(el1) el1.value=t.slice(0,1500)+'\n... lihat file Code.gs';
    const el2=$('#codeGsAreaFull'); if(el2) el2.value=t;
  }).catch(()=>{});
});

// Dummy generator 20k for testing (optional)
async function generateDummy20k(){
  if(!confirm('Generate 20.000 data dummy? Ini akan menambah ~20k ke DB (memakan waktu ±20 detik). Tetap aman PWA. Lanjut?')) return;
  if(isImporting) return toast('Sedang import','info');
  isImporting=true;
  const dusunList = await idbGetAll('dusun');
  const tpsList = await idbGetAll('tps');
  const batch=[]; const total=20000;
  const existing = new Set((await idbGetAll('pemilih')).map(p=>p.nik));
  for(let i=0;i<total;i++){
    const ds = dusunList[i % dusunList.length];
    const tps = tpsList.filter(t=>t.dusun_id===ds.id)[i%6] || tpsList[0];
    const nik = `3518${String(100000+ (i%100000)).padStart(6,'0')}${String(2000000000+i).slice(0,8)}`.slice(0,16);
    if(existing.has(nik)) continue;
    batch.push({
      id:'pm'+Date.now()+i,
      nik, nkk: nik.slice(0,12)+'0000',
      nama: `Penduduk ${i+1} ${ds.nama}`,
      jenis_kelamin: i%2?'L':'P', usia: 17+(i%60), tgl_lahir: `1990-01-${String((i%28)+1).padStart(2,'0')}`,
      alamat: `${ds.nama} RT ${(i%8)+1}/RW ${(i%4)+1}`,
      dusun_id: ds.id, rt_id: tps.rt_id, tps_id: tps.id,
      status_coklit: i%7===0?'Belum Coklit':'OK', kategori:'DPS', sumber_data:'Dummy-20k',
      disabilitas: i%50===0, created_by:'generator', updated_by:'generator',
      created_at:new Date().toISOString(), updated_at:new Date().toISOString(), sync_status:'pending'
    });
    if(batch.length>=IMPORT_CHUNK){
      await idbBulkAdd('pemilih', batch);
      batch.length=0;
      toast(`Generate ${i+1}/${total}...`,'info');
      await new Promise(r=>setTimeout(r,5));
    }
  }
  if(batch.length) await idbBulkAdd('pemilih', batch);
  isImporting=false;
  toast(`✅ 20k data dummy generated`); await renderPemilih(); await renderDashboard();
  scheduleAutoBackup();
}

// Expose
window.openCoklitModal=openCoklitModal;
window.closeCoklitModal=closeCoklitModal;
window.saveCoklit=saveCoklit;
window.deletePemilih=deletePemilih;
window.distribusiTugas=distribusiTugas;
window.cetakDusun=cetakDusun;
window.cetakDaftarHadir=cetakDaftarHadir;
window.cetakBeritaAcara=cetakBeritaAcara;
window.addPemilihBaru=addPemilihBaru;
window.showSection=showSection;
window.exportExcelFiltered=exportExcelFiltered;
window.exportCsvFiltered=exportCsvFiltered;
window.downloadTemplateExcel=downloadTemplateExcel;
window.downloadTemplateCsv=downloadTemplateCsv;
window.goPage=goPage;
window.generateDummy20k=generateDummy20k;
window.scheduleAutoBackup=scheduleAutoBackup;
