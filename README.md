# Council — 橘中学校 生徒会公式プラットフォーム

## 構成
- 公開ページ：ホーム、お知らせ、イベント、活動の進捗、校内のきまり、提案・署名、意見・質問、プライバシー方針
- `/404.html`：Firebase Hostingで自動表示するNot Foundページ
- Firebase Authentication：メールアドレス＋パスワード
- Firestore：公開情報、ユーザープロフィール、管理設定、非公開フィードバック
- Cloud Functions（asia-northeast1）：提案受付、意見・質問受付、署名集計
- 管理画面 `/admin/`：公開コンテンツ、提案、フィードバック、進捗、校内ルール、ユーザー、監査ログ、アクセス・機能設定

## データと権限
- ロールは `student` / `officer` / `teacher` / `admin`。
- フィードバックの閲覧は `officer`・`teacher`・`admin` のみ。一般生徒や未ログイン利用者からは読めません。
- 提案とフィードバックはCloud Functions経由でのみ作成します。署名もCloud Functionsのトランザクションで処理し、署名者情報は公開ページへ出しません。
- 公開コンテンツのFirestore読み取り、提案・フィードバックの送信、署名は、日本時間（Asia/Tokyo）の時間帯ポリシーで保護します。ブラウザー側の案内だけではなく、Firestore RulesとCloud Functionsでも検証します。
- アクセス設定は `systemSettings/accessControl`、機能公開設定は `systemSettings/siteControl` に保存します。
- 公開データはFirestoreから取得し、LocalStorageのサンプルデータは公開画面に利用しません。

## Firebase設定
- Webアプリ設定は `js/firebase-config.js` に集約しています。Web APIキーは公開識別子であり、サービスアカウント秘密鍵は含めないでください。
- Firebase Authenticationでメール／パスワード方式を有効にしてください。
- 学校側でFirebase Authenticationのアカウントを作成した後、対応する `users/{uid}` に `uid`、`email`、`displayName`、`role`、`active: true`、`createdAt`、`updatedAt` を設定します。最初の管理者プロフィールは学校側の管理者が安全な手順で作成してください。
- `firestore.rules` をFirestore Rulesへ反映してください。
- Cloud Functionsの実行リージョンは `asia-northeast1`、Node.jsランタイムは20です。初回は `functions/` で依存関係をインストールしてください。
- 学校側のFirebase管理者・顧問教職員が変更内容を確認し、デプロイ権限と承認を得た後に、Firebase CLIで正しいプロジェクト `tachibana-council` を選択して `firebase deploy --only firestore:rules,functions` を実行します。Hostingの公開は別途 `firebase deploy --only hosting` です。
- Hostingの公開ルートにある `404.html` は、Firebase Hostingがカスタム404ページとして自動表示します。

## 動作確認
ES Modulesを使うため、ルートでHTTPサーバーを起動します。

```bash
python3 -m http.server 8080
```

`http://localhost:8080` を開いてください。Firebase Authenticationの承認済みドメインに確認環境を追加してください。

## 公開前チェック
- Firestore Rulesを反映
- Cloud Functionsをデプロイし、`createPetition` / `submitFeedback` / `submitPetitionSignature` を確認
- student / officer / teacher / admin の各ロールで読み書き権限を検証
- フィードバックが一般生徒に読めないことを別アカウントで確認
- 時間帯制限の通常日・昼休み・放課後・休日・緊急解除を確認
- 実際の学校端末、学校ネットワーク、モバイル表示、学校側の承認を確認

> この作業環境から実際のFirebaseプロジェクトへの接続・デプロイ、Firebase EmulatorでのRules実行テストは行っていません。JavaScript構文とファイル参照をローカルで検査していますが、公開前に学校側の管理者・顧問教職員の確認のもと、RulesとFunctionsを反映し、Emulatorまたはテスト環境で権限・時間帯を検証してください。


## 今回のデザイン統一
- `test.html` のデザインを新しい `index.html` として採用しています。
- ホームのLiquid Glass、半透明パネル、背景の光彩、ホバー表現をデザイン基準にしています。
- お知らせ・イベント・進捗・提案・意見・校内ルール・ログイン・404・管理画面にも同じガラス表現とページ別アクセントカラーを展開しています。
- 404ページはルート直下の `404.html` です。

## Firebase連携の照合結果
今回のZIP内の実装を相互に照合した結果、次の保存先・データ形式は現行コード間で一致しています。
- 機能公開設定：`systemSettings/siteControl.features`
- アクセス時間設定：`systemSettings/accessControl`
- 提案作成：`createPetition` Cloud Function
- 意見・質問作成：`submitFeedback` Cloud Function
- 署名：`submitPetitionSignature` Cloud Function（署名者UIDごとのサブコレクション＋トランザクション）
- フィードバック閲覧：`officer` / `teacher` / `admin`
- ニュース、イベント、進捗、校内ルールの管理：管理画面からFirestoreへ保存

Firestore Rulesの公開読み取り条件、管理画面の更新フィールド、Cloud Functionsの作成フィールドを照合しています。ただし、Firebase EmulatorによるRulesテスト、実プロジェクトへの接続確認、Cloud Functionsのデプロイ後テストはこの作業環境では実施していません。公開前に学校側のFirebase管理者・顧問教職員の確認のもとで必ずテストしてください。
