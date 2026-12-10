import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePlaylistFile, matchBilibiliSong, exportPlaylistCsv, exportPlaylistJson } from '../src/playlist-transfer.js'
import { playlistIdFromLink, loadNeteasePlaylist } from '../src/netease.js'

test('reads the verified NetEase exporter CSV, JSON and plain text shapes', () => {
  const csv = '\uFEFFindex,playlist_name,song_name,artist_names,status\r\n1,华语,"雨过,天晴","歌手 A",ok\r\n2,华语,,歌手 B,missing_detail\r\n'
  assert.deepEqual(parsePlaylistFile(csv, '华语.master.csv'), {
    name: '华语', songs: [{ title: '雨过,天晴', artist: '歌手 A' }], skipped: [2], native: false,
  })
  const json = JSON.stringify({ playlist: { name: '华语' }, tracks: [
    { song_name: '阳光下的星星', artist_names: '金海心', status: 'ok' },
  ] })
  assert.equal(parsePlaylistFile(json, 'master.json').songs[0].artist, '金海心')
  assert.deepEqual(parsePlaylistFile('阳光下的星星 - 金海心\n', '华语.plain.txt').songs,
    [{ title: '阳光下的星星', artist: '金海心' }])
})

test('exports migration CSV and exact Bilibili backup without losing quoted titles', () => {
  const playlist = { name: '华语', tracks: [{ bvid: 'BV1BZbSzZEGT', title: '歌,"名"', artist: '歌手', duration: '', cover: 'http://i0.hdslb.com/a.jpg' }] }
  const csv = exportPlaylistCsv(playlist)
  assert.match(csv, /^\uFEFFindex,title,artist,album\r\n1,"歌,""名""",歌手,/)
  const imported = parsePlaylistFile(exportPlaylistJson(playlist), '华语.json')
  assert.equal(imported.native, true)
  assert.equal(imported.songs[0].track.bvid, 'BV1BZbSzZEGT')
  assert.equal(imported.songs[0].track.cover, 'https://i0.hdslb.com/a.jpg')
})

test('accepts only NetEase playlist links and preserves full song order across metadata batches', async () => {
  assert.equal(playlistIdFromLink('https://y.music.163.com/m/playlist?id=18103487587&userid=123'), '18103487587')
  assert.equal(playlistIdFromLink('https://evil.example/playlist?id=18103487587'), null)
  const ids = Array.from({ length: 105 }, (_, i) => ({ id: i + 1 }))
  const calls = []
  const get = async url => {
    calls.push(url)
    if (url.includes('playlist/detail')) return { code: 200, playlist: { name: '华语', trackIds: ids, tracks: [{ id: 1, name: '第一首', artists: [{ name: '歌手' }] }] } }
    const batch = JSON.parse(new URL(url).searchParams.get('ids'))
    return { code: 200, songs: batch.reverse().map(id => ({ id, name: `歌曲${id}`, artists: [{ name: '歌手' }] })) }
  }
  const result = await loadNeteasePlaylist('https://music.163.com/playlist?id=123', { get })
  assert.equal(result.songs.length, 105)
  assert.equal(result.songs[0].title, '第一首')
  assert.equal(result.songs[104].title, '歌曲105')
  assert.equal(calls.length, 3)
})

test('matches only plausible Bilibili music videos', () => {
  const song = { title: '阳光下的星星', artist: '金海心' }
  const tracks = [
    { bvid: 'BV1BZbSzZEGT', title: '阳光下的星星 教学 解说', artist: '金海心' },
    { bvid: 'BV1d4411N7zD', title: '【Hi-Res】阳光下的星星 - 金海心', artist: '音乐馆' },
  ]
  assert.equal(matchBilibiliSong(song, tracks)?.bvid, 'BV1d4411N7zD')
  assert.equal(matchBilibiliSong(song, [{ bvid: 'BV1d4411N7zD', title: '阳光下的星星', artist: '不相关' }]), null)
})
