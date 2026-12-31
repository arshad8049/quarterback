const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const html = readFileSync(join(__dirname,'index.html'),'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
function app(fetch, opts={}) {
  const elements = new Map(), exported = [], confirms = [];
  const document = {getElementById(id) {
    if (!elements.has(id)) elements.set(id, {style:{}, querySelectorAll(){return []}, setCustomValidity(){}, reportValidity(){}, focus(){}, setAttribute(){}, value:'', close(){this.open=false}, showModal(){this.open=true}});
    return elements.get(id);
  }, createElement(){return {click(){}}}};
  const URL = {createObjectURL(blob){exported.push(blob);return 'blob:x'}, revokeObjectURL(){}};
  const confirm = message => {confirms.push(message); return opts.confirm ?? true};
  const api = vm.runInNewContext(script + '\n;({$,create,parsePatch,fromGitHub,compareFiles,exampleData,summary,get review(){return review}})',
    {window:{scrollTo(){}},document,TextEncoder,AbortSignal,fetch,confirm,crypto:globalThis.crypto,Blob,URL,setTimeout(){}});
  api.exported = exported; api.confirms = confirms; api.opts = opts;
  api.exportText = async () => { await api.$('export').onclick(); return exported.at(-1).text(); };
  return api;
}
// Fill the modal and submit it, as a person would: open, pick a source, type the brief, press the button.
async function submit(api, source, {diff='', url='', goal='Do the thing', req='one', scope='', tests=false}={}) {
  const {$} = api;
  $('start').onclick(); $(source).onclick();
  $('goal').value=goal; $('req').value=req; $('scope').value=scope; $('tests').checked=tests;
  $('diff').value=diff; $('url').value=url;
  await $('newReview').onsubmit({preventDefault(){}});
}
test('example is the archived patch, separate from human review',()=>{
  const {exampleData,summary,$}=app();
  assert.equal(createHash('sha256').update(exampleData.diff).digest('hex'),'021328960d9d5b7c6fca0377ebbdeba04fbf1e14ee1bb98011ee05a78acf87ea');
  assert.equal(summary().open,3);
  assert.match($('view').innerHTML,/CHK-2/);
});
test('paste a change, flag scope and tests, escape content, invalidate edited evidence', async()=>{
  const {$,exampleData,summary}=app();
  $('start').onclick(); $('local').onclick();
  $('goal').value='<img onerror=alert(1)>'; $('req').value='one\ntwo';
  $('scope').value='lib/'; $('diff').value=exampleData.diff; $('tests').checked=true;
  await $('newReview').onsubmit({preventDefault(){}});
  assert.equal(summary().open,2);
  assert.match($('view').innerHTML,/Outside allowed paths/);
  assert.match($('view').innerHTML,/No additions/);
  assert.doesNotMatch($('view').innerHTML,/<img/);
  assert.doesNotMatch($('view').innerHTML,/CHK-2/);
  $('note0').value='see line 8'; $('note0').oninput();
  $('state0').value='Supported'; $('state0').onchange();assert.equal(summary().open,1);
  $('note0').oninput();assert.equal(summary().open,2);
});
test('reject incomplete, renamed, binary and malformed input',()=>{
  const {exampleData,parsePatch}=app();
  for(const d of ['',exampleData.diff.split('\n').slice(0,-3).join('\n'),exampleData.diff.replace('+++ b/src','+++ b/lib'),'diff --git a/f b/f\nBinary files differ'])
    assert.throws(()=>parsePatch(d));
});
test('compare file contents, additions and deletions without a repository',()=>{
  const {compareFiles,parsePatch}=app();
  const [f]=parsePatch(compareFiles('lib/x.py','x\ny\nz\n','x\nnew\nz\n'));
  assert.equal(f.minus,1);assert.equal(f.plus,1);
  assert.equal(parsePatch(compareFiles('x','','added'))[0].plus,1);
  assert.equal(parsePatch(compareFiles('x','removed',''))[0].deleted,true);
  assert.throws(()=>compareFiles('x','x','x'));
});
test('public PR import rejects drift, private hosts and truncation',async()=>{
  let calls=0,drift=false,files=1;
  const api=app(async(url,opt)=>{
    assert.equal(opt.credentials,'omit');assert.equal(opt.redirect,'error');
    assert.equal(url,'https://api.github.com/repos/a/b/pulls/2');
    const i=calls++;
    return {ok:true,headers:new Headers(),text:async()=>i%3===1?api.exampleData.diff:JSON.stringify({base:{sha:'a'},head:{sha:drift?String(i):'b'},changed_files:files,additions:2,deletions:1})};
  });
  const url='https://github.com/a/b/pull/2';
  await assert.rejects(api.fromGitHub('https://other.example/a/b/pull/2'));assert.equal(calls,0);
  assert.equal((await api.fromGitHub(url)).diff,api.exampleData.diff);
  drift=true;await assert.rejects(api.fromGitHub(url));drift=false;files=2;await assert.rejects(api.fromGitHub(url));
});
test('added disabled tests produce a warning and cannot mark behavior verified',()=>{
  const api=app();
  const diff=api.compareFiles('cart.test.js','','test.skip("cart", () => {});');
  const review=api.create({diff,scope:['cart.test.js'],criteria:[{title:'restores total'}],tests:true});
  assert.match(review.flags[0],/disabled/);
  assert.equal(review.items[0].state,'Open');
});
test('pure deletion is flagged even in scope',()=>{
  const api=app();
  const review=api.create({diff:api.compareFiles('a.py','abc',''),scope:['a.py'],criteria:[]});
  assert.match(review.flags[0],/deleted/);
});

// ── KAN-133 ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('KAN-133 CI discovers these desk tests: the unit job runs npm run test:review, which runs this file; test:ci (Gate 1 suite) unchanged', () => {
  const root = join(__dirname, '..');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['test:review'] || '', /--test\b.*\breview\/review\.test\.cjs\b/);
  assert.match(pkg.scripts['test:review'], /--require[ =]\.?\/?test\/helpers\/preload-offline\.js/, 'runs offline like the unit suite');
  assert.equal(pkg.scripts['test:ci'], 'node --require ./test/helpers/preload-offline.js --test --test-reporter=spec --test-reporter-destination=stdout --test-reporter=tap --test-reporter-destination=unit.tap test/unit/*.test.js');
  const ci = readFileSync(join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  const unit = ci.split(/\n  (?=[\w-]+:\n)/).find(j => j.startsWith('unit:'));
  assert.match(unit, /- name: Unit tests\n        run: npm run test:ci\n/);
  assert.match(unit, /run: npm run test:review\n/, 'the unit job (Node 20/22/24) runs the desk tests');
});

test('KAN-133 review notes are multi-line and the export keeps their line breaks', async () => {
  const api = app();
  assert.match(api.$('view').innerHTML, /<textarea id="note0"/);
  assert.doesNotMatch(api.$('view').innerHTML, /<input id="note\d/);
  const note = 'ran formatDuration(30000)\ngot "30s"\n\nalso tried 59999 -> "59s"';
  api.$('note0').value = note; api.$('note0').oninput();
  api.$('state0').value = 'Supported'; api.$('state0').onchange();
  assert.equal(api.review.items[0].note, note);
  const text = await api.exportText();
  assert.ok(text.includes('Supported | ' + api.exampleData.criteria[0].title), text);
  assert.ok(text.includes(note), 'the note appears with every line break intact');
});

test('KAN-133 counts pluralise: flags, gaps and test-like paths', async () => {
  const api = app();
  const {$} = api;
  assert.match($('view').innerHTML, />0 flags</);
  const one = api.compareFiles('lib/a.test.js', '', 'x');
  await submit(api, 'local', {diff: one, scope: 'src/', req: 'first\nsecond'});
  assert.equal(api.review.flags.length, 1);
  assert.match($('view').innerHTML, />1 flag</);
  assert.match($('view').innerHTML, /1 path with a test-like name has added lines\./);
  assert.equal($('count').textContent, '2 open · 0 gaps');
  $('note0').value = 'missing'; $('note0').oninput(); $('state0').value = 'Gap'; $('state0').onchange();
  assert.equal($('count').textContent, '1 open · 1 gap');
  $('note1').value = 'missing too'; $('note1').oninput(); $('state1').value = 'Gap'; $('state1').onchange();
  assert.equal($('count').textContent, '0 open · 2 gaps');
  await submit(api, 'local', {diff: one + api.compareFiles('lib/b.test.js', '', 'y'), scope: 'src/'});
  assert.match($('view').innerHTML, />2 flags</);
  assert.match($('view').innerHTML, /2 paths with test-like names have added lines\./);
});

test('KAN-133 switching the review source clears notes and decisions (model, fields and export); declining keeps them', async () => {
  const api = app({confirm: true});
  const {$} = api;
  $('note0').value = 'old evidence'; $('note0').oninput(); $('state0').value = 'Supported'; $('state0').onchange();
  // choosing another input mode alone replaces nothing
  $('start').onclick(); $('pair').onclick(); $('remote').onclick(); $('local').onclick(); $('modal').close();
  assert.equal(api.review.items[0].note, 'old evidence');
  // declining the discard prompt keeps the review and its notes
  api.opts.confirm = false;
  await submit(api, 'local', {diff: api.compareFiles('a.py', 'a', 'b')});
  assert.equal(api.confirms.length, 1);
  assert.ok(api.review.example);
  assert.equal(api.review.items[0].note, 'old evidence');
  // accepting it: the new source starts with empty notes, open decisions and empty note fields
  api.opts.confirm = true;
  await submit(api, 'local', {diff: api.compareFiles('a.py', 'a', 'b'), req: 'one\ntwo'});
  assert.equal(api.confirms.length, 2);
  assert.equal(api.review.source, 'Local Git diff');
  assert.deepEqual([...api.review.items].map(c => [c.note, c.state]), [['', 'Open'], ['', 'Open']]);
  assert.equal($('note0').value, '');
  assert.equal($('state0').value, 'Open');
  assert.doesNotMatch(await api.exportText(), /old evidence/);
  // the same through the Example button
  $('note1').value = 'local note'; $('note1').oninput();
  $('example').onclick();
  assert.equal(api.confirms.length, 3);
  assert.ok(api.review.example);
  assert.equal($('note1').value, '');
  assert.doesNotMatch(await api.exportText(), /local note/);
});

test('KAN-133 malformed diffs are rejected, in the parser and in the form, without replacing the review', async () => {
  const api = app();
  const good = api.compareFiles('f', 'a', 'b');
  const malformed = {
    'not a diff': 'hello\n',
    'NUL byte': good.replace('+b', '+\0'),
    'line without a prefix': good + 'garbage\n',
    'hunk shorter than header': good.replace('@@ -1,1 +1,1 @@', '@@ -1,2 +1,1 @@'),
    'hunk longer than header': good + '+extra\n',
    'header path mismatch': good.replace('+++ b/f', '+++ b/g'),
    'no hunk': 'diff --git a/f b/f\n--- a/f\n+++ b/f\n',
    'context only': 'diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1 +1 @@\n a\n',
  };
  for (const [name, d] of Object.entries(malformed)) assert.throws(() => api.parsePatch(d), e => /diff|patch|hunk|Git/i.test(e.message), name);
  const {$} = api;
  $('note0').value = 'keep me'; $('note0').oninput();
  for (const d of Object.values(malformed)) {
    await submit(api, 'local', {diff: d});
    assert.match($('err').textContent, /No review was replaced\.$/);
    assert.ok(api.review.example, 'the review is unchanged');
    assert.equal(api.review.items[0].note, 'keep me');
    assert.equal($('modal').open, true, 'the dialog stays open with the error');
  }
  assert.equal(api.confirms.length, 0, 'no discard prompt for input that fails to parse');
});

test('KAN-133 a stale PR (head or base moves between the two metadata fetches) or malformed PR JSON is rejected without replacing the review', async () => {
  let calls = 0, mode = 'ok';
  const api = app(async () => {
    const i = calls++, diffCall = i % 3 === 1, second = i % 3 === 2;
    if (diffCall) return {ok: true, headers: new Headers(), text: async () => api.exampleData.diff};
    if (mode === 'json') return {ok: true, headers: new Headers(), text: async () => '{"head":'};
    const meta = {base: {sha: mode === 'base' && second ? 'base2' : 'base1'}, head: {sha: mode === 'head' && second ? 'head2' : 'head1'},
      changed_files: 1, additions: 2, deletions: 1};
    if (mode === 'nohead') delete meta.head;
    return {ok: true, headers: new Headers(), text: async () => JSON.stringify(meta)};
  });
  const url = 'https://github.com/a/b/pull/2';
  assert.equal((await api.fromGitHub(url)).source, 'a/b #2 · head1');
  for (mode of ['head', 'base', 'nohead']) await assert.rejects(api.fromGitHub(url), /PR changed or patch is incomplete/, mode);
  mode = 'json'; await assert.rejects(api.fromGitHub(url), /^Error: GitHub returned unreadable data\. Try a local diff\.$/);
  const {$} = api;
  $('note0').value = 'keep me'; $('note0').oninput();
  for (mode of ['head', 'base', 'json']) {
    await submit(api, 'remote', {url});
    assert.match($('err').textContent, /No review was replaced\.$/, mode);
    assert.ok(api.review.example, mode);
    assert.equal(api.review.items[0].note, 'keep me');
  }
  assert.equal(api.confirms.length, 0);
  mode = 'ok';
  await submit(api, 'remote', {url});
  assert.equal(api.review.source, 'a/b #2 · head1');
});

// KAN-130 11560 bounded regression check: the two #78 browser checks that had no CI test.
test('KAN-130 switching the input mode keeps typed inputs and moves the required field', () => {
  const api = app();
  const {$} = api;
  $('start').onclick();
  $('goal').value = 'Keep totals right'; $('req').value = 'one\ntwo'; $('diff').value = 'diff --git a/x b/x';
  $('url').value = 'https://github.com/o/r/pull/1'; $('path').value = 'a.py'; $('before').value = 'a'; $('after').value = 'b';
  const req = () => ({goal: $('goal').required, req: $('req').required, diff: $('diff').required, url: $('url').required});
  $('local').onclick();
  assert.deepEqual(req(), {goal: true, req: true, diff: true, url: false}, 'local diff: the diff is required');
  assert.equal($('url').disabled, true);
  $('remote').onclick();
  assert.deepEqual(req(), {goal: true, req: true, diff: false, url: true}, 'public PR: the URL is required');
  assert.equal($('url').disabled, false);
  $('pair').onclick();
  assert.deepEqual(req(), {goal: true, req: true, diff: false, url: false}, 'file comparison: neither diff nor URL');
  $('run').onclick();
  assert.deepEqual(req(), {goal: false, req: false, diff: false, url: false}, 'QB run file: no brief needed');
  assert.equal($('brief').hidden, true);
  $('local').onclick();
  assert.equal($('brief').hidden, false);
  for (const [id, v] of [['goal', 'Keep totals right'], ['req', 'one\ntwo'], ['diff', 'diff --git a/x b/x'], ['url', 'https://github.com/o/r/pull/1'], ['path', 'a.py'], ['before', 'a'], ['after', 'b']])
    assert.equal($(id).value, v, `${id} survives switching modes`);
  assert.ok(api.review.example, 'switching modes alone replaces nothing');
});

test('KAN-130 closing the dialog during a slow PR import cancels it: the late result never replaces the review', async () => {
  // A slow but valid public PR import (metadata, diff, metadata), held at the first request until released.
  function slowImport(apiRef) {
    let release; const gate = new Promise(r => { release = r; }); let calls = 0;
    const fetch = async () => {
      const i = calls++;
      if (i === 0) await gate;
      const body = i % 3 === 1 ? apiRef.api.exampleData.diff : JSON.stringify({base: {sha: 'a'}, head: {sha: 'b'}, changed_files: 1, additions: 2, deletions: 1});
      return {ok: true, headers: new Headers(), text: async () => body};
    };
    return {fetch, release: () => release(), calls: () => calls};
  }
  async function run(closeMidImport) {
    const ref = {}; const slow = slowImport(ref);
    const api = ref.api = app(slow.fetch, {confirm: true});
    const {$} = api;
    $('note0').value = 'kept evidence'; $('note0').oninput();
    $('start').onclick(); $('remote').onclick();
    $('goal').value = 'Import'; $('req').value = 'one'; $('url').value = 'https://github.com/a/b/pull/2';
    const pending = $('newReview').onsubmit({preventDefault() {}});
    assert.equal($('go').disabled, true, 'the form is busy while importing');
    if (closeMidImport) { $('modal').close(); $('modal').onclose(); assert.equal($('go').disabled, false, 'closing re-enables the form'); }
    slow.release();
    await pending;
    assert.equal(slow.calls(), 3, 'the import itself completed');
    return api;
  }
  // control: left open, the same import replaces the review (after the discard prompt)
  const kept = await run(false);
  assert.equal(kept.review.source, 'a/b #2 · b');
  assert.equal(kept.confirms.length, 1);
  // closed mid-import: the late result is dropped
  const api = await run(true);
  assert.ok(api.review.example, 'the late import did not replace the review');
  assert.equal(api.review.items[0].note, 'kept evidence', 'notes are untouched');
  assert.equal(api.confirms.length, 0, 'no replace prompt appeared after cancelling');
  assert.match(await api.exportText(), /kept evidence/);
});
