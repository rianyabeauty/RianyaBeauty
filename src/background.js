'use strict';
/* Work that finishes after the response is sent: emails, Meta events, analytics, scheduled jobs.
   On Vercel the function can be stopped as soon as the response is sent, so each task is
   handed to waitUntil, which keeps the function running until the task has finished.
   Anywhere else (npm start) waitUntil does nothing and the task just runs. */
let waitUntil = null;
try { ({ waitUntil } = require('@vercel/functions')); } catch (e) { }

function later(task, label) {
  const p = Promise.resolve().then(task).catch(e => console.error((label || 'Background task') + ' failed:', e && e.message));
  if (waitUntil) { try { waitUntil(p); } catch (e) { } }
  return p;
}

module.exports = { later };
