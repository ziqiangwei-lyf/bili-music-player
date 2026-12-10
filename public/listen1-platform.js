/* Platform bridge only. Search/provider and player live in vendor/listen1 unchanged. */
// Some Android WebViews omit Media Session; keep the unmodified player operational.
if (!navigator.mediaSession) {
  Object.defineProperty(navigator, 'mediaSession', { value: {
    setActionHandler() {}, setPositionState() {}, playbackState: 'none', metadata: null,
  } });
}
if (!window.MediaMetadata) window.MediaMetadata = class { constructor(data) { Object.assign(this, data); } };
function getParameterByName(name, url) { return new URL(url, location.href).searchParams.get(name); }
function cookieSet(_cookie, callback) { callback(); }
const axios = { get: url => window.listen1Api(url) };
const MediaService = { bootstrapTrack: (track, success, failure) => window.listen1Bootstrap(track, success, failure) };
function playerSendMessage(_mode, message) {
  window.dispatchEvent(new CustomEvent('listen1-player', { detail: message }));
}
window.listen1Bilibili = bilibili;
