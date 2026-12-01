/* دبّرها — polished A4 personal financial report (redesign v.1.8.6: one typeface, 8px rhythm, light tables).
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
  ink:'#17112E', ink2:'#3A3150', gray:'#6B6380', faint:'#9A93AC',
  violet:'#493461', violetDeep:'#211A30', violetMid:'#3A2A52', gold:'#E0A93B', goldSoft:'#FFF4DC',
  line:'#E6DFEF', soft:'#F6F2FB', panel:'#FAF8FD', paper:'#FFFFFF', white:'#FFFFFF',
  pos:'#1B6B4A', neg:'#B3263E', negSoft:'#FDECEF', posSoft:'#E7F5EE'
};
const FONT='"IBM Plex Sans Arabic","Rubik",Tahoma,Arial,sans-serif';
const M=72, R=PAGE_W-M, W=PAGE_W-2*M; // page margins and content width
const fmt=v=>String(v===undefined||v===null?'':v);
const isNegative=v=>/^\s*[-−]/.test(fmt(v));
function font(ctx,size=22,weight=400){
  ctx.font=weight+' '+size+'px '+FONT;
}
function text(ctx,value,x,y,{size=20,color=C.ink,weight=400,align='right',dir='rtl',max}={}){
  ctx.save();font(ctx,size,weight);ctx.fillStyle=color;
  ctx.direction=dir;ctx.textAlign=align;ctx.textBaseline='middle';
  if(max)ctx.fillText(fmt(value),x,y,max);else ctx.fillText(fmt(value),x,y);
  ctx.restore();
}
const rtl=(ctx,value,x,y,size,color,weight,max)=>text(ctx,value,x,y,{size,color,weight,max});
/* Numbers and dates are drawn left-to-right so a minus sign stays in front of the digits. */
const num=(ctx,value,x,y,size,color,weight,max,align='right')=>text(ctx,value,x,y,{size,color,weight,max,dir:'ltr',align});
function rect(ctx,x,y,w,h,fill){ctx.fillStyle=fill;ctx.fillRect(x,y,w,h);}
function rounded(ctx,x,y,w,h,r,fill,stroke,lineWidth=1.5){
  const radius=Math.min(r,w/2,h/2);
  ctx.save();ctx.beginPath();
  ctx.moveTo(x+radius,y);ctx.arcTo(x+w,y,x+w,y+h,radius);
  ctx.arcTo(x+w,y+h,x,y+h,radius);ctx.arcTo(x,y+h,x,y,radius);
  ctx.arcTo(x,y,x+w,y,radius);ctx.closePath();
  if(fill){ctx.fillStyle=fill;ctx.fill();}
  if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=lineWidth;ctx.stroke();}
  ctx.restore();
}
function line(ctx,x1,y1,x2,y2,color=C.line,width=1.5){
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
/* The app mark (same paths as the splash logo), drawn as vectors. */
function logo(ctx,x,y,size){
  rounded(ctx,x,y,size,size,size*.26,C.violetDeep);
  if(typeof Path2D==='undefined')return;
  const s=size*.62/330;
  ctx.save();ctx.translate(x+size*.19,y+size*.17);ctx.scale(s,s);
  ctx.fillStyle='#F5EFFF';
  ctx.fill(new Path2D('M63 23H220C280 23 307 60 307 110V170C307 235 260 267 180 267H48L90 218H185C230 218 250 195 250 160V95C250 80 242 75 230 75H63Z'));
  ctx.fillStyle='#FFC04D';
  ctx.fill(new Path2D('M60 119H176V164H95C75 164 58 175 45 196L20 160Z'));
  ctx.fill(new Path2D('M131 296L153 318L131 340L109 318Z'));
  ctx.restore();
}
function reportTitle(data){
  return data.extraOnly?'تقرير الدخل الإضافي':data.categoryOnly?'تقرير المصروفات حسب الفئات':'ملخص الشهر المالي';
}
function pageHeader(ctx,data,isFirst){
  rect(ctx,0,0,PAGE_W,10,C.violet);
  rect(ctx,0,0,220,10,C.gold);
  logo(ctx,R-64,44,64);
  rtl(ctx,data.brand||'دبّرها',R-82,64,30,C.ink,700,300);
  rtl(ctx,'كل دينار إله حساب.',R-82,96,16,C.gray,400,300);
  // Period chip on the opposite side.
  const chip=fmt(data.from)+'  —  '+fmt(data.to||data.from);
  ctx.save();font(ctx,17,500);const cw=ctx.measureText(chip).width+44;ctx.restore();
  rounded(ctx,M,52,cw,40,20,C.soft);
  num(ctx,chip,M+cw/2,72,17,C.ink2,500,undefined,'center');
  if(isFirst){
    rtl(ctx,reportTitle(data),R,178,42,C.ink,700,W);
    const sub='تقرير شخصي للفترة المحددة'+(data.currency?'  ·  العملة: '+data.currency:'');
    rtl(ctx,sub,R,226,18,C.gray,400,W);
  }else{
    rtl(ctx,reportTitle(data)+' · تابع',R,162,26,C.ink,700,W);
    rtl(ctx,'صاحب التقرير: '+data.ownerName,R,196,16,C.gray,400,W);
  }
  line(ctx,M,isFirst?262:222,R,isFirst?262:222,C.line,1.5);
}
function metaCard(ctx,data){
  const y=290,h=92,col=W/3;
  rounded(ctx,M,y,W,h,16,C.panel,C.line);
  [['الاسم المسجّل في التحية',data.ownerName],['تاريخ إنشاء التقرير',data.generatedDate],['وقت إنشاء التقرير',data.generatedTime]]
    .forEach(([label,value],i)=>{
      const x=R-i*col-28;
      if(i)line(ctx,R-i*col,y+20,R-i*col,y+h-20,C.line,1.5);
      rtl(ctx,label,x,y+32,15,C.gray,500,col-50);
      rtl(ctx,value,x,y+62,21,C.ink,600,col-50);
    });
}
function summary(ctx,data){
  const x=M,y=410,w=W,h=244;
  rounded(ctx,x,y,w,h,24,gradient(ctx,x,y,w,h,[[0,C.violetDeep],[.55,C.violetMid],[1,C.violet]]));
  // Soft gold glow in the corner.
  if(ctx.clip){
    ctx.save();ctx.beginPath();ctx.moveTo(x+24,y);ctx.arcTo(x+w,y,x+w,y+h,24);ctx.arcTo(x+w,y+h,x,y+h,24);ctx.arcTo(x,y+h,x,y,24);ctx.arcTo(x,y,x+w,y,24);ctx.closePath();ctx.clip();
    ctx.globalAlpha=.12;rounded(ctx,R-170,y-110,260,260,130,C.gold);ctx.restore();
  }
  rounded(ctx,x,y,w,h,24,null,'#59476F',1.5);
  const right=R-36;
  rtl(ctx,data.extraOnly?'إجمالي الدخل الإضافي':data.categoryOnly?'إجمالي المصروف المحدد':'رصيد نهاية الفترة',right,y+52,18,'#D9CCEA',500,440);
  num(ctx,data.stats.total,right,y+118,58,C.white,700,460);
  rtl(ctx,data.currency||'',right,y+166,17,'#C9BCDD',500,440);
  rounded(ctx,right-190,y+190,190,32,16,'rgba(245,239,255,.12)');
  rtl(ctx,'عدد الحركات: '+(data.stats.count||'0'),right-16,y+206,15,'#F5EFFF',500,170);
  // Opening balance above the two period-flow tiles.
  const tiles=[
    ['رصيد بداية الفترة',data.stats.opening||'0','#F5EFFF'],
    ['الدخل',data.stats.income,'#8FE3BC',data.stats.incomeNote],
    ['المصروف',data.stats.expenses,'#FFB0A9',data.stats.expensesNote]
  ];
  const gx=x+28,gy=y+28,tw=(w*.5-28-14)/2,th=(h-56-14)/2;
  tiles.forEach(([label,value,color,note],i)=>{
    const width=i===0?tw*2+14:tw;
    const tx=gx+(i===1?tw+14:0),ty=gy+(i===0?0:th+14);
    rounded(ctx,tx,ty,width,th,16,'rgba(16,14,24,.32)','rgba(245,239,255,.10)');
    rtl(ctx,label,tx+width-20,ty+30,15,'#C9BCDD',500,width-40);
    // Debt money shown apart from the living total (a repayment or a received loan).
    if(note)rtl(ctx,note,tx+width*.52,ty+30,12,'#E4D9F2',500,width*.52-20);
    num(ctx,value,tx+width-20,ty+th-30,26,fmt(value)==='—'?'#8E82A3':color,700,width-40);
  });
}
const FIRST_Y=704, NEXT_Y=270, SECTION_GAP=44, HEADER_HEIGHT=42, HEADER_OFFSET=34, CONTENT_BOTTOM=1610;
const TABLES=[
  {key:'incomeSources',title:'الدخل حسب المصدر',headings:['المصدر','المبلغ'],widths:[736,360],numeric:[false,true],rowHeight:44},
  {key:'extraIncomeEntries',title:'الدخل الإضافي',headings:['التاريخ','المصدر','الملاحظة','المبلغ'],widths:[170,250,436,240],numeric:[true,false,false,true],rowHeight:46},
  {key:'wallets',title:'الميزانية حسب الفئات',headings:['الفئة','السقف الشهري','المصروف','المتبقي'],widths:[352,248,248,248],numeric:[false,true,true,true],rowHeight:42},
  {key:'entries',title:'سجل الحركات',headings:['التاريخ','العملية','البيان والتفاصيل','المبلغ'],widths:[170,150,536,240],numeric:[true,false,false,true],rowHeight:44}
];

function layoutPages(data){
  const pages=[[]];
  // The first page also contains the period, owner and balance summary.
  let y=FIRST_Y+(data.scoped&&data.scopeLabel?64:0);
  if(!data.entries.length)y+=48;
  for(const table of TABLES){
    const rows=data[table.key]||[];
    let offset=0;
    while(offset<rows.length){
      let start=y+HEADER_OFFSET+HEADER_HEIGHT;
      let capacity=Math.floor((CONTENT_BOTTOM-start)/table.rowHeight);
      if(capacity<Math.min(2,rows.length-offset)){
        if(pages.length>=100)throw Error('التقرير كبير جداً؛ قسّم الفترة إلى أشهر أصغر.');
        pages.push([]);
        y=NEXT_Y;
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

function heading(ctx,title,y,badge){
  rounded(ctx,R-6,y-14,6,28,3,C.gold);
  rtl(ctx,title,R-20,y,25,C.ink,700,W-220);
  if(badge){
    ctx.save();font(ctx,15,600);const w=ctx.measureText(badge).width+28;font(ctx,25,700);const tw=Math.min(ctx.measureText(title).width,W-220);ctx.restore();
    const bx=R-20-tw-14-w;
    rounded(ctx,bx,y-15,w,30,15,C.soft);
    text(ctx,badge,bx+w/2,y,{size:15,color:C.violet,weight:600,align:'center'});
  }
}
function drawSection(ctx,section,data){
  const {table,y,start,rows,offset}=section;
  let title=table.title,badge='';
  if(offset)title+=' (تابع)';
  else if(table.key==='entries')badge=String(data.entries.length);
  else if(table.key==='extraIncomeEntries')title+=' · المجموع '+data.extraIncomeTotal;
  else badge=String((data[table.key]||[]).length);
  heading(ctx,title,y,badge);
  const headY=y+HEADER_OFFSET;
  rounded(ctx,M,headY,W,HEADER_HEIGHT,12,C.soft);
  let right=R;
  table.headings.forEach((label,i)=>{
    const w=table.widths[i];
    if(table.numeric[i]&&i===table.headings.length-1)text(ctx,label,right-w+18,headY+HEADER_HEIGHT/2,{size:15,color:C.gray,weight:600,align:'left',max:w-36});
    else rtl(ctx,label,right-18,headY+HEADER_HEIGHT/2,15,C.gray,600,w-36);
    right-=w;
  });
  rows.forEach((row,i)=>{
    const rowY=start+i*table.rowHeight;
    if(i<rows.length-1)line(ctx,M+12,rowY+table.rowHeight,R-12,rowY+table.rowHeight,C.line,1.2);
    if(table.key==='entries'||table.key==='extraIncomeEntries'){
      txRow(ctx,row,rowY,table.widths,table.rowHeight);
      return;
    }
    const values=table.key==='wallets'?[row.name,row.budget,row.spent,row.balance]:[row.name,row.amount];
    right=R;
    values.forEach((value,j)=>{
      const w=table.widths[j],mid=rowY+table.rowHeight/2,last=j===values.length-1;
      if(j===0)rtl(ctx,value,right-18,mid,18,C.ink,600,w-36);
      else{
        const negative=isNegative(value),empty=fmt(value)==='—';
        const color=negative?C.neg:empty?C.faint:table.key==='wallets'&&last?C.pos:C.ink2;
        if(last)num(ctx,value,right-w+18,mid,18,color,600,w-36,'left');
        else num(ctx,value,right-18,mid,18,color,500,w-36);
      }
      right-=w;
    });
  });
  line(ctx,M,start+rows.length*table.rowHeight,R,start+rows.length*table.rowHeight,C.line,1.5);
}

function txRow(ctx,entry,y,widths,height){
  const mid=height/2;
  const kind=fmt(entry.type);
  const detail=[entry.note,entry.category].filter(Boolean).join(' · ');
  const tone=kind==='مصروف'?C.neg:kind==='دخل'?C.pos:C.violet;
  const soft=kind==='مصروف'?C.negSoft:kind==='دخل'?C.posSoft:C.soft;
  let right=R;
  num(ctx,entry.date,right-18,y+mid,16,C.gray,500,widths[0]-30);right-=widths[0];
  const label=entry.source||kind;
  ctx.save();font(ctx,15,600);const lw=Math.min(ctx.measureText(label).width+24,widths[1]-24);ctx.restore();
  rounded(ctx,right-14-lw,y+mid-14,lw,28,14,soft);
  text(ctx,label,right-14-lw/2,y+mid,{size:15,color:tone,weight:600,align:'center',max:lw-16});
  right-=widths[1];
  ctx.save();font(ctx,17);
  const lines=wrap(ctx,detail,widths[2]-36,2);
  ctx.restore();
  lines.forEach((value,i)=>rtl(ctx,value,right-18,y+(lines.length===1?mid:mid-10+i*20),i?15:17,i?C.gray:C.ink,i?400:500,widths[2]-36));
  right-=widths[2];
  num(ctx,entry.amount,right-widths[3]+18,y+mid,18,tone,600,widths[3]-36,'left');
}
function footer(ctx,data,page,total){
  line(ctx,M,1652,R,1652,C.line,1.5);
  rtl(ctx,'أُعدّ باسم: '+data.ownerName+'   ·   '+data.generatedDate+'   ·   '+data.generatedTime,
    R,1684,15,C.ink2,500,860);
  rtl(ctx,'التحويل بين الحسابات لا يُعدّ مصروفاً. هذا تقرير شخصي، وليس وثيقة مصرفية رسمية.',
    R,1712,14,C.gray,400,860);
  rounded(ctx,M,1670,150,40,20,C.soft);
  text(ctx,'صفحة '+page+' من '+total,M+75,1690,{size:15,color:C.violet,weight:600,align:'center',max:130});
  num(ctx,fmt(data.period),M+170,1690,14,C.faint,500,undefined,'left');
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
    summary(ctx,data);
    let y=FIRST_Y;
    if(data.scoped&&data.scopeLabel){
      rounded(ctx,M,y-20,W,40,12,C.goldSoft);
      rtl(ctx,data.scopeLabel,R-18,y,16,'#6B4A00',600,W-36);
      y+=64;
    }
    if(!data.entries.length){
      rounded(ctx,M,y-20,W,44,12,C.panel,C.line);
      rtl(ctx,'لا توجد حركات مالية ضمن الفترة المحددة.',R-18,y+2,17,C.gray,500,W-36);
    }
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
      document.fonts.load('400 26px "IBM Plex Sans Arabic"','دبّرها 0123'),
      document.fonts.load('500 26px "IBM Plex Sans Arabic"','دبّرها 0123'),
      document.fonts.load('600 26px "IBM Plex Sans Arabic"','دبّرها 0123'),
      document.fonts.load('700 26px "IBM Plex Sans Arabic"','دبّرها 0123')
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
