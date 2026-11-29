# Countil — 橘中学校 生徒会プラットフォーム

## 現在の構成
- 公開ページ：ホーム、お知らせ、イベント、活動の進捗、校内のきまり、提案・署名、意見・質問
- Firebase Authentication（メールアドレス＋パスワード）でログインし、Firestore `users/{uid}` の有効状態とロールを確認します。
- 管理画面 `/admin/`：お知らせ、イベント、提案、意見、進捗、校内ルール、ユーザー、操作履歴の管理。
- 管理サブページ：`/admin/access/`、`/admin/features/`、`/admin/roles/`、`/admin/tests/`。
- Firebase `systemSettings/accessControl` と `systemSettings/siteControl` の公開設定を公開ページ起動時に同期します。
- 一般生徒向け時間帯制限の初期値：平日 08:15〜16:00、昼休み 13:15〜13:55。役員・教職員は制限対象外。

## Firebase設定
- Firebase Webアプリ設定は `js/firebase.js` と `js/firebase-config.js` にあります。両ファイルの値は同一プロジェクトに合わせてあります。
- `firestore.rules` をFirebase Consoleで反映してください。
- Web APIキーは公開識別情報ですが、サービスアカウント秘密鍵などは絶対に配置しないでください。
- Authenticationのメール／パスワード方式を有効にし、管理者がユーザーを作成したうえで、Firestore `users/{uid}` に `displayName`、`role`、`active: true` を設定してください。

## ローカル確認
ES Modulesのため、ルートでHTTPサーバーを起動します。

```bash
python3 -m http.server 8080
```

`http://localhost:8080` を開いてください。Firebase Auth/Firestoreを使うため、Firebase側の許可ドメインにも確認環境を登録してください。

## 注意事項（公開前）
- Firebaseの管理画面と認証は接続されていますが、公開コンテンツの一部画面は従来のLocal Storage試作データを参照する箇所が残っています。全公開データのFirestore移行と実機テストが完了するまでは、正式運用に使用しないでください。
- Firebase Rulesの確認、学校側の承認、権限ごとの実機テスト、学校端末・ネットワークでの表示確認が必要です。
