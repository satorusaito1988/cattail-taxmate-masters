// 定期チェック用：国税庁の一覧が公開中の版と違えば、差分を出して終了コード1で終わる（GitHub Actionsで課題を作るのに使う）
import { diffOffices, fetchNta, latestOffices, loadCurrent } from "./lib.mjs";
const { master } = loadCurrent();
const fetched = await fetchNta();
const d = diffOffices(latestOffices(master), fetched);
const n = d.added.length + d.removed.length + d.renamed.length;
if (!n) {
  console.log(`変わりありません（${fetched.length}署・公開中 ${master.version}）`);
  process.exit(0);
}
console.log(`税務署の一覧が変わっています（${fetched.length}署）`);
for (const o of d.added) console.log(`追加：${o.join(" ")}`);
for (const o of d.removed) console.log(`削除：${o.join(" ")}`);
for (const r of d.renamed) console.log(`変更：${r.before.join(" ")} → ${r.after.join(" ")}`);
process.exit(1);
