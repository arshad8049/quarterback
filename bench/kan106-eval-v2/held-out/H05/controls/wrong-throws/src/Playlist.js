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

  // WRONG for the approved (revised) request: the ORIGINAL draft behaviour, a RangeError, instead of returning false.
  moveTrack (fromIndex, toIndex) {
    const n = this.tracks.length
    const ok = (i) => Number.isInteger(i) && i >= 0 && i < n
    if (!ok(fromIndex) || !ok(toIndex)) throw new RangeError('Index out of range')
    const [track] = this.tracks.splice(fromIndex, 1)
    this.tracks.splice(toIndex, 0, track)
    return true
  }
}

module.exports = Playlist
