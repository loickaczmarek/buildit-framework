'use strict';

// Minimal read-only tar reader for untrusted archives. It only parses: nothing
// is written or executed here. Handles ustar (with the prefix field), pax
// extended headers (per-entry "x" and global "g", where `git archive` stores the
// commit id) and GNU long names ("L"). Links and special files are reported with
// their type so the caller decides.

const BLOCK = 512;
const TYPES = { 0: 'file', '\0': 'file', 5: 'dir', 1: 'hardlink', 2: 'symlink' };

const text = (buf) => buf.toString('utf8').replace(/\0.*$/s, '');

function octal(buf) {
  if (buf[0] & 0x80) throw new Error('unsupported tar size encoding');
  const value = parseInt(text(buf).trim() || '0', 8);
  if (Number.isNaN(value)) throw new Error('invalid number in tar header');
  return value;
}

function checksumOk(header) {
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 0x20 : header[i];
  return sum === parseInt(text(header.subarray(148, 156)).trim(), 8);
}

// Pax records are "<length> <key>=<value>\n", where length counts the whole record in bytes.
function parsePax(data) {
  const records = {};
  let pos = 0;
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos);
    const length = parseInt(data.toString('latin1', pos, space), 10);
    if (space < 0 || !(length > 0) || pos + length > data.length) throw new Error('invalid pax header');
    const record = data.toString('utf8', space + 1, pos + length - 1);
    const eq = record.indexOf('=');
    records[record.slice(0, eq)] = record.slice(eq + 1);
    pos += length;
  }
  return records;
}

function parseTar(buf) {
  const entries = [];
  let commitId = null;
  let pax = {};
  let longName = null;
  let offset = 0;
  for (;;) {
    if (offset + BLOCK > buf.length) throw new Error('truncated tar archive');
    const header = buf.subarray(offset, offset + BLOCK);
    if (header.every((byte) => byte === 0)) break;
    if (!checksumOk(header)) throw new Error('invalid tar header checksum');

    const size = octal(header.subarray(124, 136));
    const start = offset + BLOCK;
    if (start + size > buf.length) throw new Error('truncated tar archive');
    const data = buf.subarray(start, start + size);
    offset = start + Math.ceil(size / BLOCK) * BLOCK;

    const flag = String.fromCharCode(header[156]);
    if (flag === 'g') { commitId = parsePax(data).comment || commitId; continue; }
    if (flag === 'x') { pax = parsePax(data); continue; }
    if (flag === 'L') { longName = text(data); continue; }

    let name = text(header.subarray(0, 100));
    const prefix = text(header.subarray(345, 500));
    if (header.toString('latin1', 257, 263) === 'ustar\0' && prefix) name = `${prefix}/${name}`;
    const entryPath = (pax.path || longName || name).replace(/\/+$/, '');
    entries.push({ path: entryPath, type: TYPES[flag] || 'special', mode: octal(header.subarray(100, 108)), data });
    pax = {};
    longName = null;
  }
  return { commitId, entries };
}

module.exports = { parseTar };
