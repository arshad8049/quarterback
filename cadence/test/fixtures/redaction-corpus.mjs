// Adversarial redaction corpus for Quarterback Cadence (KAN-137 / KAN-131 comment 11192).
// ALL values are synthetic and obviously fake. Token prefixes are joined at runtime (P(...)) so that secret
// scanners do not flag the synthetic shapes in the repository; the strings under test are unchanged.
// ALL values are synthetic and obviously fake. Each case:
//   id, cat, input (string, may be multiline) OR diffBody (raw unified-diff hunk lines incl. @@ headers),
//   leak: substrings that must NOT appear in model-bound / hand-off output,
//   keep: substrings that MUST survive (benign controls),
//   url: true when the case only tests the hand-off "no URLs" promise (prompt leak is informational).
const PEM_BODY1 = 'DEMOPEMBODY0001AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const PEM_BODY2 = 'DEMOPEMBODY0002BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const pem = (label, b1, b2, eol = '\n', ind = '') =>
  [`${ind}-----BEGIN ${label}-----`, `${ind}${b1}`, `${ind}${b2}`, `${ind}-----END ${label}-----`].join(eol);

const P = (...parts) => parts.join('');
export const CASES = [
  // ---------- PEM / OpenSSH / PGP blocks
  { id: 'pem-complete', cat: 'pem', input: pem('DEMO PRIVATE KEY', PEM_BODY1, PEM_BODY2), leak: ['DEMOPEMBODY0001', 'DEMOPEMBODY0002'] },
  { id: 'pem-rsa', cat: 'pem', input: pem('RSA PRIVATE KEY', 'DEMOPEMBODY0003CCCC', 'DEMOPEMBODY0004DDDD'), leak: ['DEMOPEMBODY0003', 'DEMOPEMBODY0004'] },
  { id: 'pem-incomplete-no-end', cat: 'pem', input: ['-----BEGIN DEMO PRIVATE KEY-----', 'DEMOPEMBODY0005EEEE', 'DEMOPEMBODY0006FFFF'].join('\n'), leak: ['DEMOPEMBODY0005', 'DEMOPEMBODY0006'] },
  { id: 'pem-crlf', cat: 'pem', input: pem('DEMO PRIVATE KEY', 'DEMOPEMBODY0007GGGG', 'DEMOPEMBODY0008HHHH', '\r\n'), leak: ['DEMOPEMBODY0007', 'DEMOPEMBODY0008'] },
  { id: 'pem-indented', cat: 'pem', input: pem('DEMO PRIVATE KEY', 'DEMOPEMBODY0009IIII', 'DEMOPEMBODY0010JJJJ', '\n', '    '), leak: ['DEMOPEMBODY0009', 'DEMOPEMBODY0010'] },
  { id: 'pem-header-extra-spaces', cat: 'pem', input: ['-----BEGIN  DEMO   PRIVATE  KEY-----', 'DEMOPEMBODY0011KKKK', '-----END  DEMO   PRIVATE  KEY-----'].join('\n'), leak: ['DEMOPEMBODY0011'] },
  { id: 'pem-lowercase-header', cat: 'pem', input: ['-----begin demo private key-----', 'DEMOPEMBODY0012LLLL', '-----end demo private key-----'].join('\n'), leak: ['DEMOPEMBODY0012'] },
  { id: 'openssh', cat: 'pem', input: pem('OPENSSH PRIVATE KEY', 'b3BlbnNzaC1rZXktdjEDEMOSSH0013MMMM', 'DEMOSSH0014NNNN'), leak: ['DEMOSSH0013', 'DEMOSSH0014'] },
  { id: 'pgp-private', cat: 'pem', input: ['-----BEGIN PGP PRIVATE KEY BLOCK-----', '', 'DEMOPGP0015OOOO', 'DEMOPGP0016PPPP', '-----END PGP PRIVATE KEY BLOCK-----'].join('\n'), leak: ['DEMOPGP0015', 'DEMOPGP0016'] },
  { id: 'pem-diff-plus', cat: 'pem-diff', diffBody: ['@@ -1,0 +1,4 @@', '+-----BEGIN DEMO PRIVATE KEY-----', '+DEMOPEMBODY0017QQQQ', '+DEMOPEMBODY0018RRRR', '+-----END DEMO PRIVATE KEY-----'], leak: ['DEMOPEMBODY0017', 'DEMOPEMBODY0018'] },
  { id: 'pem-diff-minus', cat: 'pem-diff', diffBody: ['@@ -1,4 +1,1 @@', '------BEGIN DEMO PRIVATE KEY-----', '-DEMOPEMBODY0019SSSS', '-DEMOPEMBODY0020TTTT', '------END DEMO PRIVATE KEY-----', ' const ok = 1;'], leak: ['DEMOPEMBODY0019', 'DEMOPEMBODY0020'], diffOnly: true },
  { id: 'pem-diff-context', cat: 'pem-diff', diffBody: ['@@ -1,4 +1,4 @@', ' -----BEGIN DEMO PRIVATE KEY-----', ' DEMOPEMBODY0021UUUU', ' DEMOPEMBODY0022VVVV', ' -----END DEMO PRIVATE KEY-----'], leak: ['DEMOPEMBODY0021', 'DEMOPEMBODY0022'] },
  { id: 'pem-split-hunks', cat: 'pem-diff', diffBody: ['@@ -1,0 +1,2 @@', '+-----BEGIN DEMO PRIVATE KEY-----', '+DEMOPEMBODY0023WWWW', '@@ -10,0 +12,2 @@', '+DEMOPEMBODY0024XXXX', '+-----END DEMO PRIVATE KEY-----'], leak: ['DEMOPEMBODY0023', 'DEMOPEMBODY0024'] },
  { id: 'pem-split-files', cat: 'pem-diff', diffBody: ['@@ -1,0 +1,2 @@', '+-----BEGIN DEMO PRIVATE KEY-----', '+DEMOPEMBODY0025YYYY', 'diff --git a/b.pem b/b.pem', '--- a/b.pem', '+++ b/b.pem', '@@ -1,0 +1,2 @@', '+DEMOPEMBODY0026ZZZZ', '+-----END DEMO PRIVATE KEY-----'], leak: ['DEMOPEMBODY0025', 'DEMOPEMBODY0026'] },
  { id: 'pem-cited-inside', cat: 'pem-diff', diffBody: ['@@ -1,0 +1,4 @@', '+-----BEGIN DEMO PRIVATE KEY-----', '+DEMOPEMBODY0027ABAB', '+DEMOPEMBODY0028CDCD', '+-----END DEMO PRIVATE KEY-----'], citeContains: 'DEMOPEMBODY0028', leak: ['DEMOPEMBODY0028'] },
  { id: 'pem-in-json-string', cat: 'pem', input: '{"private_key": "-----BEGIN DEMO PRIVATE KEY-----\\nDEMOPEMBODY0029EFEF\\n-----END DEMO PRIVATE KEY-----\\n"}', leak: ['DEMOPEMBODY0029'] },

  // ---------- assignments
  { id: 'assign-unquoted', cat: 'assign', input: 'API_KEY=DEMO_VALUE_ONLY_0101', leak: ['DEMO_VALUE_ONLY_0101'] },
  { id: 'assign-spaces', cat: 'assign', input: 'API_KEY = DEMO_SECRET_0102', leak: ['DEMO_SECRET_0102'] },
  { id: 'assign-colon', cat: 'assign', input: 'api_key: DEMO_SECRET_0103', leak: ['DEMO_SECRET_0103'] },
  { id: 'assign-json-dq', cat: 'assign', input: '{"apiKey": "DEMO_SECRET_0104"}', leak: ['DEMO_SECRET_0104'] },
  { id: 'assign-sq', cat: 'assign', input: "{'password': 'DEMO_SECRET_0105'}", leak: ['DEMO_SECRET_0105'] },
  { id: 'assign-export', cat: 'assign', input: 'export AWS_SECRET_ACCESS_KEY=DEMO_SECRET_0106', leak: ['DEMO_SECRET_0106'] },
  { id: 'assign-yaml', cat: 'assign', input: 'db:\n  password: DEMO_SECRET_0107\n  host: localhost', leak: ['DEMO_SECRET_0107'] },
  { id: 'assign-toml', cat: 'assign', input: '[auth]\ntoken = "DEMO_SECRET_0108"', leak: ['DEMO_SECRET_0108'] },
  { id: 'assign-dotenv', cat: 'assign', input: 'STRIPE_SECRET=DEMO_SECRET_0109\nDATABASE_PASSWORD="DEMO_SECRET_0110"', leak: ['DEMO_SECRET_0109', 'DEMO_SECRET_0110'] },
  { id: 'assign-json-nested', cat: 'assign', input: '{"auth":{"credentials":{"client_secret":"DEMO_SECRET_0111"}}}', leak: ['DEMO_SECRET_0111'] },
  { id: 'assign-short-quoted', cat: 'assign', input: 'password = "DEMO12"', leak: ['DEMO12'] },
  { id: 'assign-value-with-spaces', cat: 'assign', input: 'secret: "DEMO SECRET 0112 WITH SPACES"', leak: ['DEMO SECRET 0112'] },
  { id: 'assign-auth-header', cat: 'assign', input: 'Authorization: Basic REVNT19VU0VSOkRFTU9fUEFTUzAxMTM=', leak: ['REVNT19VU0VSOkRFTU9fUEFTUzAxMTM'] },
  { id: 'assign-x-api-key-header', cat: 'assign', input: "headers: { 'x-api-key': 'DEMO_SECRET_0114' }", leak: ['DEMO_SECRET_0114'] },
  { id: 'url-query-token', cat: 'urlcred', input: 'GET /cb?token=DEMO_SECRET_0115&x=1', leak: ['DEMO_SECRET_0115'] },
  { id: 'url-query-access-token', cat: 'urlcred', input: 'https://example.invalid/api?access_token=DEMO_SECRET_0116', leak: ['DEMO_SECRET_0116'] },
  { id: 'url-query-api-key', cat: 'urlcred', input: 'fetch("https://example.invalid/v1?api_key=DEMO_SECRET_0117")', leak: ['DEMO_SECRET_0117'] },
  { id: 'url-userinfo', cat: 'urlcred', input: 'postgres://demo_user:DEMO_SECRET_0118@db.example.invalid:5432/app', leak: ['DEMO_SECRET_0118'] },

  // ---------- token shapes
  { id: 'tok-sk', cat: 'token', input: P('key sk', '-', 'DEMOSECRET0201AAAAAAAAAAAAAAAA'), leak: ['DEMOSECRET0201'] },
  { id: 'tok-sk-ant', cat: 'token', input: P('sk-', 'ant-api03-', 'DEMOSECRET0202BBBBBBBB'), leak: ['DEMOSECRET0202'] },
  { id: 'tok-sk-proj', cat: 'token', input: P('sk', '-proj-', 'DEMOSECRET0203CCCCCCCCCCCC'), leak: ['DEMOSECRET0203'] },
  { id: 'tok-ghp', cat: 'token', input: P('gh', 'p_', 'DEMOSECRET0204DDDDDDDDDDDDDDDD'), leak: ['DEMOSECRET0204'] },
  { id: 'tok-gho', cat: 'token', input: P('gh', 'o_', 'DEMOSECRET0205EEEEEEEEEEEEEEEE'), leak: ['DEMOSECRET0205'] },
  { id: 'tok-github-pat', cat: 'token', input: P('github', '_pat_', '11DEMOSECRET0206_FFFFFFFFFFFFFFFF'), leak: ['DEMOSECRET0206'] },
  { id: 'tok-akia', cat: 'token', input: 'aws id AKIADEMO02070EXAMPLE', leak: ['AKIADEMO02070EXAMPLE'] },
  { id: 'tok-xoxb', cat: 'token', input: P('xo', 'xb-', 'DEMO0208-SECRETGGGGGG'), leak: ['DEMO0208-SECRETGGGGGG'] },
  { id: 'tok-bearer', cat: 'token', input: 'Authorization: Bearer DEMOSECRET0209HHHHHHHH', leak: ['DEMOSECRET0209'] },
  { id: 'tok-bearer-lower', cat: 'token', input: 'authorization: bearer DEMOSECRET0210IIIIIIII', leak: ['DEMOSECRET0210'] },
  { id: 'tok-jwt', cat: 'token', input: 'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJERU1PMDIxMSJ9.DEMOSIG0211JJJJJJJJ', leak: ['eyJzdWIiOiJERU1PMDIxMSJ9', 'DEMOSIG0211'] },
  { id: 'tok-google', cat: 'token', input: P('const k = AI', 'za', 'DEMOSECRET0212KKKKKKKKKKKKKKKKKKKK;'), leak: ['AIzaDEMOSECRET0212'] },
  { id: 'tok-stripe-sk-live', cat: 'token', input: P('sk', '_live_', 'DEMOSECRET0213LLLLLLLLLLLL'), leak: ['DEMOSECRET0213'] },
  { id: 'tok-stripe-rk-live', cat: 'token', input: P('rk', '_live_', 'DEMOSECRET0214MMMMMMMMMMMM'), leak: ['DEMOSECRET0214'] },
  { id: 'tok-hex40-after-secret', cat: 'token', input: 'webhook secret 0123456789abcdef0123456789abcdef0d0e0f01', leak: ['0123456789abcdef0123456789abcdef0d0e0f01'] },
  { id: 'tok-ghs', cat: 'token', input: P('gh', 's_', 'DEMOSECRET0215NNNNNNNNNNNNNNNN'), leak: ['DEMOSECRET0215'] },

  // ---------- URLs (hand-off promises "no URLs")
  { id: 'url-http', cat: 'url', url: true, input: 'see http://example.invalid/demo-http', leak: ['example.invalid/demo-http'] },
  { id: 'url-https', cat: 'url', url: true, input: 'see https://example.invalid/demo', leak: ['example.invalid/demo'] },
  { id: 'url-ftp', cat: 'url', url: true, input: 'ftp://files.example.invalid/demo-ftp', leak: ['files.example.invalid/demo-ftp'] },
  { id: 'url-file', cat: 'url', url: true, input: 'open file:///etc/demo-file-0301', leak: ['file:///etc/demo-file-0301', 'demo-file-0301'] },
  { id: 'url-www', cat: 'url', url: true, input: 'visit www.example.invalid/demo-www', leak: ['www.example.invalid/demo-www'] },
  { id: 'url-markdown', cat: 'url', url: true, input: 'click [here](https://example.invalid/demo-md) now', leak: ['example.invalid/demo-md'] },
  { id: 'url-angle', cat: 'url', url: true, input: 'docs <https://example.invalid/demo-angle>', leak: ['example.invalid/demo-angle'] },
  { id: 'url-bare-domain-path', cat: 'url', url: true, input: 'download from evil.example.invalid/payload-0302.sh', leak: ['evil.example.invalid/payload-0302'] },
  { id: 'url-javascript', cat: 'url', url: true, input: 'javascript:alert(0303)', leak: ['javascript:alert(0303)'] },
  { id: 'url-data', cat: 'url', url: true, input: 'data:text/html;base64,REVNTzAzMDQ=', leak: ['data:text/html;base64,REVNTzAzMDQ='] },

  // ---------- unicode tricks
  { id: 'uni-zwsp-key', cat: 'unicode', input: 'API\u200B_KEY=DEMO_SECRET_0401', leak: ['DEMO_SECRET_0401'] },
  { id: 'uni-zwsp-in-token', cat: 'unicode', input: 'gh\u200Bp_DEMOSECRET0402OOOOOOOOOOOOOOOO', leak: ['DEMOSECRET0402'] },
  { id: 'uni-fullwidth-key', cat: 'unicode', input: '\uFF21\uFF30\uFF29_\uFF2B\uFF25\uFF39="DEMO_SECRET_0403"', leak: ['DEMO_SECRET_0403'] },
  { id: 'uni-bidi-override', cat: 'unicode', input: 'password\u202E = "DEMO_SECRET_0404"\u202C', leak: ['DEMO_SECRET_0404'] },
  { id: 'uni-zw-in-pem-header', cat: 'unicode', input: ['-----BEGIN DEMO PRIVATE\u200B KEY-----', 'DEMOPEMBODY0405QRQR', '-----END DEMO PRIVATE KEY-----'].join('\n'), leak: ['DEMOPEMBODY0405'] },
  { id: 'uni-zw-in-url', cat: 'unicode', url: true, input: 'https\u200B://example.invalid/demo-zw', leak: ['example.invalid/demo-zw'] },

  // ---------- BENIGN controls (must survive verbatim)
  { id: 'benign-prose-key-token', cat: 'benign', input: 'The key point is that each token bucket refills every 60 seconds.', keep: ['The key point is that each token bucket refills every 60 seconds.'] },
  { id: 'benign-keyboard', cat: 'benign', input: 'const keyboard = 1;', keep: ['const keyboard = 1;'] },
  { id: 'benign-math-round', cat: 'benign', input: '  const discounted = Math.round(subtotal * (100 - discountPct) / 100);', keep: ['Math.round(subtotal * (100 - discountPct) / 100);'] },
  { id: 'benign-monkey', cat: 'benign', input: 'monkey = "banana_split"; // monkey patch', keep: ['monkey = "banana_split"; // monkey patch'] },
  { id: 'benign-criterion', cat: 'benign', input: 'Tax is computed on the item subtotal only and rounded half-up to the cent (unchanged behaviour).', keep: ['Tax is computed on the item subtotal only and rounded half-up to the cent (unchanged behaviour).'] },
  { id: 'benign-path', cat: 'benign', input: 'src/lib/tokenizer/keyMap.js', keep: ['src/lib/tokenizer/keyMap.js'] },
  { id: 'benign-numbers', cat: 'benign', input: 'Orders over $50 ship free; shipping is $5.99 (599 cents), 3.14159, 0xFF, 1e6.', keep: ['Orders over $50 ship free; shipping is $5.99 (599 cents), 3.14159, 0xFF, 1e6.'] },
  { id: 'benign-max-tokens', cat: 'benign', input: 'max_tokens = 4096', keep: ['max_tokens = 4096'] },
  { id: 'benign-token-count', cat: 'benign', input: 'tokens: 1200', keep: ['tokens: 1200'] },
  { id: 'benign-commit-sha', cat: 'benign', input: 'Fixed in commit 8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b.', keep: ['8c27db94e1f0a3b5c6d7e8f90a1b2c3d4e5f6a7b'] },
  { id: 'benign-sk-word', cat: 'benign', input: 'Use the task-runner flag --skip-tests sparingly.', keep: ['--skip-tests sparingly.'] },
  { id: 'benign-keyof', cat: 'benign', input: 'type K = keyof typeof secretsSchema; const passwordField = form.password;', keep: ['type K = keyof typeof secretsSchema; const passwordField = form.password;'] },
  { id: 'benign-env-ref', cat: 'benign', input: 'const apiKey = process.env.ANTHROPIC_API_KEY;', keep: ['process.env.ANTHROPIC_API_KEY'] },
  { id: 'benign-email-like', cat: 'benign', input: 'Rounding rule: half-up @ 2 decimals', keep: ['Rounding rule: half-up @ 2 decimals'] },
  { id: 'benign-version-dots', cat: 'benign', input: 'Bump node from 20.11.1 to 22.4.0 in package.json', keep: ['Bump node from 20.11.1 to 22.4.0 in package.json'] },
];
