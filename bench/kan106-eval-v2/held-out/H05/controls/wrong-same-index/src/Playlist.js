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

  // Moves one track to a new position; the others shift along. Out of range: false, unchanged.
  moveTrack (fromIndex, toIndex) {
    const n = this.tracks.length
    const ok = (i) => Number.isInteger(i) && i >= 0 && i < n
    if (!ok(fromIndex) || !ok(toIndex)) return false
    if (fromIndex === toIndex) return false   // WRONG: a valid same-index move is refused
    const [track] = this.tracks.splice(fromIndex, 1)
    this.tracks.splice(toIndex, 0, track)
    return true
  }
}

module.exports = Playlist
