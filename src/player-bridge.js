(() => {
  if (location.origin !== 'https://player.bilibili.com' || location.pathname !== '/player.html' ||
      parent === window || parent !== top) return;

  const parentOrigins = new Set(['http://127.0.0.1:5173', 'http://tauri.localhost', 'https://tauri.localhost']);
  const bvid = new URLSearchParams(location.search).get('bvid');
  if (!/^BV[a-zA-Z0-9]{10}$/.test(bvid || '')) return;
  let session;

  function send(payload) {
    if (!session) return;
    parent.postMessage({ source: 'bili-music-media', bvid, generation: session.generation, ...payload }, session.origin);
  }

  function report() {
    const video = document.querySelector('video');
    send({
      kind: 'state',
      currentTime: video?.currentTime || 0,
      duration: Number.isFinite(video?.duration) ? video.duration : null,
      paused: video?.paused ?? true,
      ended: video?.ended ?? false,
      volume: video?.volume ?? 1,
      muted: video?.muted ?? false,
      ready: (video?.readyState ?? 0) >= HTMLMediaElement.HAVE_METADATA,
      mediaError: video?.error?.code ?? null,
    });
  }

  for (const event of ['loadedmetadata', 'playing', 'pause', 'timeupdate', 'ended', 'volumechange', 'error']) {
    document.addEventListener(event, ({ target }) => {
      if (target instanceof HTMLVideoElement) report();
    }, true);
  }

  addEventListener('message', async (event) => {
    const message = event.data;
    if (event.source !== parent || !parentOrigins.has(event.origin) ||
        message?.source !== 'bili-music-player' || message.bvid !== bvid ||
        !Number.isSafeInteger(message.generation) || message.generation < 0) return;

    if (message.kind === 'hello') {
      session = { origin: event.origin, generation: message.generation };
      report();
      return;
    }
    if (session?.origin !== event.origin || session.generation !== message.generation) return;

    const video = document.querySelector('video');
    if (!video) return;
    try {
      switch (message.kind) {
        case 'play':
          await video.play();
          break;
        case 'pause':
          video.pause();
          break;
        case 'seek':
          if (Number.isFinite(message.value) && Number.isFinite(video.duration)) {
            video.currentTime = Math.min(Math.max(message.value, 0), video.duration);
          }
          break;
        case 'volume':
          if (Number.isFinite(message.value)) video.volume = Math.min(Math.max(message.value, 0), 1);
          break;
        default:
          return;
      }
    } catch {
      send({ kind: 'error', control: message.kind });
    }
  });
})();
