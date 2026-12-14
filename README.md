# cattail-taxmate-masters

TaxMate（株式会社Cat Tail）のアプリが読みに行く、公開のマスタ（今は税務署一覧）を置くリポジトリです。

- `tax_offices.signed.json`：税務署一覧（e-Taxの税務署番号）。運営の署名つきで、アプリは署名を確かめてから使います。
- 出典：国税庁「税務署の所在地などを知りたい方」（公開情報）
- ユーザーの帳簿や税務データは置きません。

更新は運営の管理画面（TaxMate本体のリポジトリの `tools/master-admin`）から行います。
国税庁のページはGitHub Actionsからは読めない（403）ため、一覧の確認は運営のPCで行います（`npm run master:check`）。
