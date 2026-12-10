let converter
let loading

export const hasJapaneseLyrics = entry => /[\u3040-\u30ff]/u.test(
  entry?.plain || entry?.lines?.map(line => line.text).join('') || ''
)

export async function prepareSimplifiedLyrics() {
  loading ??= import('opencc-js/t2cn').then(({ default: OpenCC }) => {
    converter = OpenCC.Converter({ from: 'tw', to: 'cn' })
  }).catch(() => { converter = text => text })
  await loading
}

export const simplifiedLyricsReady = () => !!converter
export const displayLyricText = (text, preserveJapanese = false) => preserveJapanese ? text : converter?.(text) ?? text
