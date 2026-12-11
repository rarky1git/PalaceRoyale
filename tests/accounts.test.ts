import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes, randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { accountApi } from '../api/_lib/accounts.js';
import { handleApi } from '../api/_lib/games.js';
import type { QueryFn } from '../api/_lib/db.js';

test('confirmed import, recurring stats, friends and an opt-in group lobby', async () => {
  const db=new PGlite();
  const query: QueryFn=async (sql,params=[])=>(await db.query(sql,params)).rows as Record<string,unknown>[];
  const delivery: {endpoint:string;invite:string}[] = [];
  const sample={gold:2,silver:1,bronze:0,losses:0,gamesPlayed:4};
  async function hit(account:string|null,path:string,body?:object,status=200) {
    const req = new Request('https://example.com/api/account/'+path,{
      method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined,
    });
    const res=await accountApi(req,path,{
      query,identity:async()=>account?{id:account,verified:account!=='unverified'}:null,notificationsAvailable:true,
      notify:async(sub,invite)=>{delivery.push({endpoint:sub.endpoint,invite});},
    });
    const data=await res.json();
    assert.equal(res.status,status,JSON.stringify({path,data}));
    return data;
  }
  const device = (account: string) => {
    const key = createECDH('prime256v1');
    key.generateKeys();
    return { endpoint:'https://fcm.googleapis.com/fcm/send/'+account, keys:{ p256dh:key.getPublicKey().toString('base64url'), auth:randomBytes(16).toString('base64url') } };
  };
  try {
    await hit(null,'profile',undefined,401);
    await hit('unverified','profile',undefined,403);
    for(const account of ['alice','bob','chris','nora']) {
      assert.equal((await hit(account,'profile')).username,null);
      await hit(account,'profile',{username:account});
    }
    await hit('another','profile',{username:'ALICE'},409);
    assert.equal((await hit('alice','profile')).stats.gamesPlayed,0);
    const source=randomUUID();
    const choices=await Promise.all([
      hit('alice','stats/import',{source,stats:sample}),
      hit('alice','stats/import',{source,stats:sample}),
    ]);
    assert.equal(choices.filter(r=>r.duplicate).length,1);
    assert.deepEqual((await hit('alice','profile')).stats,sample);
    await hit('alice','stats/import',{source:randomUUID(),stats:sample},409);
    await hit('bob','stats/import',{source,stats:sample},409);
    await hit('alice','stats/import',{source:randomUUID(),stats:{...sample,losses:99}},400);
    const round=randomUUID();
    const point={gold:1,silver:0,bronze:0,losses:0,gamesPlayed:1};
    await hit('alice','stats/round',{source:round,stats:point});
    await hit('alice','stats/round',{source:round,stats:point});
    assert.equal((await hit('alice','profile')).stats.gamesPlayed,5);
    assert.equal((await hit('bob','profile')).stats.gamesPlayed,0);
    assert.deepEqual((await hit('alice','social')).invites,[]);
    await hit('bob','friends',{username:'ALICE',action:'request'});
    await hit('chris','friends',{username:'alice',action:'request'});
    await hit('bob','friends',{username:'alice',action:'accept'});
    assert.equal((await hit('alice','social')).friends[0].accepted,false);
    await hit('alice','friends',{username:'bob',action:'accept'});
    await hit('alice','friends',{username:'chris',action:'accept'});
    const alice=device('alice'),bob=device('bob'),chris=device('chris');
    await hit('alice','subscription',{subscription:alice});
    await hit('bob','subscription',{subscription:{...bob,endpoint:'https://example.com/push'}},400);
    await hit('bob','subscription',{subscription:bob});
    await hit('alice','nudges',{usernames:['bob','chris']},409);
    await hit('chris','subscription',{subscription:chris});
    await hit('alice','nudges',{usernames:['bob','nora']},409);
    const invite=await hit('alice','nudges',{usernames:['bob','chris']});
    assert.equal(invite.sent,2);assert.equal(invite.pushAccepted,2);
    assert.deepEqual(new Set(delivery.map(d=>d.endpoint)),new Set([bob.endpoint,chris.endpoint]));
    assert.deepEqual(new Set(delivery.map(d=>d.invite)),new Set([invite.invite]));
    await hit('alice','nudges',{usernames:['bob']},409);
    assert.equal((await hit('nora','social')).invites.length,0);
    assert.equal((await hit('bob','social')).invites[0].id,invite.invite);
    assert.equal((await hit('chris','social')).invites[0].id,invite.invite);
    assert.equal((await hit('bob','social')).invites[0].game_code,undefined);
    await hit('nora','invites/join',{inviteId:invite.invite},404);
    const guest=await handleApi(new Request('https://example.com',{
      method:'POST',body:JSON.stringify({playerName:'Guest'}),
    }), 'games/'+invite.code+'/join',{query});
    assert.equal(guest.status,403);
    const one=await hit('bob','invites/join',{inviteId:invite.invite});
    const two=await hit('chris','invites/join',{inviteId:invite.invite});
    const again=await hit('bob','invites/join',{inviteId:invite.invite});
    assert.equal(one.code,invite.code);assert.equal(two.code,invite.code);
    assert.equal(again.playerId,one.playerId);assert.equal(again.players.length,3);
    await hit('alice','friends',{username:'bob',action:'remove'});
    assert.deepEqual((await hit('bob','social')).invites,[]);
    await hit('bob','subscription',{action:'remove',endpoint:bob.endpoint});
    assert.equal(await db.query("SELECT * FROM palace_accounts_preview.subscriptions WHERE endpoint=$1",[bob.endpoint]).then(x=>x.rows.length),0);
  } finally { await db.close(); }
});

test('profile look, growing an open table, and rematch groups', async () => {
  const db=new PGlite();
  const query: QueryFn=async (sql,params=[])=>(await db.query(sql,params)).rows as Record<string,unknown>[];
  const delivery: {endpoint:string;invite:string}[] = [];
  async function hit(account:string,path:string,body?:object,status=200) {
    const req = new Request('https://example.com/api/account/'+path,{
      method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined,
    });
    const res=await accountApi(req,path,{
      query,identity:async()=>({id:account,verified:true}),notificationsAvailable:true,
      notify:async(sub,invite)=>{delivery.push({endpoint:sub.endpoint,invite});},
    });
    const data=await res.json();
    assert.equal(res.status,status,JSON.stringify({path,data}));
    return data;
  }
  const device = (account: string) => {
    const key = createECDH('prime256v1');
    key.generateKeys();
    return { endpoint:'https://fcm.googleapis.com/fcm/send/'+account, keys:{ p256dh:key.getPublicKey().toString('base64url'), auth:randomBytes(16).toString('base64url') } };
  };
  const game = async (code:string) => (await (await handleApi(new Request('https://example.com/api/games/'+code),'games/'+code,{query})).json());
  try {
    const people=['richie','maya','sam','leo','nina'];
    for(const p of people) {
      await hit(p,'profile',{username:p});
      await hit(p,'subscription',{subscription:device(p)});
    }
    for(const p of people.slice(1)) {
      await hit(p,'friends',{username:'richie',action:'request'}); // requests from richie wait 8 seconds apart
      await hit('richie','friends',{username:p,action:'accept'});
    }
    await hit('richie','profile/look',{nickname:'<b>',look:'🦊'},400);
    await hit('richie','profile/look',{nickname:'Richie',look:'not an emoji'},400);
    const look=await hit('richie','profile/look',{nickname:'  Richie  R ',look:'🦊'});
    assert.equal(look.nickname,'Richie R');assert.equal(look.look,'🦊');
    await hit('maya','profile/look',{nickname:'',look:'initial'});
    const social=await hit('richie','social');
    assert.equal(social.friends.find((f:{username:string})=>f.username==='maya').look,'initial');
    assert.deepEqual(social.tables,[]);

    const table=await hit('richie','nudges',{usernames:['maya']});
    let g=await game(table.code);
    assert.equal(g.playerCount,2);
    assert.deepEqual(g.players[0],{id:'player-0',user:'richie',name:'Richie R',emoji:'🦊'});
    await hit('richie','nudges',{usernames:['sam']},409); // new tables still wait 90 seconds
    await db.query("UPDATE palace_accounts_preview.profiles SET last_nudge=now()-interval '5 seconds' WHERE username='richie'");
    const more=await hit('richie','nudges',{usernames:['sam','leo'],inviteId:table.invite});
    assert.equal(more.code,table.code);assert.equal(more.sent,2);
    assert.deepEqual(delivery.filter(d=>d.invite===table.invite).map(d=>d.endpoint.split('/').pop()).sort(),['leo','maya','sam']);
    g=await game(table.code);
    assert.equal(g.playerCount,4);
    await db.query("UPDATE palace_accounts_preview.profiles SET last_nudge=null WHERE username='richie'");
    await hit('richie','nudges',{usernames:['sam'],inviteId:table.invite},409); // already invited
    await hit('maya','nudges',{usernames:['sam'],inviteId:table.invite},409); // not maya's table
    const seat=await hit('maya','invites/join',{inviteId:table.invite,playerEmoji:'🐸'});
    assert.equal(seat.playerId,'player-1');
    assert.deepEqual(seat.players[1],{id:'player-1',user:'maya',name:'maya',emoji:'M'});
    await hit('sam','invites/join',{inviteId:table.invite,playerEmoji:'🦝'});
    assert.equal((await game(table.code)).players[2].emoji,'🦝');
    assert.deepEqual((await hit('richie','social')).tables.map((t:{members:string[]})=>t.members),[['maya','sam']]);
    assert.deepEqual((await hit('sam','social')).tables.map((t:{members:string[]})=>t.members),[['richie']]);
    assert.deepEqual((await hit('leo','social')).tables,[]); // leo never sat down
  } finally { await db.close(); }
});
