'use strict'

// A task is { title, priority, flagged, due }:
//   priority  'low' | 'normal' | 'high'
//   flagged   true when the user starred it
//   due       an ISO date string ("YYYY-MM-DD") or null

// Returns a copy of the tasks sorted by title.
function sortTasks (tasks) {
  return [...tasks].sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0))
}

// Is the task due before todayIso?
function isOverdue (task, todayIso) {
  return task.due !== null && task.due < todayIso
}

module.exports = { sortTasks, isOverdue }
