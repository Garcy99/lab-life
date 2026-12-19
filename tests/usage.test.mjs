import assert from 'node:assert/strict';
import {ScreenMediaCache,pollDelay,publishedImages,estimatedMonthlyPolls,DISPLAY_POLL_MS,MAX_POLL_MS} from '../src/media-cache.ts';
import {fitImage} from '../src/image-optimization.ts';

class FakeCache {
  entries = new Map();
  async match(key) {return this.entries.get(typeof key==='string'?key:key.url)?.clone();}
  async put(key,value) {this.entries.set(typeof key==='string'?key:key.url,value.clone());}
  async delete(key) {return this.entries.delete(typeof key==='string'?key:key.url);}
  async keys() {return [...this.entries.keys()].map(url=>new Request(url));}
}
class FakeStorage {
  entries = new Map();
  async open(name) {if(!this.entries.has(name))this.entries.set(name,new FakeCache());return this.entries.get(name);}
  async delete(name) {return this.entries.delete(name);}
}
const storage=new FakeStorage(),origin='https://screen.example.org',token='a'.repeat(64),otherToken='b'.repeat(64);
const make=(profile='screen',credential=token)=>new ScreenMediaCache('board',profile,credential,storage,origin);
const art=new Blob(['poster bytes'],{type:'image/png'}),images=['A.png','B.png','C.png'];
let downloads=0;
const download=async()=>{downloads++;return art;};
const cache=make();
cache.setAllowed(images);
await Promise.all([cache.get('A.png',download),cache.get('A.png',download),cache.get('A.png',download)]);
assert.equal(downloads,1,'Parallel preloads share one download');
for(let i=0;i<120;i++)await cache.get(images[i%3],download);
assert.equal(downloads,3,'120 rotations download each immutable artwork only once');
assert.equal(cache.stats().requests,3);
assert.ok(cache.stats().cacheHits>=117);
assert.ok(cache.stats().avoidedBytes>=117*art.size);
await assert.rejects(cache.get('hidden.png',download));
assert.equal(downloads,3,'Unpublished artwork never hits the network');
cache.dispose();

const restored=make();
restored.setAllowed(images);
for(const image of images)assert.equal(await (await restored.get(image,async()=>{throw Error('offline');})).text(),'poster bytes');
assert.equal(restored.stats().requests,0,'Reload and offline playback use persistent artwork');
restored.setAllowed(['B.png','C.png']);
await assert.rejects(restored.get('A.png',download),'Removed image cannot be served from memory or disk');
await restored.get('B.png',download);
assert.equal(downloads,3);
const isolated=make('other-screen');
isolated.setAllowed(['B.png']);await isolated.get('B.png',download);
const changedToken=make('screen',otherToken);
changedToken.setAllowed(['B.png']);await changedToken.get('B.png',download);
assert.equal(downloads,5,'Another profile or credential cannot reuse private cached artwork');
await restored.revoke();
await assert.rejects(restored.get('B.png',download),'Revocation clears active access immediately');
const afterRevoke=make();afterRevoke.setAllowed(['B.png']);await afterRevoke.get('B.png',download);
assert.equal(downloads,6,'Revocation removes persisted artwork');

const race=make('race');race.setAllowed(['A.png']);
let complete,started;
const began=new Promise(resolve=>{started=resolve;});
const inFlight=race.get('A.png',()=>{started();return new Promise(resolve=>{complete=resolve;});});
const rejected=assert.rejects(inFlight);
await began;const revoked=race.revoke();complete(art);await rejected;await revoked;
const raceReload=make('race');raceReload.setAllowed(['A.png']);await raceReload.get('A.png',download);
assert.equal(downloads,7,'An in-flight download cannot repopulate a revoked cache');

const limited=make('limited');limited.setAllowed(images);
let limitCalls=0;const limit=async()=>{limitCalls++;throw Object.assign(Error('quota'),{status:402});};
await assert.rejects(limited.get('A.png',limit));await assert.rejects(limited.get('B.png',limit));
assert.equal(limitCalls,1,'Quota errors stop subsequent asset requests temporarily');

assert.equal(pollDelay(0),DISPLAY_POLL_MS);
assert.equal(pollDelay(1),60000);assert.equal(pollDelay(2),120000);
assert.equal(pollDelay(0,true),120000);assert.equal(pollDelay(10),MAX_POLL_MS);assert.equal(pollDelay(0,false,true),MAX_POLL_MS);
assert.equal(estimatedMonthlyPolls(2),178560,'Two continuously running displays remain below the free 500k function quota for polling alone');
assert.deepEqual(publishedImages({posters:[{image:'A.png'},{image:'A.png'},{image:''}],appearance:{logo:'logo.png'}}),['logo.png','A.png']);
assert.deepEqual(publishedImages({posters:[{image:'A.png'}],appearance:{logo:'logo.png'}},{layout:'information',logo:'screen.png'}),['screen.png']);
assert.deepEqual(fitImage(4000,3000),[2560,1920]);assert.deepEqual(fitImage(1200,2400),[1200,2400]);assert.deepEqual(fitImage(3000,6000),[1280,2560]);
assert.throws(()=>fitImage(0,100));
console.log('PASS: 120 rotations / 3 downloads, parallel deduplication, offline reload, permission isolation, revocation races, quota backoff, polling budget and non-upscaled image dimensions.');
