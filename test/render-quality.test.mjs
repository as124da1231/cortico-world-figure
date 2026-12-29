import assert from 'node:assert/strict';
import {test} from 'node:test';
import {qualityPolicy,graphicsLimits,displayPixels,resolutionPlan,texturePlan} from '../workbench/pack/backends/render-quality.js';
import {createAdaptiveRenderer,resizeMaskBuffers,createDrawBudget} from '../workbench/pack/backends/render-config.js';

test('draw budget keeps up with a slow renderer without throttling an affordable model',()=>{
  const run=(cost,hz)=>{
    const gate=createDrawBudget(),dt=1/hz;
    let end=0,peak=0,draws=0,missed=0;
    for(let i=0;i<hz*10;i++){
      const due=i*dt*1000,start=Math.max(due,end);
      const draw=gate.begin(dt,start);
      missed=draw?0:missed+1;
      assert.ok(missed*dt<=0.06);
      if(draw)draws++;
      end=start+(draw?cost:0.2);
      gate.end(end);
      peak=Math.max(peak,start-due);
    }
    assert.equal(gate.begin(dt,end+200),true);
    return {draws,peak};
  };
  for(const hz of [30,60,120,144,165])assert.equal(run(2,hz).draws,hz*10);
  const overloaded=run(8.5,144);
  assert.ok(overloaded.draws>1120 && overloaded.draws<1180);
  assert.ok(overloaded.peak<12);
  run(90,144);
});

test('a stalled compositor can recover on a burst, and isolated jitter does not reduce normal drawing',()=>{
  const budget=createDrawBudget();
  for(const now of [0,10,20,32,40,50,60]) {
    assert.equal(budget.begin(0.01,now),true);
    budget.end(now+1);
  }
  assert.equal(budget.begin(0.01,100),true);
  budget.end(101);
  assert.equal(budget.begin(0.01,101),false);
  budget.end(102);
  assert.equal(budget.begin(0.01,102),false);
  budget.end(103);
  assert.equal(budget.begin(0.01,103),true);
  budget.end(104);
  assert.equal(budget.begin(0.01,600),true);
});

test('hidden frames and explicit resets discard stale draw debt',()=>{
  const budget=createDrawBudget();
  budget.begin(0.01,0);
  budget.end(25);
  assert.equal(budget.begin(0.01,25),false);
  budget.reset();
  assert.equal(budget.begin(0.01,25),true);
});



test('quality presets and Original preserve custom texture choices without a software canvas cap',()=>{
 assert.deepEqual(qualityPolicy({}),{mode:'balanced',textureLimit:2048,canvasLimit:2048,strict:false});
 for(const [mode,limit]of [['economy',1024],['balanced',2048],['high',4096]]){
  const p=qualityPolicy({quality:mode,texture:'original'});assert.equal(p.textureLimit,limit);assert.equal(p.canvasLimit,limit);
 }
 assert.deepEqual(qualityPolicy({quality:'original',texture:'original'}),{mode:'original',textureLimit:0,canvasLimit:0,strict:true});
 assert.equal(qualityPolicy({quality:'original',texture:'1024'}).textureLimit,1024);
});

test('render size follows transformed screen size and DPR, respecting only actual hardware in Original',()=>{
 const limits={texture:16384,canvas:16384},p=qualityPolicy({quality:'original'});
 assert.equal(displayPixels({a:0,b:2,c:-2,d:0}),512); // rotation does not inflate the size
 assert.equal(displayPixels({a:0,b:0,c:0,d:0},{width:400,height:500}),500);
 assert.equal(resolutionPlan(600,2,p,limits).size,1280);
 assert(resolutionPlan(6000,2,p,limits).size>4096);
 assert.equal(resolutionPlan(6000,2,qualityPolicy({quality:'balanced'}),limits).size,2048);
 const capped=resolutionPlan(10000,2,p,limits);assert.equal(capped.size,16384);assert.match(capped.warning,/设备上限/);
});

test('Original uploads full textures or explicitly rejects a device limit; manual limits remain effective',()=>{
 const p=qualityPolicy({quality:'original'});
 assert.deepEqual(texturePlan(8192,4096,p,{texture:16384}),{width:8192,height:4096,scaled:false});
 assert.throws(()=>texturePlan(8192,4096,p,{texture:4096}),/设备上限/);
 assert.deepEqual(texturePlan(8192,4096,qualityPolicy({quality:'original',texture:'1024'}),{texture:4096}),{width:1024,height:512,scaled:true});
 assert.equal(texturePlan(8192,4096,qualityPolicy({quality:'high'}),{texture:4096}).width,4096);
});

test('device limits combine texture, renderbuffer and viewport limits',()=>{
 const gl={MAX_TEXTURE_SIZE:1,MAX_RENDERBUFFER_SIZE:2,MAX_VIEWPORT_DIMS:3,getParameter:k=>({1:16384,2:8192,3:[6000,7000]})[k]};
 assert.deepEqual(graphicsLimits(gl),{texture:16384,canvas:6000});
 assert.throws(()=>graphicsLimits({...gl,getParameter:()=>0}),/无法读取/);
});

test('Original mask allocation never silently selects reduced precision',()=>{
 let attempts=0;
 const model={_model:{getDrawableMasks:()=>[[1]],isUsingMasking:()=>true},createRenderer(){attempts++;},deleteRenderer(){},getRenderer:()=>({_drawableMasks:[{isValid:()=>false}],setClippingMaskBufferSize(){},startUp(){},useHighPrecisionMask(){}})};
 assert.throws(()=>createAdaptiveRenderer(model,{},512,512,{strict:true}),/无法创建/);assert.equal(attempts,2);
});

test('dynamic masks validate allocation and expose preset fallback; Original fails instead',()=>{
 const sizes=[];let bound,context;
 const gl={FRAMEBUFFER_BINDING:1,FRAMEBUFFER:2,getParameter:()=>123,bindFramebuffer:(_k,v)=>{bound=v;}};
 const model={_model:{isUsingMasking:()=>true}};
 const renderer={setClippingMaskBufferSize:s=>sizes.push(s),_drawableClippingManager:{setGL:g=>{context=g;}},_drawableMasks:[{createRenderTarget:(_g,w)=>w<=512,isValid:()=>true}]};
 const config={renderer,maskSize:256};resizeMaskBuffers(config,model,gl,2048,false);
 assert.equal(config.maskSize,512);assert.match(config.warning,/实际使用 512/);assert.equal(bound,123);assert.equal(context,gl);
 assert.throws(()=>resizeMaskBuffers(config,model,gl,2048,true),/无法分配/);
 assert.deepEqual(sizes,[2048,512,2048]);
});
