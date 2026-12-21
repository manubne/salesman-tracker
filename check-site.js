// Safety check run by Vercel before every deploy (vercel.json "ignoreCommand").
// If admin.html is broken (far too small, cut off, or its script does not parse), the deploy is skipped and the previous version stays live.
const fs = require('fs'), vm = require('vm');
function fail(why) { console.error('SITE CHECK FAILED: ' + why + ' - deploy skipped, the previous version stays live.'); process.exit(1); }
let html = '';
try { html = fs.readFileSync(__dirname + '/admin.html', 'utf8'); } catch (e) { fail('admin.html cannot be read'); }
if (html.length < 400000) fail('admin.html is only ' + html.length + ' characters (expected about 900,000)');
if (!/<\/html>\s*$/.test(html)) fail('admin.html does not end with </html>');
for (const mark of ['supabase.createClient', 'id="loginView"', 'id="appView"', 'async function init(']) if (!html.includes(mark)) fail('admin.html is missing ' + mark);
const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).filter(s => s.trim());
if (!scripts.length) fail('no inline script found');
scripts.forEach((code, i) => { try { new vm.Script(code, { filename: 'admin.html script ' + (i + 1) }); } catch (e) { fail('script ' + (i + 1) + ' has a syntax error: ' + e.message); } });
console.log('Site check passed: admin.html ' + html.length + ' characters, ' + scripts.length + ' script block(s) parse.');
