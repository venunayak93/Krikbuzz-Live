import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {nextBall,points} from '../game.js';

test('wide adds a run but no legal ball',()=>{const b=nextBall(null,()=>0.01);assert.equal(b.score.runs,1);assert.equal(b.score.overs,'0.0')});
test('prediction scoring',()=>{assert.deepEqual([points(1,8),points(0,8),points(0,15)],[10,3,0])});
test('contract: health, auth, roles, rate limit',async t=>{
  const p=spawn('node',['server.js'],{env:{...process.env,PORT:'3999',DB_FILE:':memory:',BALL_MS:'0',LLM_API_KEY:''}});
  t.after(()=>p.kill());
  await new Promise(r=>p.stdout.once('data',r));
  const call=(path,body,token)=>fetch('http://localhost:3999/api'+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:body&&JSON.stringify(body)});
  assert.deepEqual(await(await call('/health')).json(),{status:'ok'});
  const{token}=await(await call('/auth/signup',{email:'a@b.co',password:'secret1',name:'A'})).json();
  assert.equal((await call('/matches/demo/simulate',{},token)).status,403);
  const codes=[];for(let i=0;i<6;i++)codes.push((await call('/matches/demo/chat',{text:'hi'},token)).status);
  assert.deepEqual(codes,[201,201,201,201,201,429]);
});
