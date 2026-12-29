import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {requestJSON} from '../lib/model-api.js';

const read=path=>readFileSync(path,'utf8');
const docs=['README.md','README.en.md'].map(read);
const commands=doc=>[...doc.matchAll(/^```(?:sh|dotenv)\n([\s\S]*?)^```/gm)].map(m=>m[1]);
assert.equal(commands(docs[0]).length,3);
assert.deepEqual(commands(docs[0]),commands(docs[1]));
for(const doc of docs){
 for(const [,path] of doc.matchAll(/\]\((?!https?:\/\/)([^)]+)\)/g))assert.ok(existsSync(path),path);
}
assert.equal(JSON.parse(read('.openai/hosting.example.json')).d1,'DB');
assert.equal(JSON.parse(read('wrangler.local.jsonc')).d1_databases[0].migrations_dir,'drizzle');
for(const m of JSON.parse(read('examples/chat.json')).messages){
 assert.deepEqual(Object.keys(m).sort(),['body','id','mine','nickname','sentAt']);
}
for(const endpoint of [undefined,'','not a URL','http://model.invalid/path','https://demo@model.invalid/path']){
 assert.deepEqual(await requestJSON('mock',{},{endpoint}),{reason:'unavailable',retryable:false});
}
const endpoint='https://model.invalid/chat';
let calls=0;
const rejected=await requestJSON('mock',{},{
 endpoint,fetcher:async(url,options)=>{
  calls++;
  assert.equal(url,endpoint);
  assert.equal(options.redirect,'manual');
  return Response.redirect('https://other.invalid/chat',307);
 }
});
assert.equal(calls,1);
assert.equal(rejected.httpStatus,307);
assert.equal(rejected.retryable,false);
console.log('Public setup, matching bilingual instructions, chat fixture and model configuration checks passed.');
