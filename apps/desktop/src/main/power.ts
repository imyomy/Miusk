import { powerSaveBlocker } from 'electron'

let blocker: number | undefined

export function syncPower(isPlaying: boolean, preventSleepWhilePlaying: boolean) {
  if (isPlaying && preventSleepWhilePlaying) {
    blocker ??= powerSaveBlocker.start('prevent-app-suspension')
  } else if (blocker !== undefined) {
    powerSaveBlocker.stop(blocker)
    blocker = undefined
  }
}
