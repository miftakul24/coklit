/** 
 * CoklitDPT-Sidoharjo - Google Apps Script Backend
 * Desa Sidoharjo, Kec. Tanjunganom, Kab. Nganjuk - Kode: 35.18.11.2009
 * Fitur: Bridge PWA Offline-First ↔ Google Sheets ↔ Drive
 * 
 * CARA PAKAI:
 * 1. Buat Google Sheet baru (kosong)
 * 2. Copy Sheet ID dari URL: https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit
 * 3. Buka Extensions → Apps Script → Hapus code default → Paste file ini
 * 4. Deploy → New Deployment → Type: Web App → Execute as: Me → Who has access: Anyone
 * 5. Copy Web App URL, paste di aplikasi PWA menu Sync Google
 * 6. Sheet akan auto-create tab 'pemilih' dan 'log'
 */

function doGet(e){
  const action = e.parameter.action;
  if(action==='ping') return jsonRes({ok:true, msg:'CoklitDPT-Sidoharjo connected - Desa 35.18.11.2009', time:new Date().toISOString(), desa:'Sidoharjo'});
  if(action==='getPemilih'){
    const sheetId = e.parameter.sheetId;
    const ss = sheetId ? SpreadsheetApp.openById(sheetId) : SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName('pemilih') || ss.getSheets()[0];
    if(!sh) return jsonRes([]);
    const data = sh.getDataRange().getValues();
    if(data.length<2) return jsonRes([]);
    const headers = data[0];
    const rows = data.slice(1).map(r=>{
      const o={}; headers.forEach((h,i)=> o[h]=r[i]); return o;
    });
    return jsonRes(rows);
  }
  return jsonRes({ok:false, msg:'Unknown action, use ?action=ping or ?action=getPemilih&sheetId=xxx'});
}

function doPost(e){
  try{
    const body = JSON.parse(e.postData.contents);
    const sheetId = body.sheetId;
    const ss = sheetId ? SpreadsheetApp.openById(sheetId) : SpreadsheetApp.getActiveSpreadsheet();

    if(body.action==='upsertPemilih'){
      const sh = ss.getSheetByName('pemilih') || ss.insertSheet('pemilih');
      const headers = ['id','nik','nkk','nama','jenis_kelamin','usia','tgl_lahir','alamat','dusun_id','rt_id','tps_id','status_coklit','kategori','sumber_data','disabilitas','updated_by','updated_at','desa_kode'];
      if(sh.getLastRow()===0){
        sh.appendRow(headers);
      } else {
        // ensure header row exists correctly
        const firstRow = sh.getRange(1,1,1,headers.length).getValues()[0];
        if(firstRow[0]!=='id'){
          sh.clear();
          sh.appendRow(headers);
        }
      }
      const data = body.data || [];
      // Build index map for upsert
      const existing = sh.getDataRange().getValues();
      const map = {}; // id -> row number
      const idxId = 0;
      for(let i=1;i<existing.length;i++){
        const idVal = existing[i][idxId];
        if(idVal) map[idVal] = i+1;
      }
      let updated=0, inserted=0;
      data.forEach(p=>{
        const row = [
          p.id||'',
          p.nik||'',
          p.nkk||'',
          p.nama||'',
          p.jenis_kelamin||'',
          p.usia||'',
          p.tgl_lahir||'',
          p.alamat||'',
          p.dusun_id||'',
          p.rt_id||'',
          p.tps_id||'',
          p.status_coklit||'',
          p.kategori||'',
          p.sumber_data||'',
          p.disabilitas?'TRUE':'',
          p.updated_by||'',
          p.updated_at||new Date().toISOString(),
          (body.desa&&body.desa.kode_kemendagri)||'35.18.11.2009'
        ];
        if(map[p.id]){
          sh.getRange(map[p.id],1,1,row.length).setValues([row]);
          updated++;
        } else {
          sh.appendRow(row);
          inserted++;
        }
      });
      const logSh = ss.getSheetByName('log') || ss.insertSheet('log');
      if(logSh.getLastRow()===0) logSh.appendRow(['timestamp','action','count','inserted','updated','desa']);
      logSh.appendRow([new Date().toISOString(), 'upsertPemilih', data.length, inserted, updated, 'Sidoharjo']);
      return jsonRes({ok:true, total:data.length, inserted, updated});
    }

    if(body.action==='backupToDrive'){
      const folderId = body.folderId;
      const json = JSON.stringify(body.data, null, 2);
      let folder;
      if(folderId){
        try{ folder = DriveApp.getFolderById(folderId); } catch(err){ folder = DriveApp.getRootFolder(); }
      } else {
        folder = DriveApp.getRootFolder();
      }
      const fileName = 'backup-coklit-sidoharjo-'+ Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd-HH-mm-ss')+'.json';
      const file = folder.createFile(fileName, json, MimeType.PLAIN_TEXT);
      // also backup as sheet snapshot
      const ssBackup = SpreadsheetApp.create('Backup DPT Sidoharjo '+new Date().toISOString().slice(0,10));
      const fileBackup = DriveApp.getFileById(ssBackup.getId());
      if(folderId) folder.addFile(fileBackup);
      return jsonRes({ok:true, fileId:file.getId(), fileUrl:file.getUrl(), sheetBackupUrl:ssBackup.getUrl()});
    }

    return jsonRes({ok:false, msg:'Unknown action doPost: '+body.action});
  }catch(err){
    return jsonRes({ok:false, error:err.message, stack:err.stack});
  }
}

function jsonRes(obj){
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// Utility untuk setup sheet awal manual dari editor
function setupSheets(){
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName('pemilih');
  if(!sh) sh = ss.insertSheet('pemilih');
  sh.clear();
  sh.appendRow(['id','nik','nkk','nama','jenis_kelamin','usia','tgl_lahir','alamat','dusun_id','rt_id','tps_id','status_coklit','kategori','sumber_data','disabilitas','updated_by','updated_at','desa_kode']);
  sh.appendRow(['sample-1','3518110101900001','3518110101900001','SUTRISNO SAMPLE','L',35,'1990-01-01','Gambyok RT01','dusun-gambyok','dusun-gambyok-rw1-rt1','dusun-gambyok-rw1-rt1-tps','OK','DPS','DPS','','Panitia',new Date().toISOString(),'35.18.11.2009']);

  let log = ss.getSheetByName('log');
  if(!log) log = ss.insertSheet('log');
  log.clear();
  log.appendRow(['timestamp','action','count','inserted','updated','desa']);
  log.appendRow([new Date().toISOString(),'setupInitial',1,1,0,'Sidoharjo']);
}
