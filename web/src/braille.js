import ToJyutping from 'to-jyutping';

// Hong Kong Cantonese Braille (1990 revision), not Mandarin Braille.
// Tables: https://en.wikipedia.org/wiki/Cantonese_Braille
// Chinese pronunciation dictionary: CanCLID/to-jyutping (MIT).
const INITIALS = {b:'⠏',p:'⠯',m:'⠍',f:'⠋',d:'⠞',t:'⠾',n:'⠝',l:'⠇',g:'⠅',k:'⠗',ng:'⠛',h:'⠓',gw:'⠟',kw:'⠻',w:'⠺',z:'⠉',c:'⠭',s:'⠎',j:'⠚'};
const FINALS = {aa:'⠃',aai:'⠬',aau:'⠌',aam:'⠜',aan:'⠘',aang:'⠉',aap:'⠏',aat:'⠞',aak:'⠅',ai:'⠩',au:'⠡',am:'⠸',an:'⠫',ang:'⠛',ap:'⠢',at:'⠔',ak:'⠨',e:'⠑',ei:'⠓',eng:'⠶',ek:'⠺',i:'⠊',iu:'⠽',im:'⠖',in:'⠲',ing:'⠴',ip:'⠯',it:'⠾',ik:'⠗',o:'⠕',oi:'⠣',ou:'⠧',on:'⠝',ong:'⠰',ot:'⠋',ok:'⠻',u:'⠥',ui:'⠳',un:'⠮',ung:'⠦',ut:'⠵',uk:'⠟',oe:'⠱',eoi:'⠚',eon:'⠎',oeng:'⠒',eot:'⠭',oek:'⠪',yu:'⠹',yun:'⠆',yut:'⠷'};
const TONES = {1:'',2:'⠁',3:'⠈',4:'⠄',5:'⠠',6:'⠂'};
const LETTERS = Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].map((c,i)=>[c,[...'⠁⠃⠉⠙⠑⠋⠛⠓⠊⠚⠅⠇⠍⠝⠕⠏⠟⠗⠎⠞⠥⠧⠺⠭⠽⠵'][i]]));
const PUNCT = {'。':'⠿ ','，':'⠤','、':'⠘','？':'⠦ ','！':'⠮ ','：':'⠒ ','；':'⠢ ','-':'⠤⠄','—':'⠤⠤⠄','…':'⠐⠐⠐',',':'⠂','.':'⠲','?':'⠦','!':'⠖',':':'⠒',';':'⠆',"'":'⠄','(':' ⠶',')':'⠶ '};
export function syllableToBraille(jyutping) {
  const match=jyutping.toLowerCase().match(/^([a-z]+)([1-6])$/);
  if(!match)throw Error(`Unknown Cantonese syllable: ${jyutping}`);
  let [,body,tone]=match;
  if(body==='m'||body==='ng')return INITIALS[body]+TONES[tone];
  const initial=Object.keys(INITIALS).sort((a,b)=>b.length-a.length).find(i=>body.startsWith(i))||'';
  const final=body.slice(initial.length);
  if(!FINALS[final])throw Error(`Unsupported Cantonese rime: ${jyutping}. Use a shorter label or edit its Jyutping.`);
  // Checked syllables use the separate mid/low entering-tone signs (8/9).
  const toneCell=/[ptk]$/.test(final)?({1:'',3:'⠐',6:'⠄'}[tone]??TONES[tone]):TONES[tone];
  const onset=initial||(/^[iu]/.test(final)?(final[0]==='i'?'j':'w'):'');
  return (INITIALS[onset]||'')+FINALS[final]+toneCell;
}
export function translateBraille(text, override='') {
  if(!text.trim())throw Error('Enter a Braille label.');
  if(text.length>120)throw Error('Keep Braille labels within 120 characters.');
  const syllables=override.trim()?override.trim().split(/\s+/):null;
  let syllableIndex=0;
  let cells='',reading=[],number=false;
  for(const [character,jyutping] of ToJyutping.getJyutpingList(text)) {
    if(jyutping){
      const corrected=syllables?syllables[syllableIndex++]:jyutping;
      if(!corrected)throw Error('Enter one Jyutping syllable for each Chinese character.');
      cells+=syllableToBraille(corrected);reading.push(corrected);number=false;continue;
    }
    for(const c of character) {
      if(/[0-9]/.test(c)){if(!number)cells+='⠼';cells+=LETTERS['jabcdefghi'[Number(c)]];number=true;continue;}
      if(number&&/[a-j]/i.test(c))cells+='⠰';
      number=false;
      if(/[a-z]/i.test(c)){cells+=(c===c.toUpperCase()?'⠠':'')+LETTERS[c.toLowerCase()];continue;}
      if(/\s/.test(c)){cells+=' ';continue;}
      if(PUNCT[c]){cells+=PUNCT[c];continue;}
      if(/\p{Script=Han}/u.test(c)&&syllables?.[syllableIndex]){const corrected=syllables[syllableIndex++];cells+=syllableToBraille(corrected);reading.push(corrected);continue;}
      throw Error(`No Braille reading for “${c}”. Enter its Cantonese Jyutping or remove it.`);
    }
  }
  if(syllables&&syllableIndex!==syllables.length)throw Error('Enter one Jyutping syllable for each Chinese character; letters and numbers stay unchanged.');
  return {cells,reading:reading.join(' ')};
}
export function brailleLayout(text, override='', columns=24) {
  const translated=translateBraille(text,override),lines=[];
  for(const line of translated.cells.split('\n'))for(let i=0;i<Math.max(1,line.length);i+=columns)lines.push(line.slice(i,i+columns));
  const width=Math.max(...lines.map(l=>l.length))*6,depth=(lines.length-1)*10+6.5,dots=[];
  lines.forEach((line,row)=>[...line].forEach((cell,column)=>{
    const bits=cell.charCodeAt(0)-0x2800;
    if(bits<0||bits>63)return;
    for(let dot=0;dot<6;dot++)if(bits&(1<<dot))dots.push([column*6+(dot<3?0:2.5)+0.75-width/2,depth/2-0.75-(dot%3)*2.5-row*10]);
  }));
  return {...translated,width,depth,dots};
}
export function brailleEdit(label,text,override) {
  const han=value=>[...(value||'')].filter(c=>/\p{Script=Han}/u.test(c)).join('');
  const reading=override??(han(text)===han(label.brailleText)?label.jyutping||'':'');
  const layout=brailleLayout(text,reading);
  return {name:text,brailleText:text,jyutping:reading,width:layout.width,depth:layout.depth};
}
