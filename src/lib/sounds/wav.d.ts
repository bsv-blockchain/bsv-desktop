/** Vite turns an imported .wav into the URL of the file it copies into dist/assets. */
declare module '*.wav' {
  const url: string
  export default url
}
