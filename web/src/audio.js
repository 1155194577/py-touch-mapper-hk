export const audioUrls=(pages,origin=globalThis.location?.origin||'')=>Object.fromEntries(Object.entries(pages).map(([id,token])=>[id,`${origin}/n/${token}`]));
export function speakDescription(text,language='zh-HK',onStatus=()=>{}) {
  if(!text?.trim()){onStatus('Add something to say first.');return;}
  if(!window.speechSynthesis){onStatus('Speech is unavailable. Read the text below.');return;}
  speechSynthesis.cancel();
  const voice=speechSynthesis.getVoices().find(v=>language==='zh-HK'?/^(yue|zh[-_]HK)/i.test(v.lang):/^en/i.test(v.lang));
  if(!voice){onStatus(language==='zh-HK'?'Install a Cantonese voice in your device settings, or read the text below.':'Install an English voice in your device settings, or read the text below.');return;}
  const utterance=new SpeechSynthesisUtterance(text);utterance.lang=language;utterance.voice=voice;
  utterance.onerror=e=>{if(!['canceled','interrupted'].includes(e.error))onStatus('Audio could not play. Read the text below.');};
  onStatus(language==='zh-HK'?'Playing Cantonese…':'Playing English…');
  utterance.onend=()=>onStatus('Finished.');speechSynthesis.speak(utterance);
}
