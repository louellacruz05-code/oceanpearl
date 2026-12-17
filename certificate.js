import PDFDocument from 'pdfkit';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const sans = fileURLToPath(new URL('./assets/CertificateSans.ttf', import.meta.url));
const serif = fileURLToPath(new URL('./assets/CertificateSerif.ttf', import.meta.url));
const script = fileURLToPath(new URL('./assets/CertificateScript.ttf', import.meta.url));
const scriptCoverage = new Set(JSON.parse(readFileSync(new URL('./assets/script-coverage.json', import.meta.url),'utf8')));

function fitText(doc, text, font, size, width, height, lineGap = 0) {
  const options = { width, align: 'center', lineGap };
  doc.font(font).fontSize(size);
  let textHeight = doc.heightOfString(text, options);
  while (textHeight > height && size > 8) {
    doc.fontSize(--size);
    textHeight = doc.heightOfString(text, options);
  }
  return { options, textHeight };
}

export function certificatePdf(record) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: {
      Title: 'OceanPearl Certificate of Completion', Author: 'OceanPearl', Subject: record.course_title
    }});
    const chunks=[];
    doc.on('data',c=>chunks.push(c));doc.on('end',()=>resolve(Buffer.concat(chunks)));doc.on('error',reject);
    const w=doc.page.width,h=doc.page.height,cx=w/2;
    const navy='#173F75',ink='#092139',blue='#5488BE';
    const center=(text,y,font,size,color=ink,opts={})=>doc.font(font).fontSize(size).fillColor(color).text(text,64,y,{width:w-128,align:'center',lineGap:2,...opts});
    const polygon=(points,fill)=>{doc.moveTo(...points[0]);for(const p of points.slice(1))doc.lineTo(...p);doc.closePath().fill(fill);};
    doc.rect(0,0,w,h).fill('#FFFFFF');
    doc.rect(22,20,w-44,h-40).lineWidth(1.4).stroke('#264F70');
    // Layered corner ribbons remain vector shapes for crisp printing.
    polygon([[0,0],[145,0],[68,76],[0,76]],blue);
    polygon([[0,0],[116,0],[0,116]],navy);
    polygon([[w-123,0],[w,0],[w,151],[w-92,60],[w-92,31]],blue);
    polygon([[w-123,0],[w,0],[w,123]],navy);
    polygon([[0,h-140],[76,h-64],[76,h],[0,h]],blue);
    polygon([[0,h-112],[112,h],[0,h]],navy);
    polygon([[w-143,h],[w-69,h-76],[w,h-76],[w,h]],blue);
    polygon([[w-112,h],[w,h-112],[w,h]],navy);
    center('CERTIFICATE',54,serif,61);
    center('OF COMPLETION',136,serif,20,ink,{characterSpacing:2});
    doc.moveTo(216,149).lineTo(294,149).lineWidth(1.8).stroke(ink);
    doc.moveTo(w-294,149).lineTo(w-216,149).stroke(ink);
    center('We proudly present to:',185,sans,14);
    const name = record.full_name.replace(/\s+/gu, ' ').trim();
    const supportedByScript = Array.from(name).every(c => scriptCoverage.has(c.codePointAt(0)));
    const nameWidth = w - 210;
    const scriptFits = supportedByScript && doc.font(script).fontSize(35).widthOfString(name) <= nameWidth;
    const nameBox = fitText(doc, name, scriptFits ? script : sans, scriptFits ? 58 : 36, nameWidth, 68);
    doc.fillColor(blue).text(name, 105, 224 + (72 - nameBox.textHeight) / 2, nameBox.options);
    doc.moveTo(158,300).lineTo(w-155,300).lineWidth(1.8).stroke(blue);
    center('for successfully completing the OceanPearl training course',324,sans,12.5);
    const title = record.course_title.replace(/\s+/gu, ' ').trim();
    const titleBox = fitText(doc, title, sans, 17, w - 180, 46, 2);
    doc.fillColor(ink).text(title, 90, 348, titleBox.options);
    // Decorative OceanPearl completion seal, with no accreditation claim.
    const cy=473,r=65;
    const points=Array.from({length:48},(_,i)=>{const a=-Math.PI/2+i*Math.PI/24,rr=i%2?58:r;return[cx+Math.cos(a)*rr,cy+Math.sin(a)*rr];});
    polygon(points,navy);
    doc.circle(cx,cy,51).lineWidth(.6).stroke('#92B5DB');
    const letters=Array.from('OCEANPEARL');
    letters.forEach((letter,i)=>{const a=-65+i*130/(letters.length-1),rad=a*Math.PI/180;doc.save().translate(cx+Math.sin(rad)*43,cy-Math.cos(rad)*43).rotate(a).font(sans).fontSize(9).fillColor('#FFFFFF').text(letter,-5,-5,{width:10,align:'center',lineBreak:false});doc.restore();});
    doc.circle(cx,cy+1,16).fill('#86B3DB');doc.circle(cx-4,cy-4,8).fill('#D9EBEF');
    doc.font(sans).fontSize(8).fillColor('#FFFFFF').text(record.sample?'SAMPLE':'TRAINING',cx-43,cy+31,{width:86,align:'center',characterSpacing:1.5});
    for(const [left,right,role] of [[143,309,'TRAINING DIRECTOR'],[w-309,w-143,'COURSE INSTRUCTOR']]){
      doc.moveTo(left,489).lineTo(right,489).lineWidth(1.6).stroke('#264F70');
      doc.font(serif).fontSize(11).fillColor(ink).text(role,left-9,502,{width:right-left+18,align:'center'});
      doc.font(sans).fontSize(8).text('Authorized signature',left-9,519,{width:right-left+18,align:'center'});
    }
    const date=new Date(record.completed_at).toLocaleDateString('en-GB',{timeZone:'Asia/Manila',day:'numeric',month:'long',year:'numeric'});
    center('Completed '+date+'  |  Certificate ID '+record.id,548,sans,7,'#395C7A');
    center(record.sample?'SAMPLE / DEMONSTRATION ONLY - Not a driving licence or qualification.':'Issued by OceanPearl Training.',562,sans,7,'#395C7A');
    doc.end();
  });
}
