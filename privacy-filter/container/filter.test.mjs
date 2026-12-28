import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { find, locate, OVERLAP, people, PIECE, pieces, placed } from './find.mjs';
import { createFilterServer } from './server.mjs';

const model = (...spans) => async () => spans.map(([label, text]) => ({ label, text }));

test('pieces cover the whole text and overlap', () => {
  const text = Array.from({ length: PIECE * 3 }, (_, i) => String.fromCharCode(97 + (i % 26))).join('');
  const cut = pieces(text);
  assert.ok(cut.every((piece) => piece.length <= PIECE));
  assert.equal(cut[0] + cut.slice(1).map((piece) => piece.slice(OVERLAP)).join(''), text);
});

test('what a model printed is turned back into the words it read', () => {
  assert.equal(locate("ask Helen O'Connor today", "Helen O ' Connor").text, "Helen O'Connor");
  assert.equal(locate('refund Mr. Kowalski now', 'Kow').text, 'Kowalski');
  assert.equal(locate('ask Nguyễn Văn Minh', 'Nguyen Van').text, 'Nguyễn Văn');
  assert.equal(locate('Fatima Al-Sayed', 'Al - Sayed').text, 'Al-Sayed');
  assert.equal(locate('plan with Mei-Ling', 'Mei').text, 'Mei-Ling');
  assert.equal(locate('nobody here', 'Grace'), null);
});

test('a second mention is found after the first', () => {
  const first = locate('Marking for Mark', 'Mark');
  assert.equal(first.text, 'Marking');
  assert.equal(locate('Marking for Mark', 'Mark', first.end).text, 'Mark');
});

test('word pieces become whole names, whatever sits between them', () => {
  const token = (word, entity = 'O', score = 0.99) => ({ word, entity, score });
  assert.deepEqual(people('Pay Pedro Alvarez-Cruz, ok', [
    token('Pay'), token('Pedro', 'B-PER'), token('Alvarez', 'I-PER'), token('-'), token('Cruz', 'I-PER'), token(','), token('ok'),
  ]), ['Pedro', 'Alvarez-Cruz']);
  assert.deepEqual(people('ask Nguyễn', [token('ask'), token('Ng', 'B-PER'), token('##uy'), token('##ễ', 'I-PER', 0.4), token('##n', 'B-PER', 0.63)]), ['Nguyễn']);
  assert.deepEqual(people('漢字 Ana', [token('[UNK]'), token('Ana', 'B-PER')]), ['Ana']);
  assert.deepEqual(people('Kubernetes', [token('Ku', 'B-PER', 0.4), token('##bernetes')]), []);
});

test('both models count, and the same find is listed once', async () => {
  const load = async () => [model(['private_person', 'Ada Park']), model(['private_person', 'Ada Park'], ['secret', 'k9'])];
  assert.deepEqual(await find(['Ada Park has k9'], load), [
    { label: 'private_person', text: 'Ada Park' },
    { label: 'secret', text: 'k9' },
  ]);
});

test('a name that cannot be placed fails the request, and the next one still runs', async () => {
  assert.throws(() => placed('nobody', [{ label: 'private_person', word: 'Grace' }]));
  await assert.rejects(find(['nobody'], async () => [async (text) => placed(text, [{ label: 'private_person', word: 'Grace' }])]));
  assert.deepEqual(await find(['x'], async () => [model()]), []);
});

test('answers over HTTP, reports readiness and rejects bad input', async () => {
  let finish;
  const loading = new Promise((resolve) => { finish = resolve; });
  const server = createFilterServer(() => loading).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/health`)).status, 503);
  finish([model(['secret', 'k9'])]);
  await loading;
  assert.equal((await fetch(`${base}/health`)).status, 200);
  const post = (body) => fetch(`${base}/v1/find`, { method: 'POST', body });
  assert.deepEqual(await (await post('{"texts":["k9"]}')).json(), { spans: [{ label: 'secret', text: 'k9' }] });
  assert.equal((await post('{"texts":[1]}')).status, 400);
  assert.equal((await post('nope')).status, 400);
  server.close();
});
