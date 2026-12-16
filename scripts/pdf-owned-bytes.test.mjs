import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parse106jPdf} from '../server/pdf-106j.mjs';
import {small106jPdf} from '../tests/fixtures/report106j.mjs';

test('106J : upload, sous-buffer et relecture disque donnent les mêmes indicateurs', async () => {
  const bytes = small106jPdf('17 septembre 2026', '0058');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'stef-v2-pdf-bytes-'));
  try {
    const allocated = Buffer.alloc(bytes.length + 127);
    bytes.copy(allocated, 53);
    const subarray = allocated.subarray(53, 53 + bytes.length);
    const filename = path.join(directory, 'synthetic.pdf');
    await fs.writeFile(filename, bytes);
    const first = await parse106jPdf(bytes, 'synthetic.pdf');
    assert.equal(first.agencyCode, '0058');
    assert.equal(first.punctuality.arrivalPunctuality, 81);
    for (const input of [subarray, await fs.readFile(filename), await fs.readFile(filename)]) {
      assert.deepEqual(await parse106jPdf(input, 'synthetic.pdf'), first);
    }
  } finally { await fs.rm(directory, {recursive:true,force:true}); }
});
