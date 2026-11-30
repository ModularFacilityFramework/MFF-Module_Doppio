// What Linux says about the processes and ports behind a running Doppio (/proc).
// A port is only forwarded to while the process this module started, or one of
// its process group, is the one listening on it: otherwise Doppio's token and
// the user's requests could go to whoever took the port.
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

const allPids = () => fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(Number);

// Every living process of the group led by pgid.
const groupMembers = pgid => allPids().filter(pid => {
  const stat = processStat(pid);
  return stat && stat.pgrp === pgid;
});

// The socket numbers a process holds open.
function socketInodes(pid) {
  const inodes = new Set();
  try {
    for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
      try {
        const match = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
        if (match) inodes.add(match[1]);
      } catch (err) { /* closed meanwhile */ }
    }
  } catch (err) { /* gone, or not ours */ }
  return inodes;
}

function loopbackListeners(port) {
  const wanted = `${LOOPBACK_HEX}:${port.toString(16).toUpperCase().padStart(4, '0')}`;
  return fs.readFileSync('/proc/net/tcp', 'utf8').split('\n').slice(1)
    .map(line => line.trim().split(/\s+/))
    .filter(row => row[1] === wanted && row[3] === LISTEN)
    .map(row => ({ uid: Number(row[7]), inode: row[9] }));
}

// True only when everything listening on 127.0.0.1:port is a socket of the
// process group that pid leads, and belongs to uid.
function groupOwnsPort(pid, port, uid) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return false;
  const listeners = loopbackListeners(port);
  if (!listeners.length || listeners.some(l => l.uid !== uid)) return false;
  let held = socketInodes(pid);
  if (listeners.every(l => held.has(l.inode))) return true;
  held = new Set(groupMembers(pid).flatMap(member => [...socketInodes(member)]));
  return listeners.every(l => held.has(l.inode));
}

// Was this process started by the server that uses runtimeDir? It and its
// children carry that folder in their environment.
function belongsTo(pid, runtimeDir) {
  try {
    return fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`DOPPIO_RUNTIME_DIR=${runtimeDir}`);
  } catch (err) {
    return false; // another account's, or gone
  }
}

// The server's processes outside its own group: the jobs it started, which run
// detached from it.
function detachedProcesses(runtimeDir, serverPid) {
  return allPids().filter(pid => {
    if (pid === process.pid) return false;
    const stat = processStat(pid);
    return !!stat && stat.pgrp !== serverPid && belongsTo(pid, runtimeDir);
  });
}

module.exports = { processStat, groupMembers, groupOwnsPort, belongsTo, detachedProcesses };
