import test from 'node:test';
import assert from 'node:assert/strict';
import {brailleLayout,syllableToBraille,translateBraille,brailleEdit} from '../src/braille.js';
import {feature,validateProject,printIssues} from '../src/model.js';
import {makeSolid,hardwareManifest,brailleLegend} from '../src/export.js';
import {mapObjects} from '../src/maps.js';
import {audioHTML,audioPayload} from '../worker/audio.js';
const blank=objects=>({schema:1,title:'Braille geometry',width:200,depth:160,base:3,objects});
const label=(text,x=60,y=100)=>{const b=brailleLayout(text);return {...feature('building',x,y),kind:'braille',name:text,brailleText:text,jyutping:'',width:b.width,depth:b.depth,height:0.7};};

test('Hong Kong Cantonese uses initial, rime and tone, including checked tones',()=>{
  assert.equal(syllableToBraille('pun4'),'⠯⠮⠄'); // published Cantonese Braille example 盤
  assert.equal(syllableToBraille('jap6'),'⠚⠢⠄');
  assert.equal(syllableToBraille('hok6'),'⠓⠻⠄');
  assert.equal(syllableToBraille('faat3'),'⠋⠞⠐');
  assert.equal(syllableToBraille('ng5'),'⠛⠠');
  assert.equal(syllableToBraille('uk1'),'⠺⠟');
  assert.throws(()=>syllableToBraille('wrong2'));
});
test('Traditional Chinese dictionary readings can be reviewed and corrected without substituting Mandarin',()=>{
  const translated=translateBraille('入口');assert.equal(translated.reading,'jap6 hau2');assert.equal(translated.cells,'⠚⠢⠄⠓⠡⠁');
  assert.equal(translateBraille('入口','jap6 hau2').cells,translated.cells);
  assert.equal(translateBraille('A12').cells,'⠠⠁⠼⠁⠃');
  assert.equal(translateBraille('入口 A12。','jap6 hau2').cells,'⠚⠢⠄⠓⠡⠁ ⠠⠁⠼⠁⠃⠿ ');
  assert.throws(()=>translateBraille('入口 A12','jap6'),/one Jyutping/);
  assert.throws(()=>translateBraille('入口','jap6 hau2 hau2'),/one Jyutping/);
  assert.throws(()=>translateBraille('🙂'),/No Braille reading/);
});
test('room-number edits preserve a reviewed pronunciation but changed Han text resets it',()=>{
  const original={...label('入口 A12。'),jyutping:'jap6 hau3'};
  const edited=brailleEdit(original,'入口 A13。');assert.equal(edited.jyutping,'jap6 hau3');validateProject(blank([{...original,...edited}]));
  assert.equal(brailleEdit(original,'出口 A13。').jyutping,'');
  assert.equal(brailleEdit(original,'入口 A12。','jap6 hau2').jyutping,'jap6 hau2');
});
test('raised dots use fixed spacing, wrap and add actual positive-volume relief to STL',async()=>{
  const o=label('入口'),p=blank([o]);assert.equal(validateProject(p),p);assert.deepEqual(printIssues(p),[]);
  const layout=brailleLayout('入口');assert.ok(layout.dots.length>6);
  const result=await makeSolid(p);assert.ok(result.volume>200*160*3);
  let top=0;for(let i=2;i<result.mesh.vertProperties.length;i+=result.mesh.numProp)top=Math.max(top,result.mesh.vertProperties[i]);
  assert.ok(Math.abs(top-3.7)<0.001);assert.ok(brailleLayout('a'.repeat(30)).depth>6.5);
  o.width=10;assert.throws(()=>validateProject(p),/dimensions/);
});
test('Braille hidden under relief or running off the base blocks printing',()=>{
  const o=label('入口'),wall={...feature('path',60,100),height:3};assert.ok(printIssues(blank([o,wall])).some(s=>s.includes('clear area')));
  o.x=0;assert.ok(printIssues(blank([o])).some(s=>s.includes('past the base')));
});
test('a separate Braille legend has readable non-overlapping rows without NFC cuts',async()=>{
  const legend=brailleLegend(blank([label('入口'),label('出口'),feature('nfc')]));
  assert.equal(legend.objects.length,2);validateProject(legend);assert.deepEqual(printIssues(legend),[]);assert.ok((await makeSolid(legend)).volume>160*40*2);
});
test('OSM footprints are clipped, paths fit, and the generated polygon fuses to the base',async()=>{
  const elements=[{tags:{building:'yes',name:'Test'},geometry:[{lat:22.4001,lon:114.2},{lat:22.4001,lon:114.2002},{lat:22.4003,lon:114.2002},{lat:22.4003,lon:114.2},{lat:22.4001,lon:114.2}]},{tags:{highway:'footway'},geometry:[{lat:22.4,lon:114.19},{lat:22.4,lon:114.21}]}];
  const {objects}=mapObjects(elements,22.4,114.2);assert.equal(objects.length,2);const p=blank(objects);validateProject(p);assert.deepEqual(printIssues(p),[]);assert.ok((await makeSolid(p)).volume>96000);
});
test('public NFC content excludes edit capabilities and HTML-escapes untrusted text',()=>{
  const o={...feature('nfc'),name:'</h1><script>alert(1)</script>',description:'入口',descriptionEn:'Entrance',url:'https://private-edit-link'},p=blank([o]);
  const payload=audioPayload(p,o),html=audioHTML(payload);assert.ok(!html.includes('private-edit-link'));assert.ok(!html.includes(o.id));assert.ok(html.includes('&lt;script&gt;'));assert.ok(!html.includes('</h1><script>alert(1)'));
  const plan=hardwareManifest(p,0.2,{[o.id]:'https://studio.test/n/abc'});assert.equal(plan.features[0].url,'https://studio.test/n/abc');assert.equal(plan.features[0].descriptionEn,'Entrance');
});
