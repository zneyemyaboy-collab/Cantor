// Hand-drawn 24 × 20 sprites. All coordinates lie on the same pixel grid.
// No external assets, fonts, filters or per-frame JavaScript.
const colours=["coral","jade","iris","gold"];
function crab(index) {
  const raised=index===1||index===3;
  const right=index===0||index===3;
  const torso=[
    "M6 4h12v1h1v10H5V5h1Z",
    "M6 5h12v1h1v9H5V6h1Z",
    "M7 4h10v1h2v10H5V5h2Z",
    "M6 4h12v2h1v9H5V6h1Z"
  ][index];
  const claw=up=>up ? "M0 4h2v2h1V4h1v5h2v2H2V9H0Z" :
    "M0 8h1v2h1V8h2v3h2v2H1v-1H0Z";
  return `<svg viewBox="0 0 24 20" class="crab crab-${colours[index]}" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true" focusable="false">
    <path class="crab-ground" d="M4 18h16v1H4Z"/>
    <g class="crab-walk">
      <path class="crab-step-a" d="M6 14h2v4H5v-2h1ZM13 14h2v4h-2Z"/>
      <path class="crab-step-b" d="M9 14h2v4H9ZM16 14h2v2h1v2h-3Z"/>
      <g class="crab-shell">
        <path d="${torso}"/>
        <path class="crab-left" d="${claw(raised)}"/>
        <g transform="translate(24,0) scale(-1,1)"><path class="crab-right" d="${claw(right)}"/></g>
        <path class="crab-eyes" d="M8 8h2v4H8ZM14 8h2v4h-2Z"/>
      </g>
    </g>
  </svg>`;
}

export function welcomeCrew(){
  return `<span class="crew-welcome" aria-hidden="true">
    <i>${crab(1)}</i><i>${crab(2)}</i><i>${crab(0)}</i>
    <svg class="crab-stars" viewBox="0 0 72 32" shape-rendering="crispEdges" fill="currentColor" aria-hidden="true">
      <path d="M10 7h1V5h1v2h2v1h-2v2h-1V8H9V7ZM58 4h2V2h1v2h2v1h-2v2h-1V5h-2ZM19 12h1v1h-1ZM67 9h1v1h-1Z"/>
    </svg>
  </span>`;
}

// Never infer progress from tokens, elapsed time or the dispatch budget.
export function crewState(job, online=true){
  const current=job.members.filter(m=>m.revision===job.revision&&m.state!=="withdrawn");
  const members=current.filter(m=>m.state==="running"||m.state==="starting");
  const wait=current.some(m=>m.state==="waiting");
  const done=job.state==="done"||job.state==="review";
  const stopped=["blocked","interrupted","stopped","paused"].includes(job.state);
  const paused=!online||wait||stopped||job.state==="confirm"||job.changePending;
  const at=done?4:(job.changePending||job.state==="confirm")?0:({plan:0,arena:1,work:1,judge:2,merge:2,repair:1,verify:3})[job.phase]??0;
  const labels=["规划",job.phase==="arena"?"比选":job.phase==="repair"?"返修":"执行",
    job.phase==="judge"?"评选":"整合","复核"];
  const stages=labels.map((name,i)=>({name,index:i})).filter(s=>!(job.plan?.mode==="single"&&s.index===2));
  const live=!paused&&job.state==="running"&&members.length>0;
  const lead=(!online?"等待重新连接":wait?"有成员等你回答":job.state==="confirm"?"等你确认计划":
    job.state==="review"?"成果等你验收":job.state==="done"?"已验收":job.state==="paused"?"已暂停派发":
    job.state==="stopped"?"已结束调度":job.state==="interrupted"?"调度已中断":job.state==="blocked"?"需要你介入":
    job.changePending?"等待成员收尾":!live?"准备"+labels[at] : ([
      "负责人正在规划",members.length+" 位成员正在"+({arena:"比选",repair:"返修"}[job.phase]||"执行"),
      job.phase==="judge"?"评委正在比较":"正在整合成果","正在独立验收"
    ][at]||"正在处理"));
  return {stages,at,lead,live,paused,done,count:members.length};
}

export function crewFlow(model){
  const {stages,at,live,paused,count}=model;
  const nodes=stages.map(({name,index},n)=>{
    const current=index===at;
    const state=index<at?"done":current?(paused?"hold":live?"active":"ready"):"next";
    const link=n ? `<span class="crew-wire ${index<=at?"is-linked":""} ${current&&live?"is-flow":""}"><i></i></span>`:"";
    const mark=state==="done"?"✓":state==="hold"?"Ⅱ":index===1&&live&&current&&count>1?String(count):"";
    return `${link}<span class="crew-node" data-progress="${state}"><span class="crew-icon">${crab(index)}
      ${mark?`<b>${mark}</b>`:""}</span><span>${name}</span></span>`;
  }).join("");
  return `<span class="crew-flow" data-live="${live}" aria-hidden="true">${nodes}</span>`;
}
