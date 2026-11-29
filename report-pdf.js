/* دبّرها — polished A4 personal financial report.
 * Offline canvas-to-PDF generator; no print dialogs, remote assets, or financial-data writes.
 * The greeting name comes only from state.settings.name; timestamps are captured locally at generation.
 */
(function(root){
'use strict';
const PAGE_W=1240, PAGE_H=1754, PDF_W=595.28, PDF_H=841.89;
/* Pages are laid out in PAGE_W×PAGE_H units but drawn SCALE times larger, so
   text stays sharp when zoomed (2.5 → about 375 DPI on A4). Kept under the
   16.7M-pixel canvas limit of iPhone Safari. */
const SCALE=Math.min(2.5,Math.sqrt(16e6/(PAGE_W*PAGE_H))), IMG_W=Math.round(PAGE_W*SCALE), IMG_H=Math.round(PAGE_H*SCALE);
const JPEG_QUALITY=.92;
const C={
  navy:'#281344', navy2:'#482274', mint:'#BC8A35', mintSoft:'#F5F1F9',
  mintInk:'#52269B', coral:'#B92342', rose:'#FFF5F6', paper:'#FFFFFF',
  ink:'#251934', gray:'#5F576B', line:'#DFD5E9', soft:'#F3EEF8', white:'#FFFFFF'
};
const fmt=v=>String(v===undefined||v===null?'':v);
function font(ctx,size=22,weight=400){
  ctx.font=weight+' '+size+'px "Rubik",Tahoma,Arial,sans-serif';
}
function rtl(ctx,value,x,y,size=22,color=C.ink,weight=400,maxWidth){
  ctx.save();font(ctx,size,weight);ctx.fillStyle=color;
  ctx.direction='rtl';ctx.textAlign='right';ctx.textBaseline='middle';
  ctx.fillText(fmt(value),x,y,maxWidth);ctx.restore();
}
function ltr(ctx,value,x,y,size=22,color=C.ink,weight=400,maxWidth){
  ctx.save();font(ctx,size,weight);ctx.fillStyle=color;
  ctx.direction='ltr';ctx.textAlign='left';ctx.textBaseline='middle';
  ctx.fillText(fmt(value),x,y,maxWidth);ctx.restore();
}
function rect(ctx,x,y,w,h,fill,stroke){
  ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1.5;ctx.strokeRect(x+.75,y+.75,w-1.5,h-1.5);}
}
function rounded(ctx,x,y,w,h,r,fill,stroke){
  const radius=Math.min(r,w/2,h/2);
  ctx.save();ctx.beginPath();
  ctx.moveTo(x+radius,y);ctx.arcTo(x+w,y,x+w,y+h,radius);
  ctx.arcTo(x+w,y+h,x,y+h,radius);ctx.arcTo(x,y+h,x,y,radius);
  ctx.arcTo(x,y,x+w,y,radius);ctx.closePath();
  if(fill){ctx.fillStyle=fill;ctx.fill();}
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1.5;ctx.stroke();}
  ctx.restore();
}
function line(ctx,x1,y1,x2,y2,color=C.line,width=2){
  ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;
  ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
}
function wrap(ctx,value,maxWidth,maxLines=2){
  const words=fmt(value).replace(/\s+/g,' ').trim().split(' ');
  const lines=[];let current='';
  for(const word of words){
    const next=current?current+' '+word:word;
    if(ctx.measureText(next).width<=maxWidth){current=next;continue;}
    if(current){lines.push(current);current=word;}else current=word;
    if(lines.length>=maxLines){lines[maxLines-1]+='…';return lines;}
  }
  if(current)lines.push(current);
  return lines.slice(0,maxLines);
}
function prepareReport(report,when=new Date()){
  if(!report||!Array.isArray(report.entries)||!Array.isArray(report.wallets))
    throw Error('تعذر تحضير بيانات الكشف.');
  const now=new Date(when);
  if(!Number.isFinite(now.getTime()))throw Error('تعذر تحديد تاريخ إنشاء التقرير.');
  const name=typeof report.ownerName==='string'?report.ownerName.trim().slice(0,40):'';
  return {
    ...report, ownerName:name||'غير مسجّل',
    generatedDate:new Intl.DateTimeFormat('ar-IQ',{day:'numeric',month:'long',year:'numeric'}).format(now),
    generatedTime:new Intl.DateTimeFormat('ar-IQ',{hour:'2-digit',minute:'2-digit',hour12:true}).format(now),
    generatedAt:now
  };
}
function gradient(ctx,x,y,w,h,stops){
  const g=ctx.createLinearGradient(x,y,x+w,y+h);
  stops.forEach(([p,c])=>g.addColorStop(p,c));
  return g;
}
function ribbon(ctx){
  // Draw the approved purple-and-gold corner as vector paths, not a static screenshot.
  ctx.save();
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(470,0);
  ctx.bezierCurveTo(305,87,110,58,0,180);ctx.closePath();
  ctx.fillStyle=gradient(ctx,0,0,430,140,[[0,'#281344'],[.6,'#502D80'],[1,'#8355AF']]);ctx.fill();
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(120,0);
  ctx.bezierCurveTo(69,65,31,103,0,127);ctx.closePath();
  ctx.fillStyle='#5B318B';ctx.fill();
  ctx.beginPath();ctx.moveTo(0,179);ctx.bezierCurveTo(110,58,305,87,470,0);
  ctx.strokeStyle=gradient(ctx,0,0,470,150,[[0,'#B77C27'],[.45,'#F3DA98'],[1,'#BC8A35']]);ctx.lineWidth=8;ctx.stroke();
  ctx.restore();
}
function pageHeader(ctx,data,isFirst){
  ribbon(ctx);
  rtl(ctx,data.brand||'دبّرها',1172,53,52,C.navy,800,450);
  line(ctx,1060,86,1172,86,C.mint,4);
  if(isFirst){
    rtl(ctx,data.extraOnly?'تقرير الدخل الإضافي':data.categoryOnly?'تقرير المصروفات حسب الفئات':data.dateOnly?'تقرير الفترة المحددة':'ملخص الشهر المالي',995,119,43,C.navy,800,660);
    rtl(ctx,'الفترة: '+data.from+'  —  '+(data.to||data.from),1172,177,21,C.ink,500,680);
    if(data.currency)rtl(ctx,'العملة: '+data.currency,513,177,21,C.gray,500,230);
    line(ctx,550,163,550,191,C.mint,1.5);
  }else{
    rtl(ctx,'تفاصيل التقرير',995,112,44,C.navy,800,640);
    rtl(ctx,'متابعة',995,163,23,C.navy2,600);
    rtl(ctx,'صاحب التقرير: '+data.ownerName,800,185,19,C.gray,500,580);
  }
}
function metaCard(ctx,data){
  rounded(ctx,69,220,1103,100,15,'#FCFAFD','#DCC69D');
  line(ctx,653,239,653,301,'#DCC69D',1.5);
  line(ctx,347,239,347,301,'#DCC69D',1.5);
  rtl(ctx,'الاسم المسجّل في التحية',1142,249,18,C.gray,500,460);
  rtl(ctx,data.ownerName,1142,285,25,C.ink,700,460);
  rtl(ctx,'تاريخ إنشاء التقرير',624,249,18,C.gray,500,263);
  rtl(ctx,data.generatedDate,624,285,22,C.ink,700,258);
  rtl(ctx,'وقت إنشاء التقرير',317,249,18,C.gray,500,242);
  rtl(ctx,data.generatedTime,317,285,22,C.ink,700,242);
}
function heading(ctx,title,y){
  rounded(ctx,1164,y-15,6,30,3,C.mint);
  rtl(ctx,title,1146,y,29,C.navy,800,1060);
}
function centerText(ctx,value,x,y,size,color,weight,maxWidth){
  ctx.save();font(ctx,size,weight);ctx.fillStyle=color;
  ctx.direction='rtl';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(fmt(value),x,y,maxWidth);ctx.restore();
}
function kpiIcon(ctx,x,y,kind,color){
  ctx.save();ctx.translate(x,y);ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();
  if(kind==='income'||kind==='expense'){
    if(kind==='expense'){ctx.moveTo(-12,-10);ctx.lineTo(12,10);ctx.moveTo(1,10);ctx.lineTo(12,10);ctx.lineTo(12,-1);}
    else{ctx.moveTo(-12,10);ctx.lineTo(12,-10);ctx.moveTo(1,-10);ctx.lineTo(12,-10);ctx.lineTo(12,1);}
  }else if(kind==='balance'){
    ctx.rect(-13,-8,26,19);ctx.moveTo(-13,-8);ctx.lineTo(8,-15);ctx.lineTo(12,-8);ctx.moveTo(5,0);ctx.lineTo(12,0);
  }else if(kind==='count'){
    for(let i=0;i<3;i++){ctx.moveTo(-12,-10+i*10);ctx.lineTo(0,-15+i*10);ctx.lineTo(12,-10+i*10);ctx.lineTo(0,-5+i*10);ctx.closePath();}
  }else if(kind==='net'){
    ctx.moveTo(0,-13);ctx.lineTo(0,13);ctx.moveTo(-10,13);ctx.lineTo(10,13);ctx.moveTo(-14,-8);ctx.lineTo(14,-8);
    ctx.moveTo(-14,-8);ctx.lineTo(-20,5);ctx.lineTo(-8,5);ctx.closePath();ctx.moveTo(14,-8);ctx.lineTo(8,5);ctx.lineTo(20,5);ctx.closePath();
  }else{
    for(let i=0;i<3;i++){ctx.moveTo(12,-8+i*8);ctx.ellipse(0,-8+i*8,12,4,0,0,Math.PI*2);}
  }
  ctx.stroke();ctx.restore();
}
function kpi(ctx,x,y,width,label,value,tone='neutral'){
  rounded(ctx,x,y,width,156,14,'#FCFAFD',C.line);
  const center=x+width/2;
  kpiIcon(ctx,center,y+30,tone,tone==='expense'?C.coral:C.mint);
  ctx.save();font(ctx,17,500);const labels=wrap(ctx,label,width-20,2);ctx.restore();
  labels.forEach((v,i)=>centerText(ctx,v,center,y+65+i*21,17,C.ink,500,width-15));
  centerText(ctx,value,center,y+124,25,tone==='expense'?C.coral:C.navy,800,width-18);
}
const SECTION_GAP=25, HEADER_HEIGHT=40, HEADER_OFFSET=34, CONTENT_BOTTOM=1620;
const TABLES=[
  {key:'incomeSources',title:'الدخل حسب المصدر',headings:['المصدر','المبلغ'],widths:[757,346],rowHeight:37},
  {key:'extraIncomeEntries',title:'الدخل الإضافي',headings:['التاريخ','المصدر','الملاحظة','المبلغ'],widths:[168,260,453,222],rowHeight:44},
  {key:'wallets',title:'الميزانية حسب الفئات',headings:['الفئة','السقف الشهري','المصروف','المتبقي'],widths:[277,271,271,284],rowHeight:37},
  {key:'entries',title:'سجل الحركات',headings:['التاريخ','العملية','البيان والتفاصيل','المبلغ'],widths:[168,171,542,222],rowHeight:46}
];

function layoutPages(data){
  const pages=[[]];
  // The first page also contains the period, owner and balance summary.
  let y=data.scoped?565:545;
  if(!data.entries.length)y+=32;
  for(const table of TABLES){
    const rows=data[table.key]||[];
    let offset=0;
    while(offset<rows.length){
      let start=y+HEADER_OFFSET+HEADER_HEIGHT;
      let capacity=Math.floor((CONTENT_BOTTOM-start)/table.rowHeight);
      if(capacity<Math.min(2,rows.length-offset)){
        if(pages.length>=100)throw Error('التقرير كبير جداً؛ قسّم الفترة إلى أشهر أصغر.');
        pages.push([]);
        y=239;
        start=y+HEADER_OFFSET+HEADER_HEIGHT;
        capacity=Math.floor((CONTENT_BOTTOM-start)/table.rowHeight);
      }
      const group=rows.slice(offset,offset+capacity);
      pages.at(-1).push({table,y,start,rows:group,offset});
      y=start+group.length*table.rowHeight+SECTION_GAP;
      offset+=group.length;
    }
  }
  return pages;
}

function drawSection(ctx,section,data){
  const {table,y,start,rows,offset}=section;
  let title=table.title;
  if(offset)title+=' (تابع)';
  else if(table.key==='entries')title+=' ('+data.entries.length+')';
  else if(table.key==='extraIncomeEntries')title+=' · المجموع '+data.extraIncomeTotal;
  heading(ctx,title,y);
  const headY=y+HEADER_OFFSET;
  rounded(ctx,69,headY,1103,HEADER_HEIGHT,9,gradient(ctx,69,headY,1103,HEADER_HEIGHT,[[0,'#51267B'],[1,'#32174E']]));
  let right=1172;
  table.headings.forEach((label,i)=>{
    rtl(ctx,label,right-14,headY+HEADER_HEIGHT/2,18,C.white,600,table.widths[i]-26);
    right-=table.widths[i];
  });
  rows.forEach((row,i)=>{
    const rowY=start+i*table.rowHeight;
    rect(ctx,69,rowY,1103,table.rowHeight,(i+offset)%2===0?C.white:C.soft);
    line(ctx,69,rowY+table.rowHeight-1,1172,rowY+table.rowHeight-1,C.line,1.5);
    if(table.key==='entries'||table.key==='extraIncomeEntries'){
      txRow(ctx,row,rowY,table.widths,table.rowHeight);
      return;
    }
    const values=table.key==='wallets'?[row.name,row.budget,row.spent,row.balance]:[row.name,row.amount];
    right=1172;
    values.forEach((value,j)=>{
      const negative=j===3&&/[-−]/.test(fmt(value));
      rtl(ctx,value,right-14,rowY+table.rowHeight/2,19,negative?C.coral:j===3?C.mintInk:C.ink,j===0?650:550,table.widths[j]-26);
      right-=table.widths[j];
    });
  });
}

function txRow(ctx,entry,y,widths,height){
  const mid=height/2;
  const kind=fmt(entry.type);
  const detail=[entry.note,entry.category].filter(Boolean).join(' · ');
  const tone=kind==='مصروف'?C.coral:kind==='دخل'?C.mintInk:C.ink;
  let right=1172;
  rtl(ctx,entry.date,right-12,y+mid,18,C.gray,500,widths[0]-23);right-=widths[0];
  rtl(ctx,entry.source||kind,right-12,y+mid,18,tone,600,widths[1]-23);right-=widths[1];
  ctx.save();font(ctx,17);
  const lines=wrap(ctx,detail,widths[2]-29,2);
  ctx.restore();
  lines.forEach((value,i)=>rtl(ctx,value,right-12,y+(lines.length===1?mid:mid-10+i*20),17,i?C.gray:C.ink,i?400:500,widths[2]-26));
  right-=widths[2];
  rtl(ctx,entry.amount,right-12,y+mid,19,tone,650,widths[3]-25);
}
function footer(ctx,data,page,total){
  line(ctx,69,1648,605,1648,C.mint,1.7);
  line(ctx,635,1648,1172,1648,C.mint,1.7);
  ctx.save();ctx.translate(620,1648);ctx.rotate(Math.PI/4);ctx.strokeStyle=C.mint;ctx.lineWidth=1.7;ctx.strokeRect(-5,-5,10,10);ctx.restore();
  rtl(ctx,'أُعدّ باسم: '+data.ownerName+'   |   '+data.generatedDate+'   |   '+data.generatedTime,
    1172,1681,17,C.navy,600,820);
  rtl(ctx,'التحويل بين الحسابات لا يُعدّ مصروفاً. هذا تقرير شخصي، وليس وثيقة مصرفية رسمية.',
    1172,1710,16,C.gray,400,820);
  ltr(ctx,fmt(data.period),69,1679,17,C.gray);
  rounded(ctx,69,1700,205,36,18,'#FCFAFD','#DCC69D');
  centerText(ctx,'صفحة '+page+' من '+total,171.5,1718,17,C.navy,700,185);
}
function renderPage(data,sections,pageNo,totalPages){
  const firstPage=pageNo===1;
  const canvas=document.createElement('canvas');canvas.width=IMG_W;canvas.height=IMG_H;
  const ctx=canvas.getContext('2d',{alpha:false});
  if(!ctx)throw Error('المتصفح لا يدعم إنشاء صفحات التقرير.');
  ctx.setTransform(IMG_W/PAGE_W,0,0,IMG_H/PAGE_H,0,0);
  rect(ctx,0,0,PAGE_W,PAGE_H,C.paper);
  pageHeader(ctx,data,firstPage);
  if(firstPage){
    metaCard(ctx,data);
    // Compact six-part executive summary, drawn from actual report data.
    const heroX=846, heroY=350, heroW=326, heroH=156;
    rounded(ctx,heroX,heroY,heroW,heroH,19,gradient(ctx,heroX,heroY,heroW,heroH,[[0,'#65408E'],[.65,'#3E1E65'],[1,'#281344']]));
    rounded(ctx,heroX+12,heroY+12,4,heroH-24,2,'#E8C67B');
    kpiIcon(ctx,1140,heroY+33,'balance','#F3D38A');
    rtl(ctx,data.extraOnly?'إجمالي الدخل الإضافي':data.categoryOnly?'إجمالي المصروف المحدد':data.dateOnly?'صافي الفترة المحددة':'رصيد نهاية الفترة',1112,heroY+46,20,'#F3EAFB',600,238);
    rtl(ctx,data.stats.total,1140,heroY+102,43,C.white,800,278);
    rtl(ctx,data.currency||'',1140,heroY+135,17,'#EBD9B3',500,278);
    const cards=[
      ['رصيد بداية الفترة',data.stats.opening||'0','opening'],
      ['الدخل',data.stats.income,'income'],
      ['المصروف',data.stats.expenses,'expense'],
      ['صافي الدخل والمصروف',data.stats.net||'0','net'],
      ['عدد الحركات',data.stats.count||'0','count']
    ];
    cards.forEach((v,i)=>kpi(ctx,69+(4-i)*155,350,145,v[0],v[1],v[2]));
    if(data.scoped&&data.scopeLabel){
      rtl(ctx,data.scopeLabel,1172,530,19,C.navy2,600,1103);
    }
    if(!data.entries.length)rtl(ctx,'لا توجد حركات مالية ضمن الفترة المحددة.',1172,data.scoped?565:545,19,C.gray,500,1103);

  }
  sections.forEach(section=>drawSection(ctx,section,data));
  footer(ctx,data,pageNo,totalPages);
  const url=canvas.toDataURL('image/jpeg',JPEG_QUALITY);
  canvas.width=1;canvas.height=1;
  const b64=url.slice(url.indexOf(',')+1),binary=atob(b64),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}
function searchableAscii(value){return String(value??'').replace(/[^\x20-\x7e]/g,' ').replace(/[()\\]/g,' ').slice(0,180);}
function buildPDF(jpegs,searchRows=[]){
 const searchable=jpegs.map((_,i)=>(searchRows[i]||[]).map(t=>
  [t.id||'',t.date||'',t.amount||'',t.method||'',t.type||''].map(searchableAscii).join(' ')).slice(0,30));
 const fontId=3+jpegs.length*3;
  const encoder=new TextEncoder(),parts=[],offsets=[],numberOfObjects=fontId;
  let size=0;
  function put(data){const bytes=typeof data==='string'?encoder.encode(data):data;parts.push(bytes);size+=bytes.length;}
  function object(id,content){offsets[id]=size;put(id+' 0 obj\n');put(content);put('\nendobj\n');}
  put('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Kids ['+jpegs.map((_,i)=>(3+3*i)+' 0 R').join(' ')+'] /Count '+jpegs.length+' >>');
  jpegs.forEach((jpg,i)=>{
    const page=3+i*3,content=page+1,image=page+2;
    object(page,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+PDF_W+' '+PDF_H+'] /Resources << /XObject << /Im0 '+image+' 0 R >> /Font << /F1 '+fontId+' 0 R >> >> /Contents '+content+' 0 R >>');
    const layer=(searchable[i]||[]).map((s,j)=>'BT /F1 5 Tf 3 Tr 10 '+(25+j*7)+' Td ('+s+') Tj ET\n').join('');
    const stream='q\n'+PDF_W+' 0 0 '+PDF_H+' 0 0 cm\n/Im0 Do\nQ\n'+layer;
    object(content,'<< /Length '+encoder.encode(stream).length+' >>\nstream\n'+stream+'endstream');
    offsets[image]=size;put(image+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+IMG_W+' /Height '+IMG_H+
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpg.length+' >>\nstream\n');
    put(jpg);put('\nendstream\nendobj\n');
  });
  object(fontId,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const xref=size;
  put('xref\n0 '+(numberOfObjects+1)+'\n0000000000 65535 f \n');
  for(let i=1;i<=numberOfObjects;i++)put(String(offsets[i]).padStart(10,'0')+' 00000 n \n');
  put('trailer\n<< /Size '+(numberOfObjects+1)+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(parts,{type:'application/pdf'});
}
async function download(report){
  const data=prepareReport(report,new Date());
  if(document.fonts&&document.fonts.load){
    await Promise.allSettled([
      document.fonts.load('400 26px "Rubik"','دبّرها 0123'),
      document.fonts.load('600 26px "Rubik"','دبّرها 0123'),
      document.fonts.load('800 26px "Rubik"','دبّرها 0123')
    ]);
  }
  const pages=layoutPages(data);
  const jpegs=pages.map((sections,i)=>renderPage(data,sections,i+1,pages.length));
  const blob=buildPDF(jpegs,pages.map(sections=>sections.find(s=>s.table.key==='entries')?.rows||[]));
  if(blob.size<3000)throw Error('لم يكتمل توليد ملف PDF.');
  const stamp=[
    data.generatedAt.getFullYear(),
    String(data.generatedAt.getMonth()+1).padStart(2,'0'),
    String(data.generatedAt.getDate()).padStart(2,'0'),
    '-',
    String(data.generatedAt.getHours()).padStart(2,'0'),
    String(data.generatedAt.getMinutes()).padStart(2,'0')
  ].join('');
  const filename='Ween-Rahat_Statement_'+fmt(data.period).replace(/[^0-9-]/g,'')+'_'+stamp+'.pdf';
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=filename;a.style.display='none';document.body.appendChild(a);
  try{a.click();}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
  return {filename,bytes:blob.size,pages:pages.length,generatedDate:data.generatedDate,generatedTime:data.generatedTime};
}
root.ThukhrPDF={download,buildPDF,prepareReport};
})(window);
