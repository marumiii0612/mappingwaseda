# GitHub Pages と Supabase Free で公開する

GitHub Pages 用のリポジトリは公開設定にします。公開するのはアプリのコードです。活動日のパスワード、写真、調査記録、主催者用キーはリポジトリに入れません。

## 1. Supabase を準備する

1. Supabase で Free プロジェクトを作成し、**Project URL** を控えます。
2. リポジトリの直下で、Supabase CLI の `supabase login` と `supabase link --project-ref PROJECT_REF` を実行します。 `PROJECT_REF` は Project URL の `.supabase.co` の前の部分です。
3. `supabase db push` で、活動日テーブルと非公開の写真保存領域を作成します。
4. ダッシュボードの **Edge Functions → Secrets** で次の値を設定します。
   - `SITE_ORIGIN` は GitHub Pages のオリジン（例 `https://marumiii0612.github.io`）。リポジトリ名のパスや末尾のスラッシュは付けません。
   - `REGISTRATION_KEY` は主催者だけが知る16文字以上の値です。
   - `SESSION_SECRET` は別途生成した32文字以上のランダムな値です。例として `openssl rand -hex 32` を実行して生成できます。
5. `supabase functions deploy activity --no-verify-jwt` を実行します。この関数は活動日のパスワードから発行した署名付きセッションで、写真と記録へのアクセスを確認します。

## 2. GitHub Pages を公開する

1. ZIP を展開し、`.github`、`public`、`supabase` が直下に来るように GitHub リポジトリの `main` へ追加します。隠しフォルダーの `.github` も含めます。
2. 現在のプロジェクトURLは公開ワークフローに設定済みです。別のプロジェクトを使う場合は、GitHub の **Settings → Secrets and variables → Actions → Variables** のリポジトリ変数 `SUPABASE_URL` で上書きできます。
3. **Settings → Pages** の **Source** で **GitHub Actions** を選びます。
4. **Actions → Publish the activity site → Run workflow** を実行します。完了後に Pages が表示する URL を開きます。

## 3. 授業の準備をする

「新しい活動日を登録」から、主催者用キー、活動日、チーム名、参加者用パスワードを入力します。参加者に伝えるのは URL、活動日、参加者用パスワードです。その日のパスワードを知っていれば、その日のどのチームも選べます。

本番前に、スマートフォンで写真を保存し、別のタブでログインし直して写真と得点を確認します。アップロードする写真は1枚450KB以下に圧縮します。Supabase の使用量画面でストレージ・通信量を確認してください。Free プロジェクトは利用状況によって一時停止することがあるため、授業前に開けることを確認します。プレビューの写真や記録はこの構成には移行されません。
