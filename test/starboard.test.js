import test from 'node:test';import assert from 'node:assert/strict';import {parseStarEmoji,buildStarboardEmbed} from '../src/services/starboard.js';
test('unicode star emoji is accepted',()=>assert.deepEqual(parseStarEmoji('⭐'),{key:'⭐',display:'⭐'}));
test('custom emoji markup uses emoji ID as stable key',()=>assert.deepEqual(parseStarEmoji('<:goldstar:123456789012345678>'),{key:'123456789012345678',display:'<:goldstar:123456789012345678>'}));
test('invalid multiword emoji input is rejected',()=>assert.throws(()=>parseStarEmoji('star emoji')));
test('starboard embed links to original message',()=>{const e=buildStarboardEmbed({author:{tag:'Member#0001',id:'123',displayAvatarURL:()=> 'https://cdn.example/avatar.png'},content:'Hello',url:'https://discord.com/channels/g/c/m',guild:{name:'Test'},attachments:[]},5,'⭐');assert.match(e.data.fields[0].value,/Jump to message/);assert.match(e.data.description,/Hello/);});
