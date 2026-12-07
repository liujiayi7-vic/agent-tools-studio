#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KeyStore } from './01_pdf_renderer/adapters/key_store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const [, , action, target, arg1, arg2] = process.argv;

const targetMap = {
  pdf: path.join(__dirname, 'data', 'pdf_studio'),
  intel: path.join(__dirname, 'data', 'domain_intel'),
  'pdf-local': path.join(__dirname, '01_pdf_renderer', 'data'),
  'intel-local': path.join(__dirname, '03_domain_intel', 'data'),
};

function printHelp() {
  console.log(`
API Key 计费发卡管理工具
用法:
  node manage_keys.mjs create <pdf|intel> <客户标签> <点数>
  node manage_keys.mjs topup  <pdf|intel> <API_KEY> <增加点数>
  node manage_keys.mjs list   <pdf|intel>

示例:
  node manage_keys.mjs create pdf "客户A_月卡" 500
  node manage_keys.mjs topup  pdf atk_xxxx 1000
  node manage_keys.mjs list   intel
`);
}

if (!action || !target || !targetMap[target]) {
  printHelp();
  process.exit(1);
}

const store = new KeyStore({ dataDir: targetMap[target], authMode: 'apikey' });

if (action === 'create') {
  const label = arg1 || 'customer';
  const credits = Number(arg2 || 100);
  const res = store.createKey({ label, credits, prefix: target.startsWith('pdf') ? 'pdfk' : 'intk' });
  console.log('✅ 已生成新 API Key（发给买家配置到 Header: X-API-Key 或 Authorization: Bearer）:');
  console.log(JSON.stringify(res, null, 2));
} else if (action === 'topup') {
  if (!arg1) {
    console.error('请提供要充值的 API Key');
    process.exit(1);
  }
  const add = Number(arg2 || 100);
  const res = store.topUpKey(arg1, add);
  if (!res) {
    console.error('❌ 未找到该 API Key');
    process.exit(1);
  }
  console.log('✅ 充值成功:');
  console.log(JSON.stringify(res, null, 2));
} else if (action === 'list') {
  console.table(store.listKeys());
} else {
  printHelp();
}
