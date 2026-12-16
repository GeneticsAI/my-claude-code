#!/usr/bin/env node
// 1) 把 src/data/*.json 打包为 src/data/bundle.js（供 file:// 直接打开时使用）
// 2) 生成单文件版 dist/steel-tide.html（所有脚本与数据内联，可直接双击或分享）
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const dataDir = path.join(root, 'src', 'data');
const files = ['config', 'damage', 'units', 'buildings', 'levels'];
const data = {};
for (const f of files) data[f] = JSON.parse(fs.readFileSync(path.join(dataDir, f + '.json'), 'utf8'));
const json = JSON.stringify(data);
fs.writeFileSync(path.join(dataDir, 'bundle.js'), '// 自动生成：node tools/build.js —— 请修改同目录下的 JSON 文件，而不是本文件\nwindow.ST_DATA_BUNDLE = ' + json + ';\n');

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
html = html.replace(/<script src="src\/data\/bundle\.js"><\/script>/, () => '<script>window.ST_DATA_BUNDLE = ' + json.replace(/<\//g, '<\\/') + '; window.ST_DATA_BUNDLE.__inline = true;</script>');
html = html.replace(/<script src="(src\/[^"]+\.js)"><\/script>/g, (m, src) => '<script>\n' + fs.readFileSync(path.join(root, src), 'utf8').replace(/<\/script/g, '<\\/script') + '\n</script>');
fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'steel-tide.html'), html);
console.log('OK: src/data/bundle.js, dist/steel-tide.html (' + Math.round(html.length / 1024) + ' KB)');
