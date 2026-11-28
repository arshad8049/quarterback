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

  // WRONG: no range check (splice accepts negative and past-the-end indices).
  moveTrack (fromIndex, toIndex) {
    const [track] = this.tracks.splice(fromIndex, 1)
    this.tracks.splice(toIndex, 0, track)
    return true
  }
}

module.exports = Playlist
