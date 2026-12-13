export const audioPayload=(project,spot)=>({title:project.title,name:spot.name,cantonese:spot.description||'',english:spot.descriptionEn||'',updatedAt:Date.now()});
const escape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function audioHTML(data) {
  return `<!doctype html><html lang="zh-HK"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escape(data.name)} · Audio guide</title><style>body{margin:0;background:#f4f7f4;color:#183a30;font:18px/1.65 system-ui,sans-serif}main{max-width:40rem;margin:auto;padding:28px 22px}h1{line-height:1.2}button{font:inherit;min-height:56px;padding:14px 20px;margin:6px 6px 6px 0;border:2px solid #156b59;border-radius:10px;background:white;color:#135a4b}button.primary{background:#156b59;color:white}button:focus-visible{outline:4px solid #c17325;outline-offset:3px}p{white-space:pre-wrap;overflow-wrap:anywhere}section{margin:28px 0;border-top:1px solid #c8d8ce}small{color:#415e52}#status{min-height:3em}</style></head><body><main><small>TOUCH MAPPER · ${escape(data.title)}</small><h1>${escape(data.name)}</h1><p>輕按收聽。 / <span lang="en">Tap to listen.</span></p><button class="primary" id="cantonese">收聽廣東話</button><button id="english" lang="en">Listen in English</button><button id="stop">停止 / Stop</button><p role="status" id="status" aria-live="polite"></p><section lang="zh-HK"><h2>廣東話文字</h2><p>${escape(data.cantonese||'尚未加入廣東話內容。')}</p></section><section lang="en"><h2>English transcript</h2><p>${escape(data.english||'No English description has been added yet.')}</p></section><small lang="en">Speech uses your device’s installed voices. Internet is required to open this page; no account or app is needed.</small></main><script type="module">
const data=${JSON.stringify(data).replaceAll('<','\\u003c')};
const status=document.getElementById('status');
function speak(language){
 const text=language==='yue'?data.cantonese:data.english;
 if(!text){status.textContent=language==='yue'?'尚未加入廣東話內容。':'No English description has been added yet.';return;}
 if(!window.speechSynthesis){status.textContent='此瀏覽器不支援語音，請閱讀下方文字。 Speech is unavailable; read the transcript below.';return;}
 speechSynthesis.cancel();
 const voices=speechSynthesis.getVoices(),voice=voices.find(v=>language==='yue'?/^(yue|zh[-_]HK)/i.test(v.lang):/^en/i.test(v.lang));
 if(!voice){status.textContent=language==='yue'?'請先在裝置設定安裝廣東話語音，或閱讀下方文字。':'Install an English voice in device settings, or read the transcript below.';return;}
 const utterance=new SpeechSynthesisUtterance(text);utterance.voice=voice;utterance.lang=language==='yue'?'zh-HK':'en-GB';
 utterance.onend=()=>status.textContent=language==='yue'?'播放完畢。':'Finished.';
 utterance.onerror=e=>{if(!['interrupted','canceled'].includes(e.error))status.textContent='無法播放。 Audio could not play; read the transcript below.';};
 status.textContent=language==='yue'?'正在播放廣東話。':'Playing English.';speechSynthesis.speak(utterance);
}
document.getElementById('cantonese').onclick=()=>speak('yue');document.getElementById('english').onclick=()=>speak('en');document.getElementById('stop').onclick=()=>{window.speechSynthesis?.cancel();status.textContent='已停止。 Stopped.';};window.addEventListener('pagehide',()=>window.speechSynthesis?.cancel());
</script></body></html>`;
}
