import assert from "node:assert/strict";
import test from "node:test";
import { createRevisionCheck, mobileRevision } from "../public/mobile-revision.js";
import { uploadAttachments } from "../public/mobile-upload.js";
import { createMobileTransport } from "../public/mobile-transport.js";

const page = id => '<!doctype html><script type="module" src="./mobile.js?v=' + id + '"></script>';
const reply = id => new Response(page(id), {headers: {"Content-Type":"text/html; charset=utf-8"}});
const v1 = "123456789abc", v2 = "abc123456789";
const png = (name, bytes=500) => ({name, isImage:true, type:"image/png", file:new Blob([Buffer.alloc(bytes,1)],{type:"image/png"})});
const read = async blob => "data:" + blob.type + ";base64," + Buffer.from(await blob.arrayBuffer()).toString("base64");

test("new small images travel once in the initial command, including a locally prepared camera shot", async () => {
  const network = [];
  const mobile = createMobileTransport({
    base:"/i/test", storage:()=>null, makeId:()=>"first-image",
    fetchImpl:async (path, opts)=>{
      network.push([path,JSON.parse(opts.body)]);
      return Response.json({threadId:"codex:a:new"});
    },
  });
  const first = png("phone.png", 4*1024*1024);
  const second = png("second.png");
  let encodes=0;
  const prepared = await uploadAttachments("",[first,second],{
    firstTurn:true,read,post:mobile.post,
    compressBlob:async file=>file===first.file?{blob:new Blob(["shot"],{type:"image/jpeg"}),name:"phone.jpg"}:null,
    compress:async (file,data)=>{encodes++;assert.equal(file,second.file);return data;},
  });
  assert.equal(encodes,1);
  assert.deepEqual(network,[]);
  assert.deepEqual(prepared.savedFiles,[]);
  await mobile.post("/api/thread/new",{images:prepared.images, text:"看看两张图"});
  assert.equal(network.length,1);
  assert.equal(network[0][0],"/i/test/api/thread/new");
  assert.deepEqual(network[0][1].images.map(i=>i.name),["phone.jpg","second.png"]);
  assert.equal(network[0][1].images[0].dataUrl,"data:image/jpeg;base64,c2hvdA==");
  assert.equal(network[0][1].images[1].dataUrl,await read(second.file));
});

test("mixed attachments, large photos and existing threads keep the verified upload path", async () => {
  const small=png("small.png"),large=png("large.png", 2*1024*1024+1);
  const note={name:"复核.txt", isImage:false,type:"text/plain",file:new Blob(["abc"],{type:"text/plain"})};
  for (const [threadId,items] of [["",[small,note]],["",[large]],["codex:a:old",[small]]]) {
    let uploads=0;
    const result=await uploadAttachments(threadId,items,{firstTurn:true,read,
      post:async (url,body)=>{
        uploads++;assert.equal(url,"/api/thread/upload");assert.equal(body.threadId,threadId);assert.equal(body.keepRefs,true);
        return {files:items.map((item,index)=>({name:item.name,path:"/workspace/"+item.name,size:item.file.size,...(item.isImage?{uploadRef:{id:"captured",index}}:{})}))};
      }});
    assert.equal(uploads,1);
    assert.equal(result.savedFiles.length,items.length);
    assert.deepEqual(result.images[0].uploadRef,{id:"captured",index:0});
    let wire;
    const mobile=createMobileTransport({base:"",storage:()=>null,makeId:()=>"first-mixed",fetchImpl:async (_,opts)=>{
      wire=JSON.parse(opts.body);return Response.json({threadId:"codex:a:example"});
    }});
    await mobile.post(threadId?"/api/turn":"/api/thread/new",{images:result.images});
    assert.deepEqual(wire.images[0],{name:items[0].name,uploadRef:{id:"captured",index:0}});
  }
});

test("only an authenticated same-instance mobile module version can trigger a page replacement",async()=>{
  assert.equal(mobileRevision(page(v2)),v2);
  assert.equal(mobileRevision(page("aaa")),"");
  assert.equal(mobileRevision(page(v1).replace("./","https://elsewhere.invalid/")),"");
  assert.equal(mobileRevision("<html>login</html>"),"");
  for(const base of ["","/i/mobile"]) {
    const seen=[],nav=[],saved=new Map();
    let safe=false;
    const opts={base,current:v1,safe:()=>safe,replace:url=>nav.push(url),now:()=>240000,
      storage:()=>({getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)}),
      fetchImpl:async(url,o)=>{seen.push(url);assert.equal(o.redirect,"error");assert.equal(o.credentials,"same-origin");assert.equal(o.cache,"no-store");return reply(v2);}};
    const update=createRevisionCheck(opts);
    assert.equal(await update.check(),false);assert.equal(seen.length,0);
    safe=true;
    await Promise.all([update.check(),update.check()]);
    assert.deepEqual(seen,[base+"/m?checkUi="+v1]);
    assert.deepEqual(nav,[base+"/m?ui="+v2]);
    await createRevisionCheck(opts).check();
    assert.equal(nav.length,1);
  }
});

test("draft, foreground change or user gesture during the probe prevents replacement",async()=>{
  for (const mode of ["draft","gesture","same","login","offline","no-storage"]) {
    let complete,safe=true;
    const nav=[];
    const ui=createRevisionCheck({base:"",current:v1,safe:()=>safe,replace:x=>nav.push(x),
      storage:()=>{if(mode==="no-storage")throw new Error("blocked");return {getItem:()=>null,setItem:()=>{}};},
      fetchImpl:()=>new Promise((r,j)=>{complete=()=>mode==="offline"?j(new Error("offline")):r(mode==="login"?Response.json({}):reply(mode==="same"?v1:v2));})});
    const pending=ui.check();
    if(mode==="draft")safe=false;
    if(mode==="gesture")ui.touched();
    complete();assert.equal(await pending,false,mode);assert.equal(nav.length,0);
    if (mode==="draft"||mode==="gesture"){safe=true;assert.equal(await ui.check(),true);assert.equal(nav.length,1);}
  }
});
