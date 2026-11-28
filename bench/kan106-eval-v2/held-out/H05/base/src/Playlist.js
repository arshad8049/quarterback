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
}

module.exports = Playlist
