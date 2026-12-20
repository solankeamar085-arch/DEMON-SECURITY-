import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmbedService, parseFields, parseSelectOptions, buildCustomEmbed, buildEmbedComponents, getEmbedSelectResponse } from '../src/services/embeds.js';
import { createDatabase } from '../src/database/index.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import embedCommand from '../src/commands/embeds/embed.js';
import { buildEmbedSetupPanel } from '../src/services/embedSetupPanel.js';

function fakeDb() {
  const rows=[];
  return { prepare(sql) {
    return {
      run(...a) {
        if(sql.startsWith('INSERT INTO embed_templates')) {
          const id=rows.length+1;
          rows.push({template_id:id,guild_id:a[0],name:a[1],title:a[2],description:a[3],color:a[4],author:a[5],footer:a[6],thumbnail_url:a[7],image_url:a[8],fields_json:a[9],created_by:a[10],components_json:a[11]});
          return {lastInsertRowid:id};
        }
        if(sql.startsWith('UPDATE embed_templates SET published')) {
          const row=rows.find(x=>x.template_id===a[2]&&x.guild_id===a[3]);
          if(row){row.published_channel_id=a[0];row.published_message_id=a[1];}
          return {changes:row?1:0};
        }
        if(sql.startsWith('UPDATE embed_templates SET name')) {
          const row=rows.find(x=>x.template_id===a[10]&&x.guild_id===a[11]);
          if(row)Object.assign(row,{name:a[0],title:a[1],description:a[2],color:a[3],author:a[4],footer:a[5],thumbnail_url:a[6],image_url:a[7],fields_json:a[8],components_json:a[9]});
          return {changes:row?1:0};
        }
        if(sql.startsWith('DELETE')) {
          const before=rows.length;
          for(let i=rows.length-1;i>=0;i--)if(rows[i].template_id===a[0]&&rows[i].guild_id===a[1])rows.splice(i,1);
          return {changes:before-rows.length};
        }
        return {changes:0};
      },
      get(...a) {
        if(sql.includes('WHERE template_id'))return rows.find(x=>x.template_id===a[0]&&x.guild_id===a[1]);
      },
      all(...a) { return rows.filter(x=>x.guild_id===a[0]).slice(0,25); }
    };
  }};
}

test('embed templates are guild scoped, editable and retain components',()=>{
  const service=createEmbedService(fakeDb());
  const row=service.create({guildId:'g1',name:'Rules',title:'Rules',color:'9f1239',fields:[],actorId:'u'});
  service.create({guildId:'g2',name:'Other',actorId:'u'});
  assert.equal(service.get(row.template_id,'g2'),null);
  service.setComponents(row.template_id,'g1',{links:[{label:'Website',url:'https://example.com'}],select:null});
  assert.equal(service.get(row.template_id,'g1').components.links[0].label,'Website');
  assert.equal(service.update(row.template_id,'g1',{title:'Updated'}).title,'Updated');
  assert.equal(service.remove(row.template_id,'g1'),true);
});

test('field parser validates and formats fields',()=>{
  assert.deepEqual(parseFields('Rules|Be respectful;Help|Open a ticket'),[
    {name:'Rules',value:'Be respectful',inline:false},
    {name:'Help',value:'Open a ticket',inline:false}
  ]);
  assert.throws(()=>parseFields('missing separator'));
});

test('dropdown parser validates options and selection responses',()=>{
  const options=parseSelectOptions('Rules|Read the rules|Please read #rules.;Support|Get help|Open a support ticket.');
  assert.equal(options.length,2);
  const template={guild_id:'12345678901234567',template_id:7,components:{links:[],select:{placeholder:'Choose',options}}};
  assert.equal(getEmbedSelectResponse(template,'1'),'Open a support ticket.');
  assert.equal(getEmbedSelectResponse(template,'9'),null);
  assert.throws(()=>parseSelectOptions('Invalid option'));
});

test('embed builder creates an embed with link button and dropdown rows',()=>{
  const template={guild_id:'12345678901234567',template_id:7,title:'Hello',description:'World',color:'9f1239',fields:[{name:'A',value:'B'}],components:{links:[{label:'Website',url:'https://example.com'}],select:{placeholder:'Choose',options:[{label:'Rules',description:'Read rules',response:'Read #rules'}]}}};
  const embed=buildCustomEmbed(template),rows=buildEmbedComponents(template);
  assert.equal(embed.data.title,'Hello');
  assert.equal(embed.data.fields.length,1);
  assert.equal(rows.length,2);
  assert.equal(rows[0].components[0].data.url,'https://example.com');
  assert.equal(rows[1].components[0].data.custom_id,'demon:embed:select:12345678901234567:7');
});

test('embed setup opens an independent builder without slash options',()=>{
 const setup=embedCommand.data.toJSON().options.find(option=>option.name==='setup');
 assert.ok(setup);
 assert.deepEqual(setup.options||[],[]);
 const dir=mkdtempSync(join(tmpdir(),'demon-embed-panel-'));
 const db=createDatabase(join(dir,'test.sqlite'));
 try {
  const panel=buildEmbedSetupPanel({guildId:'20000000000000001',guild:{name:'Test Server'}},{database:db});
  assert.equal(panel.ephemeral,true);
  assert.equal(panel.embeds[0].toJSON().title,'DEMON • Embed Builder Control Center');
  const ids=panel.components.flatMap(row=>row.components.map(component=>component.data.custom_id));
  assert.ok(ids.some(id=>id.startsWith('demon:embedpanel:template:')));
  assert.ok(ids.some(id=>id.startsWith('demon:embedpanel:channel:')));
  assert.ok(ids.includes('demon:embedpanel:create:0:none'));
 } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});
