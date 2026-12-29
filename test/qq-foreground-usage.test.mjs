import test from 'node:test'
import assert from 'node:assert/strict'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'
const projection = (input=0,output=0,read=0,write=0)=>({uncachedInputTokens:input,outputTokens:output,cacheReadTokens:read,cacheWriteTokens:write})
const evt=(seq,type,turn,extra={})=>({seq,type,data:{turn,...extra}})
function fixture(){
    let value=projection(100,20,40,10), now=100;
    const session={},agent={};
    const scope={account:'PRIVATE_ACCOUNT',generation:1,connected:true,session,agent};
    const meter=new ForegroundUsageMeter({read:()=>value,now:()=>now++});
    return {meter,scope,emit:(seq,type,turn,extra={},binding=scope)=>meter.observe('private:SECRET_CHAT',binding,evt(seq,type,turn,extra)),
      set:v=>{value=v}};
}
test('counts only a same-session projection delta, no raw identities or content',()=>{
    const f=fixture();
    f.emit(1,'turn/start',1);
    f.emit(2,'assistant/attempt',1,{usage:{inputTokens:4},error:'SECRET_ERROR'});
    f.emit(2,'assistant/attempt',1,{usage:{inputTokens:4}});
    f.emit(3,'assistant/message',1,{usage:{outputTokens:8},message:{content:'SECRET_BODY'}});
    f.emit(1,'turn/start',1); // stale start must not change the baseline
    f.set(projection(105,28,43,11));
    f.emit(4,'turn/end',1,{reason:{kind:'completed'}});
    f.emit(4,'turn/end',1,{reason:{kind:'completed'}});
    f.emit(1,'turn/start',1);
    const rows=f.meter.snapshot();
    assert.equal(rows.length,1);
    assert.equal(rows[0].status,'observed-delta');
    assert.deepEqual(rows[0].usage,{uncachedInputTokens:5,outputTokens:8,cacheReadTokens:3,cacheWriteTokens:1,totalTokens:17});
    assert.equal(rows[0].cost,null);
    assert.doesNotMatch(JSON.stringify(rows),/SECRET|PRIVATE_ACCOUNT/);
    rows[0].usage.totalTokens=500;
    assert.equal(f.meter.snapshot()[0].usage.totalTokens,17);
});
test('never estimates missing receipts, reset projections or stale zero after positive usage',()=>{
    for (const [receipt,end,status] of [
      [null,projection(105,22,40,10),'usage-not-reported'],
      [{inputTokens:4},projection(1,2,3,4),'projection-unavailable-or-reset'],
      [{inputTokens:4},projection(100,20,40,10),'projection-incomplete'],
      [{inputTokens:4},null,'projection-unavailable-or-reset']
    ]){
      const f=fixture();f.emit(1,'turn/start',1);
      if(receipt)f.emit(2,'assistant/message',1,{usage:receipt});
      f.set(end);f.emit(3,'turn/end',1,{reason:{kind:'error'}});
      assert.equal(f.meter.snapshot()[0].status,status);
      assert.equal(f.meter.snapshot()[0].usage,null);
    }
});
test('scope change, session replacement and cancellation boundaries preserve no mixed delta',()=>{
    for(const change of [{generation:2},{account:'different'},{session:{}},{agent:{}},{connected:false}]){
      const f=fixture();f.emit(1,'turn/start',1);
      f.emit(2,'assistant/message',1,{usage:{outputTokens:2}});
      f.set(projection(101,22,40,10));
      f.emit(3,'turn/end',1,{reason:{kind:'cancelled'}},{...f.scope,...change});
      assert.equal(f.meter.snapshot()[0].status,'scope-changed');
      assert.equal(f.meter.snapshot()[0].usage,null);
    }
    const f=fixture();f.emit(1,'turn/start',1);
    f.emit(2,'assistant/attempt',1,{stream:[{type:'usage',usage:{inputTokens:0,outputTokens:0}}]});
    f.emit(3,'turn/end',1,{reason:{kind:'cancelled'}});
    assert.equal(f.meter.snapshot()[0].usage.totalTokens,0);
    assert.equal(f.meter.snapshot()[0].outcome,'cancelled');
});
test('removal and stop clear pending observations; bounded sample window',()=>{
    const f=fixture();f.emit(1,'turn/start',1);f.meter.forget('private:SECRET_CHAT');
    f.emit(2,'turn/end',1,{reason:{kind:'completed'}});
    assert.equal(f.meter.snapshot()[0].status,'interrupted');
    for(let i=1;i<=520;i++){
      f.emit(3*i,'turn/start',i);f.emit(3*i+1,'turn/end',i,{reason:{kind:'completed'}});
    }
    assert.equal(f.meter.snapshot().length,512);
    f.emit(1700,'turn/start',521);f.meter.dispose();
    assert.equal(f.meter.snapshot().at(-1).status,'interrupted');
});

test('summary only exposes the requested account generation and labels absent usage unknown',()=>{
    const f=fixture();f.emit(1,'turn/start',1);f.emit(2,'assistant/message',1,{usage:{outputTokens:2}});
    f.set(projection(100,22,40,10));f.emit(3,'turn/end',1,{reason:{kind:'completed'}});
    assert.equal(f.meter.summary(f.scope).totals.totalTokens,2);
    assert.equal(f.meter.summary({...f.scope,generation:2}).samples,0);
    assert.equal(f.meter.summary({...f.scope,generation:2}).totals.totalTokens,null);
});

test('private-report filtering never aggregates another conversation',()=>{
    const f=fixture();f.emit(1,'turn/start',1);f.emit(2,'assistant/message',1,{usage:{outputTokens:2}});
    f.set(projection(100,22,40,10));f.emit(3,'turn/end',1,{reason:{kind:'completed'}});
    assert.equal(f.meter.summary({...f.scope,chat:'private:OTHER_CHAT'}).samples,0);
    assert.equal(f.meter.summary({...f.scope,chat:'private:SECRET_CHAT'}).totals.totalTokens,2);
    assert.doesNotMatch(JSON.stringify(f.meter.snapshot()),/SECRET_CHAT/);
});
