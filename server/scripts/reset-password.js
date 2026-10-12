// パスワードを忘れたユーザーのパスワードをサーバー管理者が再設定する
// 使い方: npm run reset-password -- <メールアドレス> <新しいパスワード>
import { get, run } from '../db.js';
import { hashPassword } from '../auth.js';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.log('使い方: npm run reset-password -- <メールアドレス> <新しいパスワード(8文字以上)>');
  process.exit(1);
}
if (password.length < 8) {
  console.error('パスワードは8文字以上にしてください');
  process.exit(1);
}
const u = get('SELECT id FROM users WHERE email = ?', email.toLowerCase());
if (!u) {
  console.error(`ユーザーが見つかりません: ${email}`);
  process.exit(1);
}
run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(password), u.id);
run('DELETE FROM sessions WHERE user_id = ?', u.id);
console.log(`${email} のパスワードを再設定しました（既存のログインはすべて解除されました）`);
