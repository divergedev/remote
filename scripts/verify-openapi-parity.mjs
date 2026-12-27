#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
/**
 * Cross-checks canonical wire-contract fields from contracts/remote-module-v1alpha1.openapi.yaml
 * against TypeScript client types, Go SDK, Python SDK, and the module CLI validator.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const openapi = read('contracts/remote-module-v1alpha1.openapi.yaml');
const tsTypes = read('packages/plugin-modules/src/types.ts');
const goTypes = read('sdk/go/types.go');
const pyTypes = read('sdk/python/src/remote_module_sdk/types.py');
const pyConfirm = read('sdk/python/src/remote_module_sdk/confirm.py');
const cliVal = read('packages/module-cli/src/validate.mjs');

const errors = [];
const assertMatch = (label, text, re) => {
  if (!re.test(text)) {
    errors.push(`${label} failed regex ${re}`);
  }
};

// 1. OpenAPI baseline sanity checks
assertMatch('openapi KvListBlock requires pairs', openapi, /KvListBlock:[\s\S]*?required:\s*\[type,\s*pairs\]/);
assertMatch('openapi ItemListBlock requires rows', openapi, /ItemListBlock:[\s\S]*?required:\s*\[type,\s*rows\]/);
assertMatch('openapi TableRow requires id+cells', openapi, /TableRow:[\s\S]*?required:\s*\[id,\s*cells\]/);
assertMatch('openapi ClientInfo requires remoteVersion+platform', openapi, /ClientInfo:[\s\S]*?required:\s*\[remoteVersion,\s*platform\]/);
assertMatch('openapi SlotContext.state enum', openapi, /enum:\s*\[queued,\s*running,\s*waiting_human,\s*paused,\s*failed,\s*succeeded\]/);

// 2. TypeScript client types
assertMatch('ts KvListBlock.pairs', tsTypes, /interface KvListBlock[\s\S]*?\bpairs:\s*KvPair\[\]/);
assertMatch('ts ItemListBlock.rows', tsTypes, /interface ItemListBlock[\s\S]*?\brows:\s*ItemListRow\[\]/);
assertMatch('ts TableRow.cells', tsTypes, /interface TableRow[\s\S]*?\bcells:\s*Record<string,\s*string>/);

// 3. Go SDK types
assertMatch('go DefaultViewETagTTL 15m', goTypes, /DefaultViewETagTTL\s*=\s*15\s*\*\s*time\.Minute/);
assertMatch('go ClientInfo.remoteVersion', goTypes, /type ClientInfo struct[\s\S]*?json:"remoteVersion"/);
assertMatch('go ClientInfo.platform', goTypes, /type ClientInfo struct[\s\S]*?json:"platform"/);
assertMatch('go ManifestTab id+label+screenId', goTypes, /type ManifestTab struct[\s\S]*?json:"id"[\s\S]*?json:"label"[\s\S]*?json:"screenId"/);
assertMatch('go AlertBlock required body', goTypes, /type AlertBlock struct[\s\S]*?json:"body"/);
assertMatch('go ViewResponse required title', goTypes, /type ViewResponse struct[\s\S]*?json:"title"/);
assertMatch('go ViewResponse required generatedAt', goTypes, /type ViewResponse struct[\s\S]*?json:"generatedAt"/);
assertMatch('go KVListBlock.pairs', goTypes, /type KVListBlock struct[\s\S]*?json:"pairs"/);
assertMatch('go ItemListBlock.rows', goTypes, /type ItemListBlock struct[\s\S]*?json:"rows"/);
assertMatch('go ItemListRow.onTap NonMutateTarget', goTypes, /type ItemListRow struct[\s\S]*?OnTap\s+NonMutateTarget/);
assertMatch('go TableBlock.rows []TableRow', goTypes, /type TableBlock struct[\s\S]*?Rows\s+\[\]TableRow/);
assertMatch('go TableRow.cells', goTypes, /type TableRow struct[\s\S]*?json:"cells"/);

// 4. Python SDK types
assertMatch('py DEFAULT_VIEW_ETAG_TTL 15m', pyConfirm, /DEFAULT_VIEW_ETAG_TTL\s*=\s*timedelta\(minutes=15\)/);
assertMatch('py SlotState enum', pyTypes, /SlotState\s*=\s*Literal\["queued",\s*"running",\s*"waiting_human",\s*"paused",\s*"failed",\s*"succeeded"\]/);
assertMatch('py ClientInfo.remoteVersion', pyTypes, /class ClientInfo[\s\S]*?remoteVersion:\s*str/);
assertMatch('py ManifestTab id+label+screenId', pyTypes, /class ManifestTab[\s\S]*?id:\s*str[\s\S]*?label:\s*str[\s\S]*?screenId:\s*str/);
assertMatch('py MutateTarget.confirm slide+slide_with_reason', pyTypes, /confirm:\s*Literal\["slide",\s*"slide_with_reason"\]/);
assertMatch('py AlertBlock required body', pyTypes, /class AlertBlock[\s\S]*?\n\s+body:\s*str\n/);
assertMatch('py KVListBlock.pairs', pyTypes, /class KVListBlock[\s\S]*?pairs:\s*list\[KvPair\]/);
assertMatch('py ItemListRow.onTap NonMutateActionTarget', pyTypes, /class ItemListRow[\s\S]*?onTap:\s*NonMutateActionTarget/);
assertMatch('py ItemListBlock.rows', pyTypes, /class ItemListBlock[\s\S]*?rows:\s*list\[ItemListRow\]/);
assertMatch('py TableRow.cells', pyTypes, /class TableRow[\s\S]*?cells:\s*dict\[str,\s*str\]/);
assertMatch('py TableBlock.rows list[TableRow]', pyTypes, /class TableBlock[\s\S]*?rows:\s*list\[TableRow\]/);
assertMatch('py ViewResponse required title+generatedAt+ModuleBlock', pyTypes, /class ViewResponse[\s\S]*?\n\s+title:\s*str\n[\s\S]*?\n\s+generatedAt:\s*str\n[\s\S]*?blocks:\s*list\[ModuleBlock\]/);

// 5. CLI conformance validator
assertMatch('cli kv_list uses pairs', cliVal, /kv_list:\s*\{\s*key:\s*'pairs',\s*max:\s*20\s*\}/);
assertMatch('cli item_list uses rows', cliVal, /item_list:\s*\{\s*key:\s*'rows',\s*max:\s*50\s*\}/);
assertMatch('cli rejects filter_bar in slot', cliVal, /isSlot\s*&&\s*b\.type\s*===\s*'filter_bar'/);
assertMatch('cli validates table.rows cells', cliVal, /table\.rows items must have string id and object cells/);

if (errors.length > 0) {
  console.error('[verify-openapi-parity] FAIL:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log('[verify-openapi-parity] OK: OpenAPI, TS, Go SDK, Python SDK, and CLI validator match.');
