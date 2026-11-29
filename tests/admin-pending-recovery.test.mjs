import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync('assets/admin-v2.js','utf8');
const create=source.slice(source.indexOf('async function createCards('),source.indexOf('\nasync function resetCard('));
async function attempt({pending={quantity:5,request_id:'stored-id'},quantity=5,error}){
 const stored=new Map([['rr-admin-generate-pending-v1',JSON.stringify(pending)]]),nodes=new Map(),calls=[];
 const byId=id=>{if(!nodes.has(id))nodes.set(id,{value:quantity,textContent:'',hidden:true});return nodes.get(id);};
 const ctx=vm.createContext({state:{busy:false,capabilities:{create:true,idempotent_create:true}},byId,sessionStorage:{getItem:k=>stored.get(k),setItem:(k,v)=>stored.set(k,v),removeItem:k=>stored.delete(k)},crypto:{randomUUID:()=> 'new-id'},inventoryVersion:0,lockDialog(){},icon(){return '';},request:async(action,body)=>{calls.push(body);throw error;}});
 await vm.runInContext(create+';createCards({preventDefault(){}})',ctx);
 return {stored,calls,nodes};
}
test('legacy failed quantity 5 retries the same request ID',async()=>{
 const r=await attempt({error:Error('Unknown outcome')});assert.equal(r.calls[0].quantity,5);assert.equal(r.calls[0].request_id,'stored-id');assert.equal(r.stored.size,1);
});
test('only matching authoritative not_started response releases browser pending',async()=>{
 const r=await attempt({error:Object.assign(Error('rejected'),{data:{creation_state:'not_started',request_id:'stored-id'}})});assert.equal(r.stored.size,0);
});
test('unverified failures and mismatched responses preserve pending request',async()=>{
 for(const error of [Error('timeout'),Object.assign(Error('rejected'),{data:{creation_state:'not_started',request_id:'other-id'}})]){
  const r=await attempt({error});assert.equal(r.stored.size,1);
 }
});
test('different quantity cannot replace unresolved batch',async()=>{
 const r=await attempt({quantity:1,error:Error('unexpected')});assert.equal(r.calls.length,0);assert.equal(JSON.parse([...r.stored.values()][0]).quantity,5);
});
