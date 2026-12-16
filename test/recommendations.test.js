import test from 'node:test'
import assert from 'node:assert/strict'
import { recommendationSeeds, librarySignature, filterRecommendations, recommendationBatch, categoryBatch } from '../src/recommendations.js'
import { playCount, popularRecommendations, formatPlayCount } from '../src/recommendations.js'
const track=(n,title,extra={})=>({bvid:'BV'+String(n).padStart(10,'0'),title,artist:'音乐作者'+n,...extra})
const favorite=track(1,'《晴天》-周杰伦'), inList=track(2,'《千本桜》-初音ミク'), recent=track(3,'《稻香》-周杰伦')
const library={favorites:[favorite],playlists:[{name:'私人歌单',tracks:[inList]}],history:[recent]}
test('normalizes Bilibili view counts, excludes unknown/low views and ranks popular videos first',()=>{
 assert.equal(playCount('1,200,000'),1200000);assert.equal(playCount('12.3万'),123000);assert.equal(playCount('1.2亿'),120000000)
 assert.equal(playCount('unknown'),0);assert.equal(playCount(-1),0)
 const candidates=[track(1,'low',{plays:99999}),track(2,'boundary',{plays:100000}),track(3,'high',{plays:'200万'}),track(4,'unknown')]
 assert.deepEqual(popularRecommendations(candidates).map(t=>t.bvid),[track(3,'').bvid,track(2,'').bvid])
 assert.equal(candidates[0].title,'low');assert.equal(formatPlayCount(1250000),'125万')
})
test('category discovery fetches another page when compilations or seen songs exhaust candidates', async () => {
 const calls=[], partial=[]
 const empty={favorites:[],playlists:[],history:[]}
 const result=await categoryBatch('日语',0,async(_q,page)=>{
  calls.push(page)
  return page===1?[track(100,'音乐合集',{seconds:3600})]:Array.from({length:12},(_,i)=>track(110+i,`《新歌${i}》`))
 },tracks=>filterRecommendations(tracks,empty),{onPartial:tracks=>partial.push(tracks.length)})
 assert.deepEqual(calls,[1,2]); assert.equal(result.nextPage,2)
 assert.deepEqual(partial,[1,13]); assert.equal(filterRecommendations(result.tracks,empty).length,12)
 const controller=new AbortController(); let requested=0
 await assert.rejects(categoryBatch('欧美',0,async()=>{requested++;controller.abort();return []},t=>t,{signal:controller.signal}),/Aborted/)
 assert.equal(requested,1)
})
test('category discovery can preload three future pages instead of stopping after the first twelve', async () => {
 const calls=[]
 const result=await categoryBatch('欧美',0,async(_query,page)=>{
  calls.push(page)
  return Array.from({length:12},(_,i)=>track(page*100+i,`《Song ${page*100+i}》`))
 },tracks=>tracks,{minimum:36})
 assert.deepEqual(calls,[1,2,3]);assert.equal(result.tracks.length,36);assert.equal(result.nextPage,3)
})
test('cached batches exclude both video IDs and alternate recordings on consecutive pages',()=>{
 const empty={favorites:[],playlists:[],history:[]}
 const first=Array.from({length:12},(_,i)=>track(300+i,`《Song ${i}》`))
 const pool=[...first,track(400,'《Song 0》现场版'),...Array.from({length:36},(_,i)=>track(500+i,`《Song ${i+12}》`))]
 const second=filterRecommendations(pool,empty,{},160,first).slice(0,12)
 const third=filterRecommendations(pool,empty,{},160,[...first,...second]).slice(0,12)
 assert.equal(second.length,12);assert.equal(third.length,12)
 assert.equal(new Set([...first,...second,...third].map(t=>t.title.match(/《(.*?)》/)[1])).size,36)
})
test('uses all three library sources and rotates the seed pool without sending playlist names',()=>{
 const seeds=recommendationSeeds(library)
 assert.deepEqual(seeds.map(seed=>seed.reason),['收藏','歌单','最近播放'])
 assert.equal(recommendationSeeds({...library,favorites:[favorite,inList]}).find(seed=>seed.track.bvid===inList.bvid).weight,8)
 assert.ok(!librarySignature(library).includes('私人歌单'))
 assert.equal(recommendationSeeds({favorites:[],playlists:[],history:[]}).length,0)
})
test('filters library tracks, alternate copies, unrelated videos and repeated songs while keeping different songs',()=>{
 const candidates=[favorite,track(4,'【4K修复】周杰伦 - 晴天MV 2160P修复版'),track(5,'《千本桜》翻唱'),track(6,'《花海》-周杰伦'),track(7,'《花海》无损音质'),track(8,'晴天之外'),track(9,'游戏直播',{category:'网络游戏'}),track(10,'音乐教程'),track(11,'音乐合集',{seconds:7200}),track(12,'《青花瓷》-周杰伦')]
 assert.deepEqual(filterRecommendations(candidates,library).map(t=>t.bvid),[6,8,12].map(n=>track(n,'').bvid))
 const reversed={favorites:[track(30,'周杰伦 - 晴天')],playlists:[],history:[]}
 assert.equal(filterRecommendations([track(31,'晴天 - 周杰伦')],reversed).length,0)
})
test('isolates background cancellation and never starts the next request after foreground interruption',async()=>{
 const controller=new AbortController();let calls=0
 const pending=recommendationBatch(recommendationSeeds(library),async(_id,{signal})=>{calls++;return new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}))},{signal:controller.signal})
 controller.abort(); await assert.rejects(pending,/cancelled/); assert.equal(calls,1)
})
test('loads serially, interleaves sources and preserves partial results after one source fails',async()=>{
 let active=0,max=0,updates=0
 const result=await recommendationBatch(recommendationSeeds(library),async(id)=>{active++;max=Math.max(max,active);await Promise.resolve();active--;if(id===inList.bvid)throw new Error('offline');return [track(Number(id.slice(2))+20,'new')]},{onPartial:()=>updates++})
 assert.equal(max,1);assert.equal(result.failed,1);assert.equal(updates,2)
 assert.deepEqual(result.tracks.map(t=>t.recommendation.source),['收藏','最近播放'])
})

test('recently shown songs and alternate versions stay excluded across refreshes',()=>{
 const shown=track(70,'《花海》-周杰伦')
 const candidates=[shown,track(71,'《花海》现场版'),track(72,'《夜曲》-周杰伦')]
 assert.deepEqual(filterRecommendations(candidates,{favorites:[],playlists:[],history:[]},{},160,[shown]).map(t=>t.bvid),[track(72,'').bvid])
 const one=track(80,'周杰伦 - 夜曲 Live')
 assert.equal(filterRecommendations([track(81,'周杰伦 - 夜曲 Cover')],{favorites:[],playlists:[],history:[]},{},160,[one]).length,0)
})
test('short compilation clips are excluded alongside long playlists',()=>{
 const candidates=[track(200,'2026热歌推荐（一）（高潮版）',{seconds:120}),track(201,'抖音热歌片段',{seconds:60}),track(202,'《抓住我》完整版',{seconds:220})]
 assert.deepEqual(filterRecommendations(candidates,{favorites:[],playlists:[],history:[]}).map(t=>t.bvid),[track(202,'').bvid])
})
test('recommendation exposure history is bounded and expires without erasing recent exclusions',async()=>{
 const {recentRecommendationTracks,recommendationCategories}=await import('../src/recommendations.js')
 const now=Date.now(),expired={track:track(90,'expired'),at:now-15*86400000},fresh={track:track(91,'new'),at:now}
 assert.deepEqual(recentRecommendationTracks([expired,fresh],now),[fresh])
 assert.equal(recentRecommendationTracks(Array.from({length:700},(_,i)=>({track:track(100+i,'new'),at:now})),now).length,600)
 assert.equal(Object.keys(recommendationCategories).length,6)
})

test('category query rotation continues past an empty query and resumes the right page', async () => {
 const { categoryBatch } = await import('../src/recommendations.js')
 const calls = []
 const result = await categoryBatch(['华语 MV', '华语 经典', '华语 歌曲'], 0, async (query,page) => {
  calls.push([query,page])
  return query.includes('MV') ? [] : [track(calls.length + 500, '《独立歌曲' + calls.length + '》')]
 }, tracks => tracks, { minimum: 36 })
 assert.deepEqual(calls, [['华语 MV',1],['华语 经典',1],['华语 歌曲',1]])
 assert.equal(result.nextPage,3)
 calls.length = 0
 await categoryBatch(['华语 MV','华语 经典','华语 歌曲'],result.nextPage,async(q,p)=>{calls.push([q,p]);return []},x=>x)
 assert.equal(calls[0][1],2)
})
test('category filtering rejects stories and short multi-song lists while retaining complete singles', () => {
 const candidates = [
  track(600,'你可能不认识TeddyLoid，但你一定听过他的歌'),
  track(601,'2022年即将爆火的八首古风歌曲'),
  track(602,'周杰伦仅用10分钟为张韶涵创作《亲爱的，那不是爱情》'),
  track(603,'十大网红成名曲你都知道吗'),
  track(604,'《青鸟》完整现场',{category:'音乐现场'}),
  track(605,'《歌曲》解读',{category:'乐评盘点'}),
 ]
 assert.deepEqual(filterRecommendations(candidates,{favorites:[],playlists:[],history:[]}).map(x=>x.bvid),[track(604,'').bvid])
})
