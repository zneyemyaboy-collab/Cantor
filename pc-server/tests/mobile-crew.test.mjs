import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {crewState,crewFlow,welcomeCrew} from "../public/mobile-crew.js";

const job={revision:2,phase:"work",state:"running",plan:{mode:"swarm"},members:[
  {revision:1,state:"running"},{revision:2,state:"complete"},{revision:2,state:"running"},{revision:2,state:"starting"}
]};
test("only the current revision sets the team count; the budget is never progress",()=>{
  const model=crewState({...job,calls:11,cfg:{budget:12}});
  assert.equal(model.count,2);
  assert.equal(model.at,1);
  const html=crewFlow(model,"home");
  assert.equal(html.match(/data-progress="active"/g).length,1);
  assert.equal(html.match(/data-progress="done"/g).length,1);
  assert.equal(html.match(/data-progress="next"/g).length,2);
  assert.equal(html.match(/is-flow/g).length,1);
  assert.ok(!html.includes("%"));
  assert.equal(crewState({...job,phase:"verify",plan:{mode:"single"}}).stages.length,3);
});
test("no moving handoff when approval, replan, offline, idle, or stopped",()=>{
  for(const j of ["paused","blocked","interrupted","confirm","review","done","stopped"].map(state=>({...job,state})).concat([
    {...job,changePending:true},{...job,members:[]},{...job,members:[...job.members,{state:"waiting",revision:2}]}
  ]))assert.equal(crewState(j).live,false);
  assert.equal(crewState(job,false).live,false);
  assert.equal(crewState({...job,state:"confirm"}).at,0);
  assert.equal(crewState({...job,state:"review"}).lead,"成果等你验收");
  assert.equal(crewState({...job,phase:"repair"}).stages[1].name,"返修");
});
test("pixel crew has four local silhouettes and versioned resources with no external graphics",async()=>{
  const svg=welcomeCrew()+crewFlow(crewState(job),"home")+crewFlow(crewState(job),"sheet");
  assert.equal((svg.match(/class="crab crab-/g)||[]).length,11);
  assert.doesNotMatch(svg,/image href|linearGradient|radialGradient|<script/);
  assert.equal((svg.match(/shape-rendering="crispEdges"/g)||[]).length,12);
  const load=async file=>(await readFile(new URL("../public/"+file,import.meta.url),"utf8")).replaceAll("\r\n","\n");
  const hash=createHash("sha256").update(await load("mobile-crew.js")).digest("hex").slice(0,12);
  assert.ok((await load("mobile-team.js")).includes("./mobile-crew.js?v="+hash));
  assert.doesNotMatch(await load("mobile-focus.js"),/dot-avatar|data-do="dot"/);
});
