// Some WebViews deliver the media element's end event while Howler's timer is
// suspended. Let Howler advance first, then recover only if that audio is still ended.
export function installContinuousPlayback(player, events = window, documentEvents = document) {
  let node, howl, pending
  const reconcile = (engineEnded = false) => {
    clearTimeout(pending)
    const endedNode = node
    const endedHowl = howl
    if (!endedNode || (!endedNode.ended && engineEnded !== true)) return
    pending = setTimeout(() => {
      if (node !== endedNode || player.currentHowl?._sounds?.[0]?._node !== endedNode || (!endedNode.ended && (engineEnded !== true || endedHowl?.playing()))) return
      if (player.loop_mode === 1) player.play()
      else player.skip(player.loop_mode === 2 ? 'random' : 'next')
    }, 0)
  }
  const onHowlEnd = () => reconcile(true)
  const bind = event => {
    if (event?.detail?.type === 'BG_PLAYER:LOAD') {
      const audio = player.currentAudio
      if (audio?.howl?.state() === 'unloaded') {
        audio.howl = null
        delete player._media_uri_list[audio.id]
      }
    }
    const next = player.currentHowl?._sounds?.[0]?._node
    if (node !== next || howl !== player.currentHowl) {
      clearTimeout(pending)
      node?.removeEventListener?.('ended', reconcile)
      node?.removeEventListener?.('timeupdate', reconcile)
      howl?.off?.('end', onHowlEnd)
      howl = player.currentHowl
      howl?.on?.('end', onHowlEnd)
      node = next
      node?.addEventListener?.('ended', reconcile)
      node?.addEventListener?.('timeupdate', reconcile)
    }
    reconcile()
  }
  const resume = () => { if (!documentEvents.hidden) bind() }
  events.addEventListener('listen1-player', bind)
  documentEvents.addEventListener('visibilitychange', resume)
  bind()
  return () => {
    clearTimeout(pending)
    node?.removeEventListener?.('ended', reconcile)
    node?.removeEventListener?.('timeupdate', reconcile)
    howl?.off?.('end', onHowlEnd)
    events.removeEventListener('listen1-player', bind)
    documentEvents.removeEventListener('visibilitychange', resume)
  }
}
