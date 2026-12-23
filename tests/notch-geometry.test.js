const {test}=require('node:test');
const assert=require('node:assert/strict');
const {geometryFor,FALLBACK}=require('../notch-geometry');
const native={id:1,frame:{origin:{x:0,y:0},size:{width:1512,height:982}},left:{origin:{x:0,y:950},size:{width:665,height:32}},right:{origin:{x:850,y:950},size:{width:662,height:32}},insets:{top:32}};
test('uses measured notch gap without extending into menu bar',()=>{
 assert.deepEqual(geometryFor([native],1),{width:185,height:32,offset:1.5,native:true});
});
test('matches target display and handles no-notch screens',()=>{
 assert.deepEqual(geometryFor([native],2),FALLBACK);
 assert.deepEqual(geometryFor([{...native,insets:{top:0}}],1),FALLBACK);
});
test('handles secondary display coordinate origins',()=>{
 const shifted=JSON.parse(JSON.stringify(native));shifted.frame.origin.x=1512;shifted.left.origin.x+=1512;shifted.right.origin.x+=1512;
 assert.deepEqual(geometryFor([shifted],1),geometryFor([native],1));
});
const {triggerBounds,nearNotch}=require('../notch-geometry');
test('overlay matches physical notch at screen origin',()=>{
 const display={bounds:{x:0,y:0,width:1512,height:982}};
 const bounds=triggerBounds(display,geometryFor([native],1));
 assert.deepEqual(bounds,{x:665,y:0,width:185,height:32});
 assert.equal(nearNotch({x:750,y:10},display,bounds),true);
 assert.equal(nearNotch({x:666,y:31},display,bounds),true);
 assert.equal(nearNotch({x:664,y:12},display,bounds),false);
 assert.equal(nearNotch({x:750,y:32},display,bounds),false);
});
test('hit region remains relative to the selected display',()=>{
 const display={bounds:{x:-1920,y:-1080,width:1920,height:1080}};
 const bounds=triggerBounds(display,FALLBACK,24);
 assert.equal(bounds.y,-1080);assert.equal(bounds.width,185);
 assert.equal(nearNotch({x:-960,y:-1070},display,bounds),true);
 assert.equal(nearNotch({x:-960,y:0},display,bounds),false);
});
const {panelLayout}=require('../notch-geometry');
test('panel notch lands on exactly the trigger pixels (odd notch width)',()=>{
 const display={bounds:{x:0,y:0,width:1512,height:982}};
 const g=geometryFor([native],1),t=triggerBounds(display,g),l=panelLayout(display,g,32,900);
 assert.equal(Number.isInteger(l.x),true);
 assert.equal(l.x+900/2+l.dx-l.width/2,t.x);              // left edge
 assert.equal(l.x+900/2+l.dx+l.width/2,t.x+t.width);      // right edge
 assert.equal(l.height,t.height);assert.ok(Math.abs(l.dx)<=0.5);
});
test('panel layout also aligns for even widths and shifted displays',()=>{
 for(const display of [{bounds:{x:0,y:0,width:1512,height:982}},{bounds:{x:-1920,y:-1080,width:1920,height:1080}}])
  for(const g of [FALLBACK,{width:186,height:32,offset:-0.5,native:true},{width:200.4,height:38,offset:2,native:true}]){
   const t=triggerBounds(display,g,24),l=panelLayout(display,g,24,900);
   assert.equal(l.x+450+l.dx-l.width/2,t.x);assert.equal(l.width,t.width);
  }
});
