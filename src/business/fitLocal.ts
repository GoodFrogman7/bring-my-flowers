/**
 * Small, deterministic supervised learner. Full refits remove superseded labels
 * rather than teaching the same record twice. No effect on ground truth.
 * Multinomial logistic regression; normalized bag-of-features, L2 shrinkage.
 * Plain numeric parameters work in both the offline browser and local Node.
 */
export type Example={features:string[];label:string};
export type Predictor={
  algorithm:'softmax-1';samples:number;labels:string[];support:number[];
  vocabulary:string[];weights:number[][];rounds:number;
};
export function fit(examples:Example[]):Predictor{
  if(examples.length>12000)throw Error('Split this training set into smaller businesses.');
  const labels=Array.from(new Set(examples.map(e=>e.label))).sort();
  if(labels.length>40)throw Error('Use a category with at most 40 distinct labels.');
  const data=examples.map(e=>({x:Array.from(new Set(e.features)).sort().slice(0,48),y:labels.indexOf(e.label)}));
  const freq=new Map<string,number>();
  for(const {x} of data)for(const f of x)freq.set(f,1+(freq.get(f)??0));
  const vocabulary=[...freq.keys()].sort((a,b)=>freq.get(b)!-freq.get(a)!||(a<b?-1:a>b?1:0)).slice(0,2048);
  const ix=new Map(vocabulary.map((v,i)=>[v,i]));
  const support=labels.map(()=>0);
  const rows=data.map(({x,y})=>{
    support[y]++;
    const ids=x.map(f=>ix.get(f)).filter((i):i is number=>i!==undefined);
    return {ids,y,unit:1/Math.sqrt(ids.length||1)};
  });
  const weights=labels.map(()=>new Array<number>(vocabulary.length).fill(0));
  // Cold start: one distinct class is not evidence of a decision boundary.
  const rounds=labels.length<2?0:Math.min(20,Math.max(5,Math.floor(100000/(rows.length*labels.length))));
  const logits=new Float64Array(labels.length);
  for(let epoch=0;epoch<rounds;epoch++){
    const eta=.65/Math.sqrt(1+epoch);
    for(const w of weights)for(let j=0;j<w.length;j++)w[j]*=1-.025*eta;
    for(let i=0;i<rows.length;i++){
      const r=rows[epoch%2?rows.length-1-i:i];
      let peak=-Infinity;
      for(let k=0;k<labels.length;k++){
        let z=0;
        for(const j of r.ids)z+=weights[k][j];
        logits[k]=z*r.unit;
        peak=Math.max(peak,logits[k]);
      }
      let sum=0;
      for(let k=0;k<labels.length;k++)sum+=logits[k]=Math.exp(logits[k]-peak);
      for(let k=0;k<labels.length;k++){
        const step=eta*r.unit*((k===r.y?1:0)-logits[k]/sum);
        for(const j of r.ids)weights[k][j]+=step;
      }
    }
  }
  return {algorithm:'softmax-1',samples:rows.length,labels,support,vocabulary,
    weights:weights.map(w=>w.map(v=>Math.round(v*1e6)/1e6)),rounds};
}

export type Hint={label:string;strength:number;factors:string[]};
export function classifier(m:Predictor){
  const index=new Map(m.vocabulary.map((name,i)=>[name,i]));
  return (features:string[]):Hint|null=>{
    if(!m.rounds||m.samples<3||m.labels.length<2)return null;
    const keys=Array.from(new Set(features)).sort().slice(0,48);
    const hits=keys.map(k=>index.get(k)).filter((i):i is number=>i!==undefined);
    if(!hits.length || hits.length*3<keys.length)return null;
    const rank=m.weights.map((w,i)=>({i,z:hits.reduce((n,j)=>n+w[j],0)/Math.sqrt(hits.length)})).sort((a,b)=>b.z-a.z);
    const best=rank[0],other=rank[1];
    const strength=1/rank.reduce((n,r)=>n+Math.exp(r.z-best.z),0);
    if(strength<.62||best.z-other.z<.45||m.support[best.i]<2)return null;
    const gain=(j:number)=>m.weights[best.i][j]-m.weights[other.i][j];
    const factors=hits.filter(j=>gain(j)>.05).sort((a,b)=>gain(b)-gain(a)).slice(0,4).map(j=>m.vocabulary[j]);
    return factors.length?{label:m.labels[best.i],strength,factors}:null;
  };
}
