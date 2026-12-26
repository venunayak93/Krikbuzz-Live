export const BATTERS=['Arjun','Kabir','Vihaan','Rohan','Ishaan','Dev','Aarav','Nikhil','Sameer','Yash','Tarun'];
const BOWLERS=['Imran','Joseph','Harpreet','Karthik','Manav'];
export const bucketOf=r=>r<=5?0:r<=10?1:2;
export const points=(pick,runs)=>[10,3,0][Math.abs(pick-bucketOf(runs))];
export function nextBall(prev,rand=Math.random){
  let s=prev?.state;
  if(!s||s.done) s={innings:(s?.innings??0)+1,legal:0,runs:0,wickets:0,overRuns:0,striker:0,other:1,next:2};
  s={...s};
  if(s.legal%6===0 && s.overDone!==false) s.overRuns=0;
  const over=Math.floor(s.legal/6)+1, r=rand();
  const extra=r<.03?'wide':r<.045?'noball':null;
  const wicket=!extra&&r>.95;
  const x=rand(), batRuns=extra||wicket?0:x<.36?0:x<.72?1:x<.82?2:x<.83?3:x<.94?4:6;
  const runs=extra?1:batRuns, batter=BATTERS[s.striker], bowler=BOWLERS[(over-1)%5];
  if(!extra)s.legal++;
  s.runs+=runs; s.overRuns+=runs;
  if(wicket){s.wickets++; if(s.wickets<10)s.striker=s.next++;}
  if(batRuns%2)[s.striker,s.other]=[s.other,s.striker];
  const overDone=!extra&&s.legal%6===0;
  if(overDone)[s.striker,s.other]=[s.other,s.striker];
  s.overDone=overDone; s.done=s.wickets===10||s.legal===120;
  return {innings:s.innings,over,ball:extra?(s.legal%6)+1:(s.legal-1)%6+1,batter,bowler,runs,batRuns,extra,wicket,state:s,
    score:{innings:s.innings,runs:s.runs,wickets:s.wickets,overs:`${Math.floor(s.legal/6)}.${s.legal%6}`,
      runRate:s.legal?+(s.runs*6/s.legal).toFixed(2):0}};
}
