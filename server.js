import express from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {WebSocketServer} from 'ws';
import {nextBall,points,BATTERS} from './game.js';
import {commentary,allowed,ask,inningsSummary} from './ai.js';

const {PORT=3000,DB_FILE='krikbuzz.db',BALL_MS=2500,SECRET,ADMIN_EMAIL,ADMIN_PASSWORD}=process.env;
const secret=SECRET||crypto.randomBytes(32).toString('hex');
const db=new DatabaseSync(DB_FILE);
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,name TEXT,pass TEXT,role TEXT);
CREATE TABLE IF NOT EXISTS balls(seq INTEGER PRIMARY KEY,innings INT,data TEXT);
CREATE TABLE IF NOT EXISTS preds(user INT,innings INT,over INT,bucket INT,points INT,UNIQUE(user,innings,over));
CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,user INT,match_id TEXT NOT NULL DEFAULT 'demo',text TEXT,at INT);`);
try{db.exec("ALTER TABLE chat ADD COLUMN match_id TEXT NOT NULL DEFAULT 'demo'")}catch{}
const q=(sql,...a)=>db.prepare(sql).all(...a), run=(sql,...a)=>db.prepare(sql).run(...a);
const parse=r=>JSON.parse(r.data);
const since=n=>q('SELECT data FROM balls WHERE seq>? ORDER BY seq',n).map(parse);
let last=q('SELECT data FROM balls ORDER BY seq DESC LIMIT 1').map(parse)[0];

const hash=(p,salt=crypto.randomBytes(16).toString('hex'))=>salt+':'+crypto.scryptSync(p,salt,32).toString('hex');
const same=(a,b)=>a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const sign=p=>crypto.createHmac('sha256',secret).update(p).digest('base64url');
const session=u=>{const p=Buffer.from(JSON.stringify({id:u.id,exp:Date.now()+864e5})).toString('base64url');
  return{token:p+'.'+sign(p),user:{id:u.id,email:u.email,name:u.name,role:u.role}}};
if(ADMIN_EMAIL&&ADMIN_PASSWORD)run(`INSERT INTO users(email,name,pass,role) VALUES(?,?,?,'admin') ON CONFLICT(email) DO NOTHING`,ADMIN_EMAIL.toLowerCase(),'Admin',hash(ADMIN_PASSWORD));

const app=express(), server=http.createServer(app), wss=new WebSocketServer({server,path:'/ws',maxPayload:1024});
app.use(express.json({limit:'4kb'}),express.static('public'));
const fail=(res,code,error)=>res.status(code).json({error});
const auth=(req,res,next)=>{
  const[p,s]=(req.headers.authorization?.slice(7)??'').split('.');
  if(p&&s&&same(s,sign(p))){const d=JSON.parse(Buffer.from(p,'base64url'));
    req.user=d.exp>Date.now()&&q('SELECT * FROM users WHERE id=?',d.id)[0];}
  req.user?next():fail(res,401,'Log in first');
};
function send(msg){
  const m=JSON.stringify(msg);
  for(const c of wss.clients){ if(c.bufferedAmount>1e6)c.terminate(); else if(c.readyState===1)c.send(m); }
}
function bowl(){
  const b={type:'ball',seq:(last?.seq??0)+1,...nextBall(last)};
  run('INSERT INTO balls VALUES(?,?,?)',b.seq,b.innings,JSON.stringify(b));
  last=b; send(b);
  if(b.state.overDone||b.state.done)
    for(const p of q('SELECT rowid id,bucket FROM preds WHERE innings=? AND over=? AND points IS NULL',b.innings,b.over))
      run('UPDATE preds SET points=? WHERE rowid=?',points(p.bucket,b.state.overRuns),p.id);
  commentary(b).then(text=>{b.commentary=text;run('UPDATE balls SET data=? WHERE seq=?',JSON.stringify(b),b.seq);
    send({type:'commentary',seq:b.seq,text})}).catch(console.error);
  return b;
}
// Replay and live join happen in one synchronous turn, so no ball can slip between them.
wss.on('connection',(ws,req)=>{
  const u=new URL(req.url,'http://x');
  if(u.searchParams.get('matchId')!=='demo')return ws.close(1008,'Unknown match');
  ws.on('error',()=>{});
  const raw=u.searchParams.get('since')??'0',cursor=Number(raw);
  if(!Number.isSafeInteger(cursor)||cursor<0)return ws.close(1008,'Invalid sequence');
  // Replay completes in this synchronous turn before subsequent live broadcasts.
  for(const b of since(cursor))if(ws.readyState===1)ws.send(JSON.stringify(b));
});

app.get('/api/health',(_,res)=>res.json({status:'ok'}));
app.post('/api/auth/signup',(req,res)=>{
  const{email,password,name}=req.body??{};
  if(!/^\S+@\S+\.\S+$/.test(email)||typeof password!=='string'||password.length<6||!String(name??'').trim())return fail(res,400,'Enter a name, a valid email and a password of 6+ characters');
  try{run(`INSERT INTO users(email,name,pass,role) VALUES(?,?,?,'fan')`,email.toLowerCase(),String(name).slice(0,40),hash(password))}
  catch{return fail(res,409,'Email already registered')}
  res.status(201).json(session(q('SELECT * FROM users WHERE email=?',email.toLowerCase())[0]));
});
app.post('/api/auth/login',(req,res)=>{
  const{email,password}=req.body??{};
  const u=q('SELECT * FROM users WHERE email=?',String(email).toLowerCase())[0];
  if(!u||!same(hash(String(password),u.pass.split(':')[0]),u.pass))return fail(res,401,'Wrong email or password');
  res.json(session(u));
});
app.get('/api/matches',(_,res)=>res.json({matches:[{id:'demo',title:'Hyderabad Hawks v Mumbai Mariners',status:'live',lastSeq:last?.seq??0,score:last?.score??null}]}));
const m=express.Router({mergeParams:true});
app.use('/api/matches/:id',(req,res,next)=>req.params.id==='demo'?next():fail(res,404,'Match not found'),m);
m.get('/balls',(req,res)=>res.json({balls:since(Number(req.query.since)||0)}));
m.post('/predictions',auth,(req,res)=>{
  const{innings,over,bucket}=req.body??{}, i=['0-5','6-10','11+'].indexOf(bucket), s=last?.state;
  if(i<0||!Number.isInteger(innings)||!Number.isInteger(over)||over<1||over>20)return fail(res,400,'Invalid prediction');
  const inn=s?.innings??1, cur=s?last.over:0;
  const open=(!s?.done&&innings===inn&&over===cur+1&&over<=20)||(s&&innings===inn+1&&over===1);
  if(!open)return fail(res,423,'That over is locked or not open yet');
  try{run('INSERT INTO preds VALUES(?,?,?,?,NULL)',req.user.id,innings,over,i)}catch{return fail(res,409,'You already predicted this over')}
  res.status(201).json({innings,over,bucket});
});
m.get('/leaderboard',(_,res)=>res.json({leaderboard:q('SELECT u.id userId,u.name,SUM(p.points) points FROM preds p JOIN users u ON u.id=p.user WHERE p.points IS NOT NULL GROUP BY u.id ORDER BY points DESC,u.id LIMIT 50')}));
m.get('/summary',async(req,res)=>{const innings=Number(req.query.innings)||last?.innings||1;const balls=q('SELECT data FROM balls WHERE innings=? ORDER BY seq',innings).map(parse);if(!balls.length)return fail(res,404,'No innings data');res.json(await inningsSummary(balls));});
const hits=new Map();
const limit=(key,n,ms)=>{const now=Date.now(),a=(hits.get(key)??[]).filter(t=>now-t<ms);if(a.length>=n)return false;hits.set(key,[...a,now]);return true};
m.get('/chat',(req,res)=>res.json({messages:q('SELECT c.id,u.name,c.text FROM chat c JOIN users u ON u.id=c.user WHERE c.match_id=? ORDER BY c.id DESC LIMIT 30',req.params.id).reverse()}));
m.post('/chat',auth,async(req,res)=>{
  const text=String(req.body?.text??'').trim();
  if(!text||text.length>300)return fail(res,400,'Write 1 to 300 characters');
  if(!limit('c'+req.user.id,5,10000))return fail(res,429,'Slow down: 5 messages per 10 seconds');
  if(!await allowed(text))return fail(res,422,'Message blocked by moderation');
  const id=Number(run('INSERT INTO chat(user,match_id,text,at) VALUES(?,?,?,?)',req.user.id,req.params.id,text,Date.now()).lastInsertRowid);
  const msg={type:'chat',id,name:req.user.name,text}; send(msg); res.status(201).json(msg);
});
m.post('/ask',auth,async(req,res)=>{
  const question=String(req.body?.question??'').slice(0,200);
  if(!question)return fail(res,400,'Ask a question');
  if(!limit('a'+req.user.id,5,10000))return fail(res,429,'Too many questions, wait a moment');
  const balls=q('SELECT data FROM balls WHERE innings=? ORDER BY seq',last?.innings??1).map(parse);
  res.json({answer:await ask(question,balls,BATTERS)});
});
m.post('/simulate',auth,(req,res)=>req.user.role==='admin'?res.json({ball:bowl()}):fail(res,403,'Admins only'));

server.listen(PORT,()=>console.log('Krikbuzz Live on :'+PORT));
if(+BALL_MS)setInterval(bowl,+BALL_MS);
