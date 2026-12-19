import test from 'node:test';
import assert from 'node:assert/strict';
import { createTicketService } from '../src/services/tickets.js';
function fakeDb(){
 const rows={settings:new Map(),tickets:[],members:[]};
 return {prepare(sql){return {
  run(...a){
   if(sql.includes('INSERT INTO ticket_settings')){rows.settings.set(a[0],{guild_id:a[0],category_id:a[1],panel_channel_id:a[2],support_role_id:a[3],transcript_channel_id:a[4],updated_by:a[5]});return {changes:1};}
   if(sql.includes('INSERT INTO tickets')){const id=rows.tickets.length+1;rows.tickets.push({ticket_id:id,guild_id:a[0],channel_id:a[1],opener_id:a[2],status:'open',claimed_by:null,priority:'normal',assigned_to:null,category_key:'general'});return {lastInsertRowid:id,changes:1};}
   if(sql.includes('SET priority=')){const x=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]);if(x)x.priority=a[0];return {changes:x?1:0};}
   if(sql.includes('SET assigned_to=')){const x=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]&&x.status==='open');if(x)x.assigned_to=a[0];return {changes:x?1:0};}
   if(sql.includes('SET category_key=')){const x=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]);if(x)x.category_key=a[0];return {changes:x?1:0};}
   if(sql.includes('SET status=')){const t=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]);if(t)t.status=a[0];return {changes:t?1:0};}
   if(sql.includes('SET claimed_by=')){const t=rows.tickets.find(x=>x.ticket_id===a[2]&&x.guild_id===a[3]&&x.status==='open');if(t)t.claimed_by=a[0];return {changes:t?1:0};}
   if(sql.includes('INSERT OR IGNORE INTO ticket_members')){rows.members.push(a);return {changes:1};}
   return {changes:0};
  },
  get(...a){if(sql.includes('FROM ticket_settings'))return rows.settings.get(a[0]);if(sql.includes('WHERE ticket_id=?'))return rows.tickets.find(x=>x.ticket_id===a[0]&&x.guild_id===a[1]);if(sql.includes('WHERE channel_id=?'))return rows.tickets.find(x=>x.channel_id===a[0]&&x.guild_id===a[1]);},
  all(...a){return rows.tickets.filter(x=>x.guild_id===a[0]).slice(0,a[1]);}
 }}};
}
test('ticket settings and tickets are isolated by guild',()=>{
 const s=createTicketService(fakeDb());s.configure({guildId:'g1',panelChannelId:'p1',actorId:'u1'});s.configure({guildId:'g2',panelChannelId:'p2',actorId:'u2'});
 assert.equal(s.getSettings('g1').panel_channel_id,'p1');assert.equal(s.getSettings('g2').panel_channel_id,'p2');
 const t=s.create({guildId:'g1',channelId:'c1',openerId:'u1'});assert.equal(s.getByChannel('c1','g1').ticket_id,t.ticket_id);assert.equal(s.getByChannel('c1','g2'),null);
 s.setStatus(t.ticket_id,'g1','closed','u1');assert.equal(s.getById(t.ticket_id,'g1').status,'closed');
});
test('ticket claim and participant records are supported',()=>{
 const s=createTicketService(fakeDb()),t=s.create({guildId:'g1',channelId:'c1',openerId:'u1'});assert.equal(s.claim(t.ticket_id,'g1','staff'),true);s.addMember(t.ticket_id,'g1','u2','staff');assert.equal(s.list('g1').length,1);
});

test('ticket priority, assignment and category are guild-scoped and validated',()=>{
 const s=createTicketService(fakeDb()),t=s.create({guildId:'g1',channelId:'c1',openerId:'u1'});
 assert.equal(s.setPriority(t.ticket_id,'g1','urgent','staff'),true);
 assert.equal(s.assign(t.ticket_id,'g1','staff2','staff'),true);
 assert.equal(s.setCategory(t.ticket_id,'g1','billing','staff'),true);
 const updated=s.getById(t.ticket_id,'g1');
 assert.equal(updated.priority,'urgent');assert.equal(updated.assigned_to,'staff2');assert.equal(updated.category_key,'billing');
 assert.equal(s.setPriority(t.ticket_id,'g2','low','staff'),false);
 assert.throws(()=>s.setPriority(t.ticket_id,'g1','critical','staff'),/Invalid ticket priority/);
 assert.throws(()=>s.setCategory(t.ticket_id,'g1','Invalid Category','staff'),/Invalid ticket category/);
});
