import { deflateRawSync } from 'node:zlib';

// A ZIP archive as Word and PowerPoint write one: deflated parts, a central directory and its end record.
// A part's `method`, `flags` and `size` override what the archive says of it, and `sharing` names an
// earlier part whose bytes it points at, to make hostile archives.
export const officeZip = (parts) => {
  const encoder = new TextEncoder();
  const locals = [];
  const central = [];
  const placed = new Map();
  let offset = 0;
  for (const { name, text, bytes, method = 8, flags = 0, size, sharing } of parts) {
    const nameBytes = encoder.encode(name);
    let part = placed.get(sharing);
    if (!part) {
      const raw = bytes || encoder.encode(text);
      part = { at: offset, data: method === 8 ? deflateRawSync(raw) : raw, size: raw.length, method };
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0);
      local.writeUInt16LE(flags, 6);
      local.writeUInt16LE(method, 8);
      local.writeUInt32LE(part.data.length, 18);
      local.writeUInt32LE(size ?? part.size, 22);
      local.writeUInt16LE(nameBytes.length, 26);
      locals.push(local, nameBytes, part.data);
      placed.set(name, part);
      offset += 30 + nameBytes.length + part.data.length;
    }
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(flags, 8);
    header.writeUInt16LE(part.method, 10);
    header.writeUInt32LE(part.data.length, 20);
    header.writeUInt32LE(size ?? part.size, 24);
    header.writeUInt16LE(nameBytes.length, 28);
    header.writeUInt32LE(part.at, 42);
    central.push(header, nameBytes);
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(parts.length, 8);
  end.writeUInt16LE(parts.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
};

// A Word file whose body is these paragraphs, already escaped as XML; `flags` marks its body part.
export const wordFile = (paragraphs, { flags = 0 } = {}) => officeZip([
  { name: '[Content_Types].xml', text: '<Types/>' },
  {
    name: 'word/document.xml',
    flags,
    text: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs
      .map((paragraph) => `<w:p><w:r><w:t>${paragraph}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`,
  },
]);
