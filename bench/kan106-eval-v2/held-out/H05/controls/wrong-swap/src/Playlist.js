'use strict'

class Playlist {
  constructor () {
    this.tracks = []
  }

  add (title) {
    this.tracks.push(title)
    return this
  }

  remove (title) {
    this.tracks = this.tracks.filter((t) => t !== title)
  }

  list () {
    return [...this.tracks]
  }

  // WRONG: swaps the two tracks instead of moving one and shifting the others.
  moveTrack (fromIndex, toIndex) {
    const n = this.tracks.length
    const ok = (i) => Number.isInteger(i) && i >= 0 && i < n
    if (!ok(fromIndex) || !ok(toIndex)) return false
    const t = this.tracks[fromIndex]
    this.tracks[fromIndex] = this.tracks[toIndex]
    this.tracks[toIndex] = t
    return true
  }
}

module.exports = Playlist
