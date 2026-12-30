import { mkdir, realpath, readdir, lstat, readFile, writeFile } from "node:fs/promises";
import { join, resolve, relative, dirname, isAbsolute, sep, parse, extname } from "node:path";
import { homedir, tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { teamError } from "../public/mobile-team-policy.js";

const skipDir=/^(node_modules|dist|build|target|out|coverage|__pycache__|vendor|venv|tmp|cache|appdata|logs|certificates|private|secrets|credentials|keys)$/i;
const secret=/(?:^|[._-])(?:private|secret|secrets|token|password|credentials|cookies|credentials?|keystore|api[_-]?key|auth|id_rsa|id_ed25519|mobile-local-notices)(?:[._-]|$)|\.(?:pfx|pem|p12|crt|jks|key|env|sqlite3?|db|log|exe|apk|hap|bin)$/i;
const maxFiles=3000,maxBytes=96*1024*1024,maxSingle=20*1024*1024;
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const inside=(base,dir)=>{const d=relative(base,dir);return d!==".."&&!d.startsWith(".."+sep)&&!isAbsolute(d);};
async function checked(dir) {
  const actual=await realpath(dir);
  if(relative(actual,resolve(dir))!=="")throw teamError("路径含重定向，请选择普通目录");
  return actual;
}
async function readTree(root,visitor,source=false){
  let total=0,count=0,skipped=0;
  const walk=async(folder,depth)=>{
    if(depth>20)throw teamError("项目目录层级过深");
    for(const item of await readdir(folder,{withFileTypes:true})){
      const path=join(folder,item.name);
      if(item.name.startsWith(".") || (item.isDirectory() && skipDir.test(item.name)) ||
          (!item.isDirectory() && secret.test(item.name)) || /[\\:\r\n]/.test(item.name)) {skipped++;continue;}
      if(item.isSymbolicLink()){
        if(!source)throw teamError("成员工作区出现链接，请手动检查");
        skipped++;continue;
      }
      if(item.isDirectory()){await walk(await checked(path),depth+1);continue;}
      const stat=await lstat(path);
      if(!stat.isFile() || stat.nlink>1 || stat.isSymbolicLink()){
        if(!source)throw teamError("检测到非常规文件");
        skipped++;continue;
      }
      if(stat.size>maxSingle||(total+=stat.size)>maxBytes||++count>maxFiles)throw teamError("项目超出隔离副本上限，请改选较小的工作区");
      await checked(path);
      await visitor(relative(root,path),await readFile(path));
    }
  };
  await walk(await checked(root),0);
  return {count,total,skipped};
}
async function put(root,path,data){
  const full=resolve(root,path);
  if(!inside(root,full))throw teamError("目标超出本次副本");
  await mkdir(dirname(full),{recursive:true,mode:0o700});
  await checked(dirname(full));
  await writeFile(full,data,{flag:"wx",mode:0o600});
}
// Parse syntax via stdin only. No package scripts, project imports or model
// supplied commands are executed by the verifier.
function checkJs(bytes,ext){
  return new Promise(done=>{
    const child=spawn(process.execPath,["--check","--input-type="+(ext===".cjs"?"commonjs":"module")],
      {windowsHide:true,env:{},stdio:["pipe","ignore","ignore"]});
    const timer=setTimeout(()=>{child.kill();done(false);},6000);
    child.once("error",()=>{clearTimeout(timer);done(false);});
    child.once("close",code=>{clearTimeout(timer);done(code===0);});
    child.stdin.on("error",()=>{});
    child.stdin.end(bytes);
  });
}
async function verify(path,b,index){
  const ext=extname(path).toLowerCase();
  if(!b.length)return "空文件";
  if(ext===".json"){
    try{JSON.parse(b.toString("utf8").replace(/^\uFEFF/,""));return "JSON 解析通过";}catch{return "JSON 解析失败";}
  }
  if(index<24 && [".js",".mjs",".cjs"].includes(ext))return (await checkJs(b,ext))?"JS 语法通过":"JS 语法检查失败";
  if(ext===".png")return b.length>32 && b.readUInt32BE(0)===0x89504e47 && b.toString("ascii",12,16)==="IHDR" &&
    b.readUInt32BE(16)>0&&b.readUInt32BE(20)>0?"PNG 文件头有效":"PNG 文件头检查失败";
  if(ext===".pdf")return b.toString("ascii",0,5)==="%PDF-"?"PDF 文件头有效":"PDF 文件头检查失败";
  return "已核实大小及哈希";
}

export class TeamFiles {
  constructor(dataDir){this.root=resolve(dataDir,"team-work");this.baselines=new Map();}
  folder(j,key){
    if(!/^[A-Za-z0-9_-]{12,80}$/.test(j.id)||!/^(base|m\d+)$/.test(key))throw teamError("隔离目录标识无效");
    return join(this.root,j.id,key);
  }
  async init(j) {
    if(!j.cfg.files)return;
    const source=await checked(j.cwd);
    if (/(?:^|[\\/])(?:\.codex|\.ssh|\.aws|\.gemini|\.claude|\.gnupg|\.kube|\.git|\.config|AppData|Library|Windows|ProgramData)(?:[\\/]|$)/i.test(source) && !inside(tmpdir(),source)) throw teamError("不能从系统或凭据目录制作项目副本");
    if(!isAbsolute(j.cwd)||source===parse(source).root||inside(source,homedir())||inside(source,this.root)||inside(this.root,source)) {
      throw teamError("请选择具体项目目录，不能复制系统根目录、主目录或团队数据目录");
    }
    const dir=join(this.root,j.id);
    await mkdir(this.root,{recursive:true,mode:0o700});
    await checked(this.root);
    await mkdir(dir,{mode:0o700});
    const base=this.folder(j,"base");
    await mkdir(base,{mode:0o700});
    const manifest=new Map();
    j.snapshot=await readTree(source,async(path,b)=>{manifest.set(path,hash(b));await put(base,path,b);},true);
    j.snapshot.signature=hash(JSON.stringify([...manifest].sort()));
    this.baselines.set(j.id,manifest);
  }
  release(id){this.baselines.delete(id);}
  async prepare(j,m) {
    if(!j.cfg.files)return j.cwd;
    const base=this.folder(j,"base"),dest=this.folder(j,m.key);
    const manifest=this.baselines.get(j.id);
    if(!manifest)throw teamError("初始副本不可用，请重新发起");
    // Assemble dependency outputs by content. Never silently pick a winner
    // if independent writers produced different versions of the same file.
    const incoming=new Map();
    for(const key of m.inputs){
      const row=j.members.find(x=>x.key===key);
      if(m.phase==="judge" || !row?.proof)continue;
      for(const f of row.proof.files){
        const prior=incoming.get(f.path);
        if(prior && prior.sha!==f.sha){
          if(row.ancestors?.includes(prior.key))incoming.set(f.path,{...f,key});
          else if(!j.members.find(x=>x.key===prior.key)?.ancestors?.includes(key))throw teamError("成员修改冲突，请手动选择版本："+f.path);
        }else incoming.set(f.path,{...f,key});
      }
    }
    m.ancestors=[...new Set(m.inputs.flatMap(k=>[k,...(j.members.find(x=>x.key===k)?.ancestors||[])]))];
    await mkdir(dest,{mode:0o700});
    const snap=await readTree(base,async(path,b)=>{
      if(hash(b)!==manifest.get(path))throw teamError("初始快照已变化");
      if(!incoming.has(path))await put(dest,path,b);
    });
    if(snap.count!==manifest.size)throw teamError("初始快照不完整");
    for(const [path,f] of incoming){
      const origin=this.folder(j,f.key),file=resolve(origin,path);
      if(!inside(origin,file))throw teamError("文件来源不匹配");
      await checked(file);
      const s=await lstat(file);
      if(!s.isFile()||s.nlink!==1||s.size!==f.bytes)throw teamError("成员交付发生变化");
      const data=await readFile(file);
      if(hash(data)!==f.sha)throw teamError("前置成果内容已改变，请重新核对");
      await put(dest,path,data);
    }
    return dest;
  }
  async proof(j,m) {
    const folder=this.folder(j,m.key);
    let base=this.baselines.get(j.id);
    if(!base) {
      base=new Map();
      await readTree(this.folder(j,"base"),async(path,b)=>{base.set(path,hash(b));});
      if(hash(JSON.stringify([...base].sort()))!==j.snapshot?.signature)throw teamError("初始副本与交付时不一致");
    }
    const found=new Set(),files=[],errors=[];
    await readTree(folder,async(path,b)=>{
      found.add(path);
      const sha=hash(b);
      if(base.get(path)===sha)return;
      if(files.length>=100)throw teamError("变更超过 100 个文件，请人工检查");
      const result=await verify(path,b,files.length);
      if(/失败|空文件/.test(result))errors.push(path+" · "+result);
      files.push({path,sha,bytes:b.length,result});
    });
    for(const key of base.keys())if(!found.has(key))throw teamError("副本中原文件已移除，未继续合并："+key);
    files.sort((a,b)=>a.path.localeCompare(b.path));
    return {count:files.length,files,errors,signature:hash(JSON.stringify(files)),folder,
      description:files.map(f=>f.path+" · "+f.bytes+" B · "+f.sha.slice(0,12)+" · "+f.result).join("\n").slice(0,4800) || "未检测到新增或改动的文件"};
  }
}
