const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const {createHash} = require('node:crypto');
const html = readFileSync(join(__dirname,'index.html'),'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
function app(fetch) {
  const elements = new Map();
  const document = {getElementById(id) {
    if (!elements.has(id)) elements.set(id, {style:{}, querySelectorAll(){return []}, setCustomValidity(){}, setAttribute(){}, value:'', close(){this.open=false}, showModal(){this.open=true}});
    return elements.get(id);
  }};
  return vm.runInNewContext(script + '\n;({$,create,parsePatch,fromGitHub,compareFiles,exampleData,summary})',
    {window:{scrollTo(){}},document,TextEncoder,AbortSignal,fetch,confirm:()=>true});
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
