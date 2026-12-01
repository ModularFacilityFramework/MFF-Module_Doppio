// What the backend can see of a running Doppio, which runs as another account:
// /proc/<pid>/stat and /proc/net/tcp are readable by everyone. A port is only
// forwarded to while the process the launcher started is there and the very
// socket it found Doppio listening on is still the one listening: otherwise
// Doppio's token and the user's requests could go to whoever took the port.
const fs = require('fs');

const LOOPBACK_HEX = '0100007F'; // 127.0.0.1 as /proc/net/tcp writes it
const LISTEN = '0A';

// { pgrp, startTime } of a living process, or null. startTime tells a process
// apart from a later one given the same pid.
function processStat(pid) {
  try {
    const text = fs.readFileSync(`/proc/${Number(pid)}/stat`, 'utf8');
    // Fields after "pid (name)"; the name may itself hold spaces and brackets.
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ');
    if (fields[0] === 'Z' || fields[0] === 'X') return null;
    return { pgrp: Number(fields[2]), startTime: fields[19] };
  } catch (err) {
    return null;
  }
}

// Is any process of the group led by pgid alive?
const groupAlive = pgid => fs.readdirSync('/proc').some(name => {
  if (!/^\d+$/.test(name)) return false;
  const stat = processStat(name);
  return !!stat && stat.pgrp === Number(pgid);
});

function loopbackListeners(port) {
  const wanted = `${LOOPBACK_HEX}:${port.toString(16).toUpperCase().padStart(4, '0')}`;
  return fs.readFileSync('/proc/net/tcp', 'utf8').split('\n').slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(row => row[1] === wanted && row[3] === LISTEN)
    .map(row => ({ uid: Number(row[7]), inode: row[9] }));
}

// True only when the one thing listening on 127.0.0.1:port is that socket, of
// that account.
function stillListening(port, uid, inode) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !inode) return false;
  const listeners = loopbackListeners(port);
  return listeners.length === 1 && listeners[0].uid === Number(uid) && listeners[0].inode === String(inode);
}

module.exports = { processStat, groupAlive, stillListening };
