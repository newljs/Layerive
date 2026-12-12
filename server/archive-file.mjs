import { createReadStream, createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createInflateRaw } from 'node:zlib';
import { MAX_ZIP_ENTRIES, MAX_ZIP_ENTRY_BYTES, MAX_ZIP_TOTAL_BYTES } from './zip.mjs';

// Allow for ZIP headers, filenames and deflate overhead in addition to the
// uncompressed payload budget. ZIP64 is outside this application's limits.
export const MAX_ARCHIVE_BYTES = MAX_ZIP_TOTAL_BYTES + 96 * 1024 * 1024;

function broken() {
  return Object.assign(new Error('压缩包格式无效或已损坏'), { status: 400 });
}

function tooLarge() {
  return Object.assign(new Error('压缩包超过大小或条目限制'), { status: 413 });
}

export async function writeArchive(filename, entries) {
  if (entries.length > MAX_ZIP_ENTRIES) throw tooLarge();

  // PNG/JPEG/WebP are already compressed. Store files using data descriptors
  // so each is read once, while still writing its CRC to the directory.
  async function* archive() {
    const directory = [];
    let offset = 0;
    let total = 0;
    for (const entry of entries) {
      const name = Buffer.from(entry.name, 'utf8');
      const length = entry.data?.length ?? (await stat(entry.absolute)).size;
      if (entry.expectedSize != null && length !== entry.expectedSize) throw broken();
      total += length;
      if (!name.length || name.length > 4096 || length > MAX_ZIP_ENTRY_BYTES || total > MAX_ZIP_TOTAL_BYTES) throw tooLarge();
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(0x0808, 6);
      local.writeUInt16LE(name.length, 26);
      yield local;
      yield name;

      let crc = 0;
      let bytes = 0;
      const source = entry.data ? Readable.from([entry.data]) : createReadStream(entry.absolute);
      for await (const chunk of source) {
        bytes += chunk.length;
        if (bytes > length) throw broken();
        crc = crc32(chunk, crc);
        yield chunk;
      }
      if (bytes !== length) throw broken();
      const descriptor = Buffer.alloc(16);
      descriptor.writeUInt32LE(0x08074b50);
      descriptor.writeUInt32LE(crc, 4);
      descriptor.writeUInt32LE(length, 8);
      descriptor.writeUInt32LE(length, 12);
      yield descriptor;

      const record = Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50);
      record.writeUInt16LE(20, 4);
      record.writeUInt16LE(20, 6);
      record.writeUInt16LE(0x0808, 8);
      record.writeUInt32LE(crc, 16);
      record.writeUInt32LE(length, 20);
      record.writeUInt32LE(length, 24);
      record.writeUInt16LE(name.length, 28);
      record.writeUInt32LE(offset, 42);
      directory.push(record, name);
      offset += local.length + name.length + length + descriptor.length;
    }

    yield* directory;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.reduce((sum, part) => sum + part.length, 0), 12);
    end.writeUInt32LE(offset, 16);
    yield end;
  }
  await pipeline(Readable.from(archive()), createWriteStream(filename, { flags: 'wx' }));
}

export async function openArchive(filename) {
  const file = await open(filename, 'r');
  try {
    const size = (await file.stat()).size;
    if (size > MAX_ARCHIVE_BYTES) throw tooLarge();
    async function readAt(offset, length) {
      if (offset < 0 || offset + length > size) throw broken();
      const bytes = Buffer.alloc(length);
      let received = 0;
      while (received < length) {
        const { bytesRead } = await file.read(bytes, received, length - received, offset + received);
        if (!bytesRead) throw broken();
        received += bytesRead;
      }
      return bytes;
    }
    const tailAt = Math.max(0, size - 65557);
    const tail = await readAt(tailAt, size - tailAt);
    let end = tail.length - 22;
    while (end >= 0 && (tail.readUInt32LE(end) !== 0x06054b50 || end + 22 + tail.readUInt16LE(end + 20) !== tail.length)) end--;
    if (end < 0 || tail.readUInt32LE(end + 4) !== 0) throw broken();
    const count = tail.readUInt16LE(end + 10);
    if (count > MAX_ZIP_ENTRIES) throw tooLarge();
    let position = tail.readUInt32LE(end + 16);
    const directoryStart = position;
    const directoryEnd = position + tail.readUInt32LE(end + 12);
    if (directoryEnd !== tailAt + end || tail.readUInt16LE(end + 8) !== count) throw broken();

    const entries = new Map();
    let total = 0;
    for (let i = 0; i < count; i++) {
      const header = await readAt(position, 46);
      if (header.readUInt32LE() !== 0x02014b50) throw broken();
      const flags = header.readUInt16LE(8);
      const method = header.readUInt16LE(10);
      const crc = header.readUInt32LE(16);
      const compressed = header.readUInt32LE(20);
      const length = header.readUInt32LE(24);
      const nameLength = header.readUInt16LE(28);
      const localAt = header.readUInt32LE(42);
      const extra = header.readUInt16LE(30) + header.readUInt16LE(32);
      total += length;
      if (!nameLength || nameLength > 4096 || length > MAX_ZIP_ENTRY_BYTES ||
          compressed > MAX_ZIP_ENTRY_BYTES + 1024 * 1024 || total > MAX_ZIP_TOTAL_BYTES) throw tooLarge();
      if (flags & 1 || ![0, 8].includes(method) || (method === 0 && length !== compressed) ||
          position + 46 + nameLength + extra > directoryEnd) throw broken();
      const nameBytes = await readAt(position + 46, nameLength);
      const name = nameBytes.toString('utf8');
      if (entries.has(name)) throw broken();
      const local = await readAt(localAt, 30);
      const start = localAt + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
      if (local.readUInt32LE() !== 0x04034b50 || local.readUInt16LE(8) !== method ||
          local.readUInt16LE(26) !== nameLength || start + compressed > directoryStart ||
          !(await readAt(localAt + 30, nameLength)).equals(nameBytes)) throw broken();
      entries.set(name, { start, compressed, length, method, crc });
      position += 46 + nameLength + extra;
    }
    if (position !== directoryEnd) throw broken();

    async function readEntry(name, sink) {
      const entry = entries.get(name);
      let bytes = 0;
      let crc = 0;
      const verify = new Transform({
        transform(chunk, _encoding, callback) {
          bytes += chunk.length;
          if (bytes > entry.length) return callback(broken());
          crc = crc32(chunk, crc);
          callback(null, chunk);
        },
        flush(callback) {
          callback(bytes === entry.length && crc === entry.crc ? null : broken());
        },
      });
      const { start, compressed, method } = entry;
      const source = compressed ? createReadStream(filename, { start, end: start + compressed - 1 }) : Readable.from([]);
      try {
        await pipeline(source, ...(method === 8 ? [createInflateRaw()] : []), verify, sink);
      } catch (error) {
        if (error.code?.startsWith('Z_')) throw broken();
        throw error;
      }
    }

    return {
      has: name => entries.has(name),
      keys: () => entries.keys(),
      async text(name, limit) {
        if (!entries.has(name)) return null;
        if (entries.get(name).length > limit) throw tooLarge();
        let text = '';
        await readEntry(name, async stream => {
          stream.setEncoding('utf8');
          for await (const part of stream) text += part;
        });
        return text;
      },
      extract(name, destination) {
        return readEntry(name, createWriteStream(destination, { flags: 'wx' }));
      },
      close: () => file.close(),
    };
  } catch (error) {
    await file.close();
    throw error;
  }
}
