'use strict';
// Kruti Dev 010 / 306 -> Unicode. Unknown characters are collected in `unknown`, never silently dropped.
// always half: needs a following "k" to become a full consonant
const HALF_ONLY = { D:'क',X:'ग',P:'च',T:'ज',R:'त',U:'न',I:'प','¶':'फ',C:'ब',E:'म','¸':'य',Y:'ल',O:'व',L:'स','[':'ख','?':'घ',F:'थ','/':'ध','è':'ध',H:'भ',"'":'श','’':'श','‘':'श','Ü':'श','"':'ष','“':'ष','”':'ष','.':'ण','{':'क्ष','Ù':'त्त','«':'त्र','÷':'झ' };
const FULL = { d:'क',x:'ग',p:'च',N:'छ',t:'ज','>':'झ',V:'ट',B:'ठ',M:'ड','<':'ढ',r:'त',n:'द',u:'न',i:'प',Q:'फ',c:'ब',e:'म',';':'य',j:'र',y:'ल',G:'ळ',o:'व',l:'स',g:'ह',K:'ज्ञ',J:'श्र','=':'त्र','|':'द्य','}':'द्व',')':'द्ध','ç':'प्र','Ý':'फ्र','Ø':'क्र','æ':'द्र','ä':'क्त','ê':'ट्ट','ë':'ट्ठ','í':'द्द','ì':'ड्ड','ï':'ड्ढ','é':'न्न','ô':'क्क','º':'ह्','á':'ह्य','â':'हृ','ã':'ह्म' };
const SIGN = { k:'ा',h:'ी',q:'ु',w:'ू','`':'ृ',s:'े',S:'ै',W:'ॉ',a:'ं','¡':'ँ','~':'्','+':'़',z:'्र','ª':'्र','î':'्य','È':'ीं' };
const OTHER = { 'Ñ':'कृ','—':'कृ','–':'दृ','#':'रु',':':'रू',v:'अ',b:'इ',m:'उ','Å':'ऊ',',':'ए','_':'ऋ','A':'।',']':',','&':'-','-':'.','@':'/','%':'\uE001','¼':'(','½':')','¾':'=','$':'+','\\':'?','(':';','^':'‘','*':'’','Þ':'“','ß':'”','‚':'ॉ','ƒ':'१','„':'२','…':'३','†':'४','‡':'५','ˆ':'६','‰':'७','Š':'८','‹':'९','Œ':'०','å':'०' };
const C = '[\u0915-\u0939]\u093c?', CL = `(?:${C}्)*${C}`;
const VISARGA = 'क्रमश|अत|पुन|प्राय|प्रात|संभवत|सम्भवत|सामान्यत|विशेषत|पूर्णत|मुख्यत|स्वत|मूलत|अंतत|छ';

function toUnicode(src, unknown = new Set()) {
  let out = ''; src = src.replace(/ZZ+/g, 'Z');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (/\s|[0-9\u0001\u00a0]/.test(ch)) { out += ch; continue; }
    if (ch === 'f') { out += '\uE000'; continue; }        // chhoti-i, typed before the consonant
    if (ch === 'Z') { out += '\uE002'; continue; }        // reph, typed after the syllable
    if (ch === 'Ê') { out += 'ी\uE002'; continue; }
    if (HALF_ONLY[ch]) { if (src[i + 1] === 'k') { out += HALF_ONLY[ch]; i++; } else out += HALF_ONLY[ch] + '्'; continue; }
    const v = FULL[ch] ?? SIGN[ch] ?? OTHER[ch];
    if (v === undefined) { unknown.add(ch); out += ch; } else out += v;
  }
  return arrange(out, unknown);
}

// \uE000 = ि typed before its consonant, \uE002 = reph after its syllable, \uE001 = colon or visarga
function arrange(out, unknown = new Set()) {
  out = out.replace(/इ\uE002/g, 'ई').replace(/्््*/g, '्')
    .replace(/ाे/g, 'ो').replace(/ाै/g, 'ौ').replace(/ाॉ/g, 'ॉ').replace(/([ेैोौ])\1+/g, '$1')
    .replace(new RegExp(`\uE000(${CL}(?:्र)?)`, 'g'), '$1ि')
    .replace(new RegExp(`(${CL}(?:्र)?)([ा-ौंँृ]*)\uE002`, 'g'), 'र्$1$2')
    .replace(/अो/g, 'ओ').replace(/अौ/g, 'औ').replace(/अॉ/g, 'ऑ').replace(/अा/g, 'आ').replace(/एे/g, 'ऐ')
    .replace(/([ंँ])\1+/g, '$1').replace(/([ंँ])([ा-ौ])/g, '$2$1');
  out = out.replace(/ाे/g, 'ो').replace(/ाै/g, 'ौ').replace(/([ा-ौंँ]+)(्र)/g, '$2$1');
  if (/[\uE000\uE002]/.test(out)) unknown.add('unplaced matra/reph');
  out = out.replace(new RegExp(`(^|[^ऀ-ॿ])(${VISARGA})\uE001`, 'g'), '$1$2ः').replace(/दु\uE001ख/g, 'दुःख').replace(/\uE001/g, ':').replace(/[\uE000\uE002]/g, '');
  return out.normalize('NFC');
}
module.exports = { toUnicode, arrange };
